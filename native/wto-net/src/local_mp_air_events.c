/*
 * Ground Arcade air events (fighter/attacker/bomber killstreaks) on a LocalMP host.
 *
 * Four gaps keep stock Ground Arcade air events from running in LocalMP:
 * 1. prepare_local_mission clears MissionSettings.useKillStreaks during LocalMP setup.
 * 2. Local AI kills go through local_mp_kills.c and do not advance native killstreak counters.
 * 3. BombingKillStreakEvent::switchPlayerUnit spawns the aircraft only by broadcasting
 *    UnitRespawn (0xf030) through mpi::sendto, which has no local receiver on a LocalMP host.
 * 4. If a LocalMP air-event respawn ever supplies a ground-level pose, we rebuild an airborne
 *    approach using the stock gameplay.blk spawnPos parameters for the match rank.
 */
#include "hooks.h"
#include "hook_config.h"
#include "local_mp_internal.h"
#include "local_mp_offsets.h"
#include "local_mp_values.h"

#include <windows.h>
#include <math.h>
#include <stddef.h>
#include <string.h>

typedef struct LocalMpAirSpawn {
    double position[3];
    float orientation[4];
    float velocity[3];
    uint8_t options[0x14];
} LocalMpAirSpawn;

C_ASSERT(offsetof(LocalMpAirSpawn, orientation) == 0x18);
C_ASSERT(offsetof(LocalMpAirSpawn, velocity) == 0x28);
C_ASSERT(sizeof(LocalMpAirSpawn) == 0x48);

typedef void (__fastcall *PrepareLocalMissionFn)(void *mission);
typedef void (__fastcall *AddKillStreakPointsFn)(uint8_t *player, uint32_t rule, int32_t points, int32_t related_rule);
typedef void (__fastcall *SwitchPlayerUnitFn)(void *event_mgr, void *participant, uint8_t to_air);
typedef void (__fastcall *SendUnitRespawnFn)(uint8_t *unit, const LocalMpAirSpawn *spawn);
typedef void (__fastcall *MpiSendToFn)(void *message, uint8_t recipient);
typedef uint64_t (__fastcall *UnitOnEventFn)(void *unit, const void *event, void *arg3, void *arg4);
typedef void (__fastcall *GetBattleCenterFn)(float center[2]);
typedef uint8_t (__fastcall *GetTerrainHeightFn)(const void *terrain, float x, float z, float *height,
                                                 void *normal, void *material);
typedef void (__fastcall *GetOrientationFn)(float quaternion[4], const float transform[12]);

static PrepareLocalMissionFn orig_prepare_local_mission;
static SwitchPlayerUnitFn orig_switch_player_unit;
static SendUnitRespawnFn orig_send_unit_respawn;
static MpiSendToFn orig_mpi_sendto;

static __declspec(thread) int g_in_air_event_switch;
static __declspec(thread) uint8_t *g_respawn_unit;
static int g_air_events_active;
static int g_credit_log_count;

enum { AIR_EVENT_CREDIT_LOG_LIMIT = 12 };

static int ground_arcade_air_events_enabled(void)
{
    const uint8_t *settings = g_local_mp_mission_settings;
    const char *mode;

    if (!g_air_events_active || settings == NULL || !local_mp_is_host())
        return 0;
    if (*g_lmp.use_kill_streaks != 1)
        return 0;
    mode = *(const char *const *)(settings + LMP_MIS_OFF_MODE_NAME);
    return mode != NULL && strcmp(mode, "tank_event_in_random_battles_arcade") == 0;
}

