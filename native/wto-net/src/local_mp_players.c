/*
 * LocalMP player team alignment, AI MPlayer <-> Unit ownership binding,
 * asynchronous aircraftChangeResultFromHost handshake, and spawn-slot bookkeeping.
 */
#include "hooks.h"
#include "hook_config.h"
#include "local_mp_internal.h"
#include "local_mp_offsets.h"

#include "MinHook.h"

#include <string.h>

typedef void (__fastcall *GuiStateUpdateFn)(uint8_t *gui_state_obj, float dt);
typedef void (__fastcall *MPlayerInitFromMatchingFn)(uint8_t *mplayer, uint8_t *info, uint64_t uid);
typedef uint8_t (__fastcall *IsSlotReadyAtHostFn)(int32_t slot_id, const char *unit_name, uint8_t debug);

static GuiStateUpdateFn orig_gui_state_update;
static MPlayerInitFromMatchingFn orig_mplayer_init_matching;
static LmpDoRespawnFn orig_do_respawn;
static IsSlotReadyAtHostFn orig_is_slot_ready_at_host;

/* The stock changeAircraftErrConsts module defines acceptance as 0. */
#define CHANGE_RESULT_NONE (-1)
#define CHANGE_RESULT_ACCEPT 0

static int32_t g_pending_change_result = CHANGE_RESULT_NONE;
static int g_respawn_dispatched = 0;
static int32_t g_pending_slot_id = -1;
static int32_t g_pending_spare_type = -1;
static int32_t g_pending_base_id = -1;
/* Holds the source token or a classic inventory UID (item_%016llx_%x). */
static char g_pending_backup[64];

static void clear_pending_spawn(void)
{
    g_respawn_dispatched = 0;
    g_pending_slot_id = -1;
    g_pending_spare_type = -1;
    g_pending_base_id = -1;
    g_pending_backup[0] = '\0';
}

static void clear_pending_change(void)
{
    g_pending_change_result = CHANGE_RESULT_NONE;
}