/* Resolve a killstreak tag id through Dagor's FastNameMap string table layout. */
static const char *kill_streak_rule_tag(uint32_t id)
{
    const uint8_t *nm = g_lmp.kill_streak_name_map;
    const uint64_t *entries;
    uint32_t count, packed, page, page_count;
    unsigned shift;
    const uint8_t *pages, *page_slot;
    const char *strings;

    if (nm == NULL)
        return NULL;
    entries = *(const uint64_t *const *)(nm + LMP_NAMEMAP_OFF_ENTRIES);
    count = *(const uint32_t *)(nm + LMP_NAMEMAP_OFF_COUNT);
    shift = nm[LMP_NAMEMAP_OFF_SHIFT];
    if (entries == NULL || id >= count || shift >= 32u)
        return NULL;
    packed = (uint32_t)entries[id];
    page = packed >> shift;
    page_count = *(const uint32_t *)(nm + LMP_NAMEMAP_OFF_PAGE_COUNT);
    pages = *(const uint8_t *const *)(nm + LMP_NAMEMAP_OFF_PAGES);
    if (page == page_count)
        page_slot = nm + LMP_NAMEMAP_OFF_TAIL_PAGE;
    else if (page < page_count && pages != NULL)
        page_slot = pages + (size_t)page * 16u;
    else
        return NULL;
    strings = *(const char *const *)page_slot;
    return strings != NULL ? strings + (packed & ((1u << shift) - 1u)) : NULL;
}

static int is_air_event_tag(const char *tag)
{
    return tag != NULL && (strcmp(tag, "fighter") == 0 || strcmp(tag, "attacker") == 0 || strcmp(tag, "bomber") == 0);
}

static float surface_height(const void *terrain, float x, float z)
{
    float height = 0.0f;
    GetTerrainHeightFn query = (GetTerrainHeightFn)g_lmp.air_event_terrain_height;

    if (query != NULL && query(terrain, x, z, &height, NULL, NULL) && isfinite(height) && height > 0.0f)
        return height;
    return 0.0f;
}

/* Read stock spawn distance, altitude and speed from gameplay.blk's spawnPos table for this rank. */
static int lookup_stock_spawn_params(float *out_dist, float *out_alt, float *out_speed_mps)
{
    const uint8_t *gameplay = g_lmp.gameplay ? *(const uint8_t *const *)g_lmp.gameplay : NULL;
    const uint8_t *rules;
    uint32_t rule_count, i;
    int32_t rank;

    if (gameplay == NULL || g_lmp.mission_max_rank == NULL || LMP_KS_SPAWN_POS_STRIDE < 0x50u)
        return 0;
    rules = *(const uint8_t *const *)(gameplay + LMP_GP_OFF_KS_RULES);
    rule_count = *(const uint32_t *)(gameplay + LMP_GP_OFF_KS_RULE_COUNT);
    rank = *(const int32_t *)g_lmp.mission_max_rank;
    if (rules == NULL || rule_count > 256u)
        return 0;
    for (i = 0; i < rule_count; i++) {
        const uint8_t *rule = rules + (size_t)i * LMP_KS_RULE_STRIDE;
        const char *tag = kill_streak_rule_tag(*(const uint32_t *)(rule + LMP_KS_RULE_OFF_TAG));
        const uint8_t *table;
        uint32_t count, j;

        if (tag == NULL || (strcmp(tag, "attacker") != 0 && strcmp(tag, "bomber") != 0))
            continue;
        table = *(const uint8_t *const *)(rule + LMP_KS_RULE_OFF_SPAWN_POS);
        count = *(const uint32_t *)(rule + LMP_KS_RULE_OFF_SPAWN_POS_CNT);
        if (table == NULL || count > 64u)
            continue;
        for (j = 0; j < count; j++) {
            const uint8_t *row = table + (size_t)j * LMP_KS_SPAWN_POS_STRIDE;
            int32_t min_r = *(const int32_t *)(row + LMP_KS_SP_OFF_MIN_RANK);
            int32_t max_r = *(const int32_t *)(row + LMP_KS_SP_OFF_MAX_RANK);
            if (rank >= min_r && rank <= max_r) {
                float dist = *(const float *)(row + LMP_KS_SP_OFF_INIT_DIST);
                float alt = *(const float *)(row + LMP_KS_SP_OFF_INIT_ALT);
                float kmh = *(const float *)(row + LMP_KS_SP_OFF_INIT_SPEED_KMH);
                if (isfinite(dist) && dist > 100.0f && isfinite(alt) && alt > 100.0f && isfinite(kmh) && kmh > 50.0f) {
                    *out_dist = dist;
                    *out_alt = alt;
                    *out_speed_mps = kmh / 3.6f;
                    return 1;
                }
            }
        }
    }
    return 0;
}