void local_mp_players_reject_spawn(int32_t reason)
{
    uint8_t *player = g_local_mp_mplayer ? *g_local_mp_mplayer : NULL;

    clear_pending_spawn();
    clear_pending_change();
    g_pending_change_result = reason;
    if (player != NULL && player[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_PILOT_CONTROL)
        g_lmp_set_player_gui_state((int32_t)player[LMP_MP_OFF_PID], LMP_GUI_STATE_CA_SELECT);
}

void local_mp_players_queue_spawn(int32_t slot_id, int32_t spare_type, int32_t base_id, const char *backup,
    int is_silent)
{
    if (!is_silent || g_pending_slot_id < 0) {
        size_t length = backup ? strlen(backup) : 0;
        g_pending_slot_id = slot_id;
        g_pending_spare_type = spare_type;
        g_pending_base_id = base_id;
        g_pending_backup[0] = '\0';
        if (length > 0 && length < sizeof(g_pending_backup))
            memcpy(g_pending_backup, backup, length + 1);
    } else if (slot_id != g_pending_slot_id) {
        g_pending_backup[0] = '\0';
    }
    if (!is_silent)
        g_respawn_dispatched = 0;
    g_pending_change_result = CHANGE_RESULT_ACCEPT;
}

static void bind_ai_mplayer_units(void)
{
    uint8_t **table = g_local_mp_player_table ? *g_local_mp_player_table : NULL;
    uint32_t count = g_local_mp_player_count ? *g_local_mp_player_count : 0;
    uint32_t i;

    if (table == NULL || count <= 1 || !g_lmp_get_unit_by_eid || !g_lmp_set_owning_mplayer)
        return;

    for (i = 1; i < count; i++) {
        uint8_t *mp = table[i];
        uint32_t eid;
        uint8_t *unit;

        if (mp == NULL)
            continue;
        eid = *(uint32_t *)(mp + LMP_MP_OFF_UNIT_EID);
        if (eid == 0)
            continue;
        unit = (uint8_t *)g_lmp_get_unit_by_eid(eid);
        if (unit != NULL && *(uint8_t **)(unit + LMP_UNIT_OFF_MPLAYER) != mp)
            g_lmp_set_owning_mplayer(unit, mp, 1, 1);
    }
}

static int32_t resolve_configured_player_team(void)
{
    const char *team_str;
    char country_buf[64];
    uint8_t saved_arcade;
    const char *short_country;
    const char *axis_country;
    const char *allies_country;

    if (g_lmp_datablock_get_str != NULL) {
        team_str = g_lmp_datablock_get_str(
            g_local_mp_mission_settings + LMP_MIS_OFF_CUSTOM_BOTS, "wtoPlayerTeam", "");
        if (team_str != NULL && strcmp(team_str, "1") == 0)
            return 1;
        if (team_str != NULL && strcmp(team_str, "2") == 0)
            return 2;
    }

    memset(country_buf, 0, sizeof(country_buf));
    saved_arcade = g_local_mp_mission_settings[LMP_MIS_OFF_ARCADE_COUNTRY];
    g_local_mp_mission_settings[LMP_MIS_OFF_ARCADE_COUNTRY] = 1;
    g_lmp_get_player_country(g_local_mp_mission_settings, 0, country_buf, (int32_t)sizeof(country_buf));
    g_local_mp_mission_settings[LMP_MIS_OFF_ARCADE_COUNTRY] = saved_arcade;

    short_country = strncmp(country_buf, "country_", 8) == 0 ? country_buf + 8 : country_buf;
    axis_country = *(const char **)(g_local_mp_mission_settings + LMP_MIS_OFF_AXIS_COUNTRY);
    allies_country = *(const char **)(g_local_mp_mission_settings + LMP_MIS_OFF_ALLIES_COUNTRY);
    if (short_country[0] != '\0') {
        if (axis_country != NULL && strcmp(short_country, axis_country) == 0)
            return 2;
        if (allies_country != NULL && strcmp(short_country, allies_country) == 0)
            return 1;
    }
    return 0;
}

static void __fastcall hook_mplayer_init_from_matching(uint8_t *mplayer, uint8_t *info, uint64_t uid)
{
    if (local_mp_is_host() && mplayer != NULL && info != NULL &&
        g_local_mp_mission_settings != NULL && g_lmp_get_player_country != NULL &&
        local_mp_is_local_mplayer(mplayer)) {
        int32_t desired_team = resolve_configured_player_team();
        if (desired_team == 1 || desired_team == 2)
            *(int32_t *)(info + LMP_MATCH_INFO_OFF_TEAM) = desired_team;
        if (*(int32_t *)(info + LMP_MATCH_INFO_OFF_SQUAD_ID) == 0)
            *(int32_t *)(info + LMP_MATCH_INFO_OFF_SQUAD_ID) = 1;
        local_mp_events_reset();
        local_mp_zones_reset();
        local_mp_kivu_reset();
        clear_pending_change();
        clear_pending_spawn();
        log_line("local_mp: initialized local player team=%d squad=%d",
            (int)(*(int32_t *)(info + LMP_MATCH_INFO_OFF_TEAM)),
            (int)(*(int32_t *)(info + LMP_MATCH_INFO_OFF_SQUAD_ID)));
    }
    orig_mplayer_init_matching(mplayer, info, uid);
}

static int has_unlimited_respawns(void)
{
    const char *value;

    if (g_local_mp_mission_settings == NULL || g_lmp_datablock_get_str == NULL)
        return 0;
    value = g_lmp_datablock_get_str(g_local_mp_mission_settings + LMP_MIS_OFF_CUSTOM_BOTS, "wtoUnlimitedRespawns", "0");
    return value != NULL && strcmp(value, "1") == 0;
}

static void finish_pending_spawn(uint8_t *mplayer)
{
    const char *hero_name;

    if (!g_respawn_dispatched || mplayer == NULL)
        return;
    if (mplayer[LMP_MP_OFF_GUI_STATE] == LMP_GUI_STATE_CA_SELECT) {
        clear_pending_spawn();
        return;
    }
    if (mplayer[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_PILOT_CONTROL)
        return;

    hero_name = g_local_mp_hero ? local_mp_unit_name(*g_local_mp_hero) : NULL;

    if (g_pending_slot_id >= 0 && g_pending_slot_id < 32) {
        uint32_t bit = 1u << (uint32_t)g_pending_slot_id;
        if (has_unlimited_respawns())
            local_mp_report_airfield_spawn(hero_name, g_pending_base_id);
        else if (g_pending_backup[0] != '\0') {
            *(uint32_t *)(mplayer + LMP_MP_OFF_USED_SPARES_MASK) |= bit;
            local_mp_report_backup_spawn(hero_name, g_pending_slot_id, g_pending_backup);
        } else if (g_pending_spare_type < 0)
            *(uint32_t *)(mplayer + LMP_MP_OFF_BROKEN_SLOTS_MASK) |= bit;
        else
            *(uint32_t *)(mplayer + LMP_MP_OFF_USED_SPARES_MASK) |= bit;
        log_line("local_mp: spawned unit='%s' slot=%d spare=%d brokenMask=0x%x spareMask=0x%x",
            hero_name ? hero_name : "", (int)g_pending_slot_id, (int)g_pending_spare_type,
            *(uint32_t *)(mplayer + LMP_MP_OFF_BROKEN_SLOTS_MASK),
            *(uint32_t *)(mplayer + LMP_MP_OFF_USED_SPARES_MASK));
    }
    clear_pending_spawn();
}

void local_mp_players_confirm_kivu_spawn(int32_t slot_id, int32_t spare_type, int32_t base_id,
    const char *backup, uint8_t *mplayer)
{
    local_mp_players_queue_spawn(slot_id, spare_type, base_id, backup, 0);
    clear_pending_change();
    g_respawn_dispatched = 1;
    finish_pending_spawn(mplayer);
}

static void deliver_change_result(uint8_t *gui_state_obj, const uint8_t *mplayer)
{
    uint8_t *econ_state;
    int32_t result;

    if (g_pending_change_result == CHANGE_RESULT_NONE)
        return;
    econ_state = local_mp_econ_state();
    if (g_pending_change_result == CHANGE_RESULT_ACCEPT) {
        if (gui_state_obj != NULL && econ_state != NULL && mplayer != NULL &&
            mplayer[LMP_MP_OFF_GUI_STATE] == LMP_GUI_STATE_CA_READY &&
            *(int32_t *)gui_state_obj == LMP_GUI_STATE_CA_READY) {
            *(float *)(gui_state_obj + 0x10) = 0.0f;
        } else
            return;
    }
    if (econ_state == NULL)
        return;
    result = g_pending_change_result;
    clear_pending_change();
    g_lmp_aircraft_change_result(econ_state, result);
}

static void __fastcall hook_gui_state_update(uint8_t *gui_state_obj, float dt)
{
    uint8_t *mplayer;

    orig_gui_state_update(gui_state_obj, dt);
    local_mp_ground_ai_update(dt);

    if (!local_mp_is_host()) {
        local_mp_kivu_reset();
        clear_pending_change();
        clear_pending_spawn();
        return;
    }

    bind_ai_mplayer_units();
    mplayer = g_local_mp_mplayer ? *g_local_mp_mplayer : NULL;
    finish_pending_spawn(mplayer);

    deliver_change_result(gui_state_obj, mplayer);
    local_mp_kivu_update(gui_state_obj, mplayer, orig_do_respawn);
}

static uint8_t __fastcall hook_do_respawn_player(void *app)
{
    uint8_t *mplayer;
    uint8_t result;
    int kivu_result;

    if (!local_mp_is_host())
        return orig_do_respawn(app);
    kivu_result = local_mp_kivu_request_spawn();
    if (kivu_result >= 0)
        return (uint8_t)kivu_result;

    mplayer = g_local_mp_mplayer ? *g_local_mp_mplayer : NULL;
    if (mplayer != NULL && mplayer[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_PILOT_CONTROL)
        g_respawn_dispatched = 1;

    result = orig_do_respawn(app);
    if (!result)
        g_respawn_dispatched = 0;
    finish_pending_spawn(mplayer);
    bind_ai_mplayer_units();
    return result;
}

static uint8_t __fastcall hook_is_slot_ready_at_host(int32_t slot_id, const char *unit_name, uint8_t debug)
{
    uint8_t *mplayer;

    if (!local_mp_is_host())
        return orig_is_slot_ready_at_host(slot_id, unit_name, debug);
    if (orig_is_slot_ready_at_host(slot_id, unit_name, debug))
        return 1;
    if (slot_id < 0 || slot_id >= 32 || unit_name == NULL || unit_name[0] == '\0')
        return 0;
    mplayer = g_local_mp_mplayer ? *g_local_mp_mplayer : NULL;
    if (mplayer == NULL)
        return 1;
    /* Allow broken slots whose backup has not been used yet; isCrewAvailableInSession enforces backup eligibility. */
    return (*(uint32_t *)(mplayer + LMP_MP_OFF_USED_SPARES_MASK) & (1u << (uint32_t)slot_id)) == 0 ? 1 : 0;
}

int install_local_mp_player_hooks(void)
{
    const LocalMpHookSpec hooks[] = {
        { "gui_state_update", g_lmp.gui_state_update, (void *)&hook_gui_state_update, (void **)&orig_gui_state_update },
        { "mplayer_init_matching", g_lmp.mplayer_init_matching, (void *)&hook_mplayer_init_from_matching, (void **)&orig_mplayer_init_matching },
        { "do_respawn_player", g_lmp.do_respawn_player, (void *)&hook_do_respawn_player, (void **)&orig_do_respawn },
        { "is_slot_ready_at_host", g_lmp.is_slot_ready_at_host, (void *)&hook_is_slot_ready_at_host, (void **)&orig_is_slot_ready_at_host },
    };

    return local_mp_queue_hooks("local_mp_players", hooks, sizeof(hooks) / sizeof(hooks[0]));
}