/* Rebuild an airborne pose from stock gameplay.blk spawnPos only when LocalMP supplied a surface pose. */
static int repair_air_spawn_if_invalid(LocalMpAirSpawn *spawn)
{
    const uint8_t *app = g_local_mp_app ? *g_local_mp_app : NULL;
    const void *terrain = app ? *(const void *const *)(app + LMP_APP_OFF_TERRAIN) : NULL;
    float x = (float)spawn->position[0], y = (float)spawn->position[1], z = (float)spawn->position[2];
    float dx = spawn->velocity[0], dz = spawn->velocity[2];
    float speed = sqrtf(dx * dx + dz * dz);
    int valid_speed = isfinite(speed) && speed >= 25.0f;
    float center[2], approach, alt, stock_speed, highest = 0.0f;
    float transform[12];
    unsigned i;

    if (terrain == NULL || *(const void *const *)(app + LMP_APP_OFF_SCORE_RULES) == NULL)
        return 0;
    if (valid_speed && fabsf(x) < 1e7f && fabsf(z) < 1e7f && isfinite(y) &&
        y >= surface_height(terrain, x, z) + 100.0f)
        return 0;
    if (!lookup_stock_spawn_params(&approach, &alt, &stock_speed))
        return 0;
    ((GetBattleCenterFn)g_lmp.air_event_battle_center)(center);
    if (!isfinite(center[0]) || !isfinite(center[1]))
        return 0;

    dx = valid_speed ? dx / speed : 1.0f;
    dz = valid_speed ? dz / speed : 0.0f;
    for (i = 0; i <= 14u; i++) {
        float d = approach * (float)i / 14.0f;
        float h = surface_height(terrain, center[0] - dx * d, center[1] - dz * d);
        if (h > highest)
            highest = h;
    }
    x = center[0] - dx * approach;
    y = highest + alt;
    z = center[1] - dz * approach;
    speed = valid_speed ? speed : stock_speed;
    memset(transform, 0, sizeof(transform));
    transform[0] = dx;  transform[2] = dz;  transform[4] = 1.0f;
    transform[6] = -dz; transform[8] = dx;
    transform[9] = x;   transform[10] = y;  transform[11] = z;
    ((GetOrientationFn)g_lmp.air_event_orientation)(spawn->orientation, transform);
    spawn->position[0] = x;
    spawn->position[1] = y;
    spawn->position[2] = z;
    spawn->velocity[0] = dx * speed;
    spawn->velocity[1] = 0.0f;
    spawn->velocity[2] = dz * speed;
    return 1;
}

static void __fastcall hook_prepare_local_mission(void *mission)
{
    int restore = ground_arcade_air_events_enabled();

    orig_prepare_local_mission(mission);
    if (restore && local_mp_is_host()) {
        *g_lmp.use_kill_streaks = 1;
        log_line("local_mp: preserved MissionSettings.useKillStreaks for Ground Arcade");
    }
}

static void __fastcall hook_switch_player_unit(void *event_mgr, void *participant, uint8_t to_air)
{
    int previous = g_in_air_event_switch;

    if (to_air != 0 && ground_arcade_air_events_enabled())
        g_in_air_event_switch = 1;
    orig_switch_player_unit(event_mgr, participant, to_air);
    g_in_air_event_switch = previous;
}

static void __fastcall hook_send_unit_respawn(uint8_t *unit, const LocalMpAirSpawn *spawn)
{
    uint8_t *previous;
    __declspec(align(16)) LocalMpAirSpawn recovered;

    if (!g_in_air_event_switch || unit == NULL || spawn == NULL || !ground_arcade_air_events_enabled()) {
        orig_send_unit_respawn(unit, spawn);
        return;
    }
    previous = g_respawn_unit;
    g_respawn_unit = unit;
    recovered = *spawn;
    if (repair_air_spawn_if_invalid(&recovered)) {
        log_line("local_mp: rebuilt Ground Arcade air spawn from (%.1f, %.1f, %.1f) to (%.1f, %.1f, %.1f)",
                 spawn->position[0], spawn->position[1], spawn->position[2],
                 recovered.position[0], recovered.position[1], recovered.position[2]);
        spawn = &recovered;
    }
    orig_send_unit_respawn(unit, spawn);
    g_respawn_unit = previous;
}

static void __fastcall hook_mpi_sendto(void *message, uint8_t recipient)
{
    uint8_t *unit = g_respawn_unit;
    const uint8_t *packet = (const uint8_t *)message;

    if (unit == NULL || recipient != 0xffu || packet == NULL ||
        *(uint8_t *const *)(packet + LMP_MPI_MSG_OFF_OBJ) != unit ||
        *(const uint16_t *)(packet + LMP_MPI_MSG_OFF_ID) != LMP_MPI_MSG_UNIT_RESPAWN) {
        orig_mpi_sendto(message, recipient);
        return;
    }
    /* Clear scope while delivering so nested messages follow the normal mpi::sendto path. */
    g_respawn_unit = NULL;
    ((UnitOnEventFn)g_lmp.unit_on_event)(unit, message, NULL, NULL);
    g_respawn_unit = unit;
}

int local_mp_dispatch_respawn_request(uint8_t *unit, const void *request)
{
    uint8_t *previous;

    if (!g_air_events_active || !local_mp_is_host())
        return 0;
    previous = g_respawn_unit;
    g_respawn_unit = unit;
    ((UnitOnEventFn)g_lmp.unit_on_event)(unit, request, NULL, NULL);
    g_respawn_unit = previous;
    return 1;
}

void local_mp_credit_air_event_kill(uint8_t *player, int aircraft_victim)
{
    const uint8_t *gameplay, *rules, *progress;
    uint32_t rule_count, player_rule_count, i;
    AddKillStreakPointsFn add_points = (AddKillStreakPointsFn)g_lmp.add_kill_streak_points;

    if (add_points == NULL || player == NULL || !ground_arcade_air_events_enabled())
        return;
    gameplay = *(const uint8_t *const *)g_lmp.gameplay;
    progress = *(const uint8_t *const *)(player + LMP_MP_OFF_KS_PROGRESS + LMP_TAB_OFF_DATA);
    player_rule_count = *(const uint32_t *)(player + LMP_MP_OFF_KS_PROGRESS + LMP_TAB_OFF_COUNT);
    if (gameplay == NULL || progress == NULL || player_rule_count == 0u)
        return;
    rules = *(const uint8_t *const *)(gameplay + LMP_GP_OFF_KS_RULES);
    rule_count = *(const uint32_t *)(gameplay + LMP_GP_OFF_KS_RULE_COUNT);
    if (rules == NULL || rule_count > 256u || player_rule_count > rule_count)
        return;

    for (i = 0; i < player_rule_count; i++) {
        const uint8_t *rule = rules + (size_t)i * LMP_KS_RULE_STRIDE;
        const char *tag = kill_streak_rule_tag(*(const uint32_t *)(rule + LMP_KS_RULE_OFF_TAG));
        int32_t points;

        if (!is_air_event_tag(tag))
            continue;
        points = *(const int32_t *)(rule + (aircraft_victim ? LMP_KS_RULE_OFF_AIR_AI_MULT : LMP_KS_RULE_OFF_GROUND_AI_MULT));
        if (points > 0) {
            add_points(player, i, points, -1);
            if (g_credit_log_count < AIR_EVENT_CREDIT_LOG_LIMIT) {
                ++g_credit_log_count;
                log_line("local_mp: Ground Arcade air event %s +%d (counter %u)", tag, (int)points,
                         (unsigned)progress[(size_t)i * LMP_KS_PROGRESS_STRIDE]);
            }
        }
    }
}

int install_local_mp_air_event_hooks(void)
{
    const LocalMpHookSpec hooks[] = {
        { "prepare_local_mission", g_lmp.prepare_local_mission, (void *)&hook_prepare_local_mission, (void **)&orig_prepare_local_mission },
        { "air_event_switch_unit", g_lmp.air_event_switch_unit, (void *)&hook_switch_player_unit, (void **)&orig_switch_player_unit },
        { "send_unit_respawn", g_lmp.send_unit_respawn, (void *)&hook_send_unit_respawn, (void **)&orig_send_unit_respawn },
        { "mpi_sendto", g_lmp.mpi_sendto, (void *)&hook_mpi_sendto, (void **)&orig_mpi_sendto },
    };

    if (!local_mp_queue_hooks("local_mp_air_events", hooks, sizeof(hooks) / sizeof(hooks[0])))
        return 0;
    g_air_events_active = 1;
    return 1;
}
