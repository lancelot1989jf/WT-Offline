/*
 * Explicit deployment in the isolated Kivu playtest. The request and the
 * actual respawn have separate lifetimes. The stock selection acknowledgement
 * drives DaGUI, and the stock UnitRespawnRequest handles the chosen base.
 */
#include "hooks.h"
#include "hook_config.h"
#include "local_mp_internal.h"
#include "local_mp_offsets.h"

#include <stdio.h>
#include <string.h>

typedef uint8_t (__fastcall *ChangeUnitFn)(void *unit, void *refl, uint8_t async);
typedef void (__fastcall *DestroyReflectionFn)(void *refl);
typedef uint32_t *(__fastcall *CreateReserveFn)(uint32_t *eid, const char *unit,
    const char *preset, const char *skin, uint8_t local, int32_t army);
typedef void (__fastcall *SetOwnedUnitFn)(uint8_t *player, void *unit, uint8_t release_previous);
typedef void (__fastcall *SetControlledUnitFn)(uint8_t *player, uint32_t eid);
typedef uint8_t (__fastcall *DestroyEntityFn)(void *manager, const uint32_t *eid);
typedef void *(__fastcall *TemplateFromDescriptionFn)(const uint8_t *desc, void *result);
typedef void *(__fastcall *ComposeTemplateFn)(void *result, uint16_t type,
    const char *base, uint8_t simple, const char *additional, const char *override);
typedef uint32_t *(__fastcall *CreateUnitFn)(uint32_t *eid, const uint8_t **desc, void *callback);

static CreateReserveFn fn_create_reserve;
static SetOwnedUnitFn fn_set_owned;
static SetControlledUnitFn fn_set_controlled;
static DestroyEntityFn fn_destroy_entity;
static TemplateFromDescriptionFn orig_template_from_description;
static ComposeTemplateFn orig_compose_template;
static CreateUnitFn orig_create_unit;
static int g_installed;

enum KivuPhase {
    KIVU_IDLE, KIVU_CONFIRM, KIVU_CONFIRMED, KIVU_RESERVE,
    KIVU_CREATE, KIVU_SPAWN, KIVU_RESTORE
};

static const char RESERVE_NAME[] = "dummy_plane";
static const char SQUAD_PREFIX[] = "squad_spawner+";
static const char *const INFANTRY_MODES[] = {
    "wto_offline_infantry_kivu_combined",
    "wto_offline_infantry_almassa",
    "wto_offline_infantry_granitograd",
};
#define KIVU_PHASE_TIMEOUT_MS 15000u
#define KIVU_CONFIRM_TIMEOUT_MS 20000u
#define KIVU_UNIT_NAME_MAX 96

enum KivuSoldierTemplate { KIVU_STOCK_TEMPLATE, KIVU_PLAYER_SOLDIER, KIVU_BOT_SOLDIER };

/* SemPlayerRespawn's decoded layout in 2.61.0.58 (App::doRespawnPlayer and
 * the 0xf02f receiver in Unit::onEvent). The host delivers it in-process. */
typedef struct KivuRespawnRequest {
    void *vtable;
    void *unit;
    int32_t source_connection;
    uint8_t header_tail[12];
    uint16_t id;
    uint8_t sender;
    uint8_t stream[0xd0 - 0x23];
    int8_t base;
    int32_t spawn_on_pid;
    float position[3];
} KivuRespawnRequest;

C_ASSERT(offsetof(KivuRespawnRequest, id) == LMP_MPI_MSG_OFF_ID);
C_ASSERT(offsetof(KivuRespawnRequest, base) == 0xd0);
C_ASSERT(offsetof(KivuRespawnRequest, spawn_on_pid) == 0xd4);
C_ASSERT(offsetof(KivuRespawnRequest, position) == 0xd8);
C_ASSERT(sizeof(KivuRespawnRequest) == 0xe8);

static __declspec(align(16)) uint8_t g_reflection[LMP_REFL_SIZE];
static uint32_t g_reserve_eid;
static uint32_t g_rollback_eid;
static unsigned g_player_deployments;
/* Unit creation is requested on the game thread. Its resource loading is
 * asynchronous. The selector is active on that thread for the one slot. */
static __declspec(thread) int g_create_for_slot;
static __declspec(thread) enum KivuSoldierTemplate g_select_soldier_template;
static struct {
    enum KivuPhase phase;
    uint8_t *player;
    uint64_t deadline;
    int32_t slot_id, spare_type, base_id, rejection;
    uint32_t original_eid, candidate_eid;
    int32_t unit_id;
    unsigned life;
    int soldier_template;
    int owns_reflection;
    char name[KIVU_UNIT_NAME_MAX];
    char backup[64];
} g_spawn;

static void set_phase(enum KivuPhase phase, uint32_t timeout_ms)
{
    g_spawn.phase = phase;
    g_spawn.deadline = GetTickCount64() + timeout_ms;
}

static void release_loadout(void)
{
    if (g_spawn.owns_reflection) {
        ((DestroyReflectionFn)g_lmp.refl_dtor)(g_reflection);
        g_spawn.owns_reflection = 0;
    }
}

static void clear_request(void)
{
    g_create_for_slot = 0;
    release_loadout();
    memset(&g_spawn, 0, sizeof(g_spawn));
}

void local_mp_kivu_reset(void)
{
    clear_request();
    g_reserve_eid = 0;
    g_rollback_eid = 0;
    g_player_deployments = 0;
    local_mp_kivu_bots_reset();
}

static const char *bare_name(const char *name)
{
    const char *slash = name == NULL ? NULL : strrchr(name, '/');
    return slash == NULL ? name : slash + 1;
}

static int matches_name(const uint8_t *unit, const char *name)
{
    const char *actual = bare_name(local_mp_unit_name(unit));
    return actual != NULL && strcmp(actual, name) == 0;
}

static uint32_t owned_eid(const uint8_t *player)
{
    return *(const uint32_t *)(player + LMP_MP_OFF_UNIT_EID);
}

static int32_t unit_uid(const uint8_t *unit)
{
    return *(const uint16_t *)(unit + g_lmp.kivu_unit_uid) & 0x7ff;
}

int local_mp_kivu_is_active(void)
{
    const char *mode;
    size_t i;

    if (!g_installed || !local_mp_is_host() || g_local_mp_mission_settings == NULL || LMP_MIS_OFF_MODE_NAME == 0)
        return 0;
    mode = *(const char *const *)(g_local_mp_mission_settings + LMP_MIS_OFF_MODE_NAME);
    if (mode != NULL)
        for (i = 0; i < sizeof(INFANTRY_MODES) / sizeof(INFANTRY_MODES[0]); ++i)
            if (strcmp(mode, INFANTRY_MODES[i]) == 0)
                return 1;
    return 0;
}

int local_mp_kivu_unit_delayed(const uint8_t *unit)
{
    return (*(const uint32_t *)(unit + g_lmp.kivu_unit_flags) & g_lmp.kivu_unit_delayed_mask) != 0;
}

static int owned_pid(const uint8_t *desc)
{
    if (desc == NULL || desc[g_lmp.kivu_desc_owned] != 1 || !local_mp_kivu_is_active())
        return -1;
    return *(const int32_t *)(desc + g_lmp.kivu_desc_player_id);
}

int local_mp_kivu_send_spawn(uint8_t *unit, uint8_t *player, int32_t base_id)
{
    __declspec(align(16)) KivuRespawnRequest request = { 0 };

    if (!local_mp_kivu_is_active() || unit == NULL || player == NULL || base_id < -1 || base_id >= UINT8_MAX)
        return 0;
    if (*(uint8_t *const *)(unit + LMP_UNIT_OFF_MPLAYER) != player)
        return 0;
    request.vtable = g_lmp.kivu_respawn_request_vtable;
    request.unit = unit;
    request.source_connection = -1;
    request.id = LMP_MPI_MSG_UNIT_RESPAWN_REQUEST;
    request.sender = player[LMP_MP_OFF_PID];
    request.base = (int8_t)base_id;
    request.spawn_on_pid = -1;
    local_mp_apply_spawn_base(player, base_id);
    return local_mp_dispatch_respawn_request(unit, &request);
}

/* Only use a live engine lookup. An intermediate EID can already be retired
 * by the time its reflection update reaches the player. */
static uint8_t *controlled_owned_unit(uint8_t *player)
{
    uint32_t eid = owned_eid(player);
    uint8_t *unit = eid != 0 ? g_lmp_get_unit_by_eid(eid) : NULL;
    if (unit == NULL || g_local_mp_hero == NULL || *g_local_mp_hero != unit ||
        *(uint8_t **)(unit + LMP_UNIT_OFF_MPLAYER) != player)
        return NULL;
    return unit;
}

static void set_gui_state(uint8_t *player, uint8_t state)
{
    if (player[LMP_MP_OFF_GUI_STATE] != state)
        g_lmp_set_player_gui_state((int32_t)player[LMP_MP_OFF_PID], state);
}

void *local_mp_kivu_prepare(uint8_t *player, const char *name, int32_t slot_id,
    int32_t spare_type, int32_t base_id, const char *backup, int32_t rejection)
{
    const char *bare = bare_name(name);

    /* The base is serialized as a byte by App::doRespawnPlayer (0xff = auto). */
    if (!local_mp_kivu_is_active() || !local_mp_kivu_gui_ready() || player == NULL ||
        bare == NULL || bare[0] == '\0' || strlen(bare) >= sizeof(g_spawn.name) ||
        slot_id < 0 || slot_id >= 32 || base_id < -1 || base_id >= UINT8_MAX ||
        g_spawn.phase >= KIVU_RESERVE || player[LMP_MP_OFF_GUI_STATE] == LMP_GUI_STATE_PILOT_CONTROL)
        return NULL;

    clear_request();
    g_spawn.player = player;
    g_spawn.slot_id = slot_id;
    g_spawn.spare_type = spare_type;
    g_spawn.base_id = base_id;
    g_spawn.rejection = rejection;
    g_spawn.owns_reflection = 1;
    strcpy_s(g_spawn.name, sizeof(g_spawn.name), bare);
    if (backup != NULL && strlen(backup) < sizeof(g_spawn.backup))
        strcpy_s(g_spawn.backup, sizeof(g_spawn.backup), backup);
    set_phase(KIVU_CONFIRM, KIVU_CONFIRM_TIMEOUT_MS);
    return g_reflection;
}

int local_mp_kivu_request_spawn(void)
{
    if (g_spawn.phase == KIVU_IDLE)
        return -1;
    if (g_spawn.phase == KIVU_CONFIRM)
        return 0;
    if (g_spawn.phase == KIVU_CONFIRMED) {
        g_spawn.life = ++g_player_deployments;
        set_phase(KIVU_RESERVE, KIVU_PHASE_TIMEOUT_MS);
    }
    return 1;
}

static void finish_failure(uint8_t *player, int restored)
{
    log_line("local_mp: Kivu deployment failed (unit=%s slot=%d base=%d restored=%d)",
        g_spawn.name, g_spawn.slot_id, g_spawn.base_id, restored);
    g_rollback_eid = 0;
    clear_request();
    local_mp_apply_spawn_base(player, -1);
    set_gui_state(player, LMP_GUI_STATE_CA_SELECT);
    local_mp_report_kivu_spawn(0, restored);
}

static void begin_restore(uint8_t *player, const char *reason)
{
    uint8_t *unit = controlled_owned_unit(player);

    g_create_for_slot = 0;
    log_line("local_mp: Kivu player life=%u %s (unit=%s slot=%d base=%d candidate=%08x owned=%08x)",
        g_spawn.life, reason, g_spawn.name, g_spawn.slot_id, g_spawn.base_id, g_spawn.candidate_eid,
        owned_eid(player));
    if (g_spawn.candidate_eid != 0 && g_spawn.candidate_eid != g_spawn.original_eid)
        fn_destroy_entity(g_lmp.kivu_entity_manager, &g_spawn.candidate_eid);
    if (matches_name(unit, RESERVE_NAME) ||
        (g_spawn.phase == KIVU_RESERVE && unit != NULL)) {
        finish_failure(player, 1);
        return;
    }
    set_phase(KIVU_RESTORE, KIVU_PHASE_TIMEOUT_MS);
}

uint8_t *local_mp_kivu_get_reserve(uint8_t *player, uint32_t *eid)
{
    uint8_t *unit;

    if (*eid == 0)
        fn_create_reserve(eid, RESERVE_NAME, "dummy_plane_default", "", 1, (int32_t)player[LMP_MP_OFF_TEAM]);
    unit = *eid != 0 ? g_lmp_get_unit_by_eid(*eid) : NULL;
    return matches_name(unit, RESERVE_NAME) ? unit : NULL;
}

void local_mp_kivu_bind_unit(uint8_t *player, uint8_t *unit)
{
    fn_set_owned(player, unit, 1);
    /* A zero controlled EID uses the newly installed owned unit. */
    fn_set_controlled(player, 0);
}

void local_mp_kivu_destroy(uint32_t eid)
{
    if (eid != 0)
        fn_destroy_entity(g_lmp.kivu_entity_manager, &eid);
}

static void bind_reserve(uint8_t *player, uint8_t *reserve)
{
    g_rollback_eid = g_reserve_eid;
    g_reserve_eid = 0;
    local_mp_kivu_bind_unit(player, reserve);
}

static void wait_for_reserve(uint8_t *player)
{
    uint8_t *unit = controlled_owned_unit(player);
    uint8_t *reserve;
    uint8_t started;

    if (unit == NULL && g_rollback_eid != 0)
        return;
    reserve = local_mp_kivu_get_reserve(player, &g_reserve_eid);
    if (reserve == NULL)
        return;
    if (unit == NULL) {
        bind_reserve(player, reserve);
        return;
    }
    if (unit == reserve) {
        g_reserve_eid = 0;
        return;
    }

    g_rollback_eid = 0;
    g_spawn.original_eid = owned_eid(player);
    g_spawn.unit_id = unit_uid(unit);
    set_phase(KIVU_CREATE, KIVU_PHASE_TIMEOUT_MS);
    set_gui_state(player, LMP_GUI_STATE_CA_LOADING);
    g_create_for_slot = 1;
    started = ((ChangeUnitFn)g_lmp.unit_change_aircraft)(unit, g_reflection, 1);
    release_loadout();
    if (!started)
        begin_restore(player, "unit creation refused");
}

static void dispatch_soldier(uint8_t *unit, uint8_t *player, uint32_t eid)
{
    g_spawn.candidate_eid = eid;
    set_phase(KIVU_SPAWN, KIVU_PHASE_TIMEOUT_MS);
    g_create_for_slot = 0;
    log_line("local_mp: infantry player life=%u initialized (unit=%s base=%d eid=%08x)",
        g_spawn.life, g_spawn.name, g_spawn.base_id, eid);
    set_gui_state(player, LMP_GUI_STATE_CA_READY);
    if (local_mp_kivu_unit_delayed(unit) && !local_mp_kivu_send_spawn(unit, player, g_spawn.base_id)) {
        log_line("local_mp: infantry player life=%u could not dispatch the stock spawn request", g_spawn.life);
        g_spawn.deadline = GetTickCount64();
    }
}

void local_mp_kivu_actor_ready(uint32_t eid)
{
    uint8_t *unit, *owner;

    if (eid == 0 || !local_mp_kivu_is_active())
        return;
    unit = g_lmp_get_unit_by_eid(eid);
    if (unit == NULL || *(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE) != LMP_UNIT_TYPE_HUMAN)
        return;
    owner = *(uint8_t **)(unit + LMP_UNIT_OFF_MPLAYER);
    if (owner == NULL || owned_eid(owner) != eid)
        return;
    if (!local_mp_is_local_mplayer(owner)) {
        local_mp_kivu_bot_actor_ready(unit, owner, eid);
        return;
    }
    if (g_spawn.phase == KIVU_CREATE && g_spawn.soldier_template && owner == g_spawn.player &&
        eid != g_spawn.original_eid && (g_spawn.candidate_eid == 0 || g_spawn.candidate_eid == eid) &&
        unit_uid(unit) == g_spawn.unit_id && matches_name(unit, g_spawn.name))
        dispatch_soldier(unit, owner, eid);
}

static void dispatch_spawn(uint8_t *player, LmpDoRespawnFn respawn)
{
    uint8_t *unit = controlled_owned_unit(player);
    void *app = g_local_mp_app ? *g_local_mp_app : NULL;
    uint32_t eid = owned_eid(player);

    if (!matches_name(unit, g_spawn.name) || (g_spawn.candidate_eid != 0 && g_spawn.candidate_eid != eid))
        return;
    if (*(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE) == LMP_UNIT_TYPE_HUMAN) {
        local_mp_kivu_actor_ready(eid);
        return;
    }
    if (player[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_CA_READY)
        return;

    g_spawn.candidate_eid = eid;
    set_phase(KIVU_SPAWN, KIVU_PHASE_TIMEOUT_MS);
    log_line("local_mp: Kivu player life=%u requesting spawn (unit=%s base=%d eid=%08x)",
        g_spawn.life, g_spawn.name, g_spawn.base_id, eid);
    local_mp_apply_spawn_base(player, g_spawn.base_id);
    g_create_for_slot = 0;
    if (app == NULL || !respawn(app))
        begin_restore(player, "respawn refused");
}

static int player_controls_deployed_unit(uint8_t *player)
{
    uint8_t *unit = controlled_owned_unit(player);
    uint32_t eid = owned_eid(player);

    if (player[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_PILOT_CONTROL ||
        !matches_name(unit, g_spawn.name) || local_mp_kivu_unit_delayed(unit))
        return 0;
    if (eid == g_spawn.candidate_eid)
        return 1;
    /* Native squad creation can replace the spawner with a soldier for the same unit and seat. */
    return g_spawn.soldier_template && eid != g_spawn.original_eid &&
        *(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE) == LMP_UNIT_TYPE_HUMAN && unit_uid(unit) == g_spawn.unit_id;
}

void local_mp_kivu_update(uint8_t *gui_state, uint8_t *player, LmpDoRespawnFn respawn)
{
    int expired;

    local_mp_kivu_bots_update();
    if (g_spawn.phase == KIVU_IDLE)
        return;
    if (player == NULL || player != g_spawn.player) {
        local_mp_kivu_reset();
        return;
    }
    expired = GetTickCount64() >= g_spawn.deadline;
    switch (g_spawn.phase) {
    case KIVU_CONFIRM: {
        uint8_t *econ = local_mp_econ_state();
        set_gui_state(player, LMP_GUI_STATE_CA_READY);
        if (econ != NULL && gui_state != NULL && *(const int32_t *)gui_state == LMP_GUI_STATE_CA_READY) {
            *(float *)(gui_state + 0x10) = 0.0f;
            set_phase(KIVU_CONFIRMED, KIVU_CONFIRM_TIMEOUT_MS);
            log_line("local_mp: Kivu loadout confirmed (unit=%s slot=%d base=%d)",
                g_spawn.name, g_spawn.slot_id, g_spawn.base_id);
            g_lmp_aircraft_change_result(econ, 0);
        } else if (expired) {
            int32_t rejection = g_spawn.rejection;
            clear_request();
            set_gui_state(player, LMP_GUI_STATE_CA_SELECT);
            local_mp_players_reject_spawn(rejection);
        }
        break;
    }
    case KIVU_CONFIRMED:
        /* Stock can hold the confirmed choice through the pre-battle countdown.
         * A later selection replaces it and match teardown frees it. */
        break;
    case KIVU_RESERVE:
        if (expired) {
            if (g_reserve_eid != 0)
                fn_destroy_entity(g_lmp.kivu_entity_manager, &g_reserve_eid);
            g_reserve_eid = 0;
            begin_restore(player, "placeholder preparation timed out");
        } else
            wait_for_reserve(player);
        break;
    case KIVU_CREATE:
        if (expired)
            begin_restore(player, "unit creation timed out");
        else
            dispatch_spawn(player, respawn);
        break;
    case KIVU_SPAWN:
        if (player_controls_deployed_unit(player)) {
            log_line("local_mp: Kivu player life=%u controls %s at base=%d (eid=%08x)",
                g_spawn.life, g_spawn.name, g_spawn.base_id, owned_eid(player));
            local_mp_players_confirm_kivu_spawn(g_spawn.slot_id, g_spawn.spare_type,
                g_spawn.base_id, g_spawn.backup, player);
            clear_request();
            g_rollback_eid = 0;
            local_mp_report_kivu_spawn(1, 0);
        } else if (expired || player[LMP_MP_OFF_GUI_STATE] == LMP_GUI_STATE_CA_SELECT) {
            begin_restore(player, "player control was not established");
        }
        break;
    case KIVU_RESTORE: {
        if (g_rollback_eid != 0 && g_rollback_eid == owned_eid(player) &&
            matches_name(controlled_owned_unit(player), RESERVE_NAME)) {
            finish_failure(player, 1);
        } else if (expired) {
            if (g_reserve_eid != 0)
                fn_destroy_entity(g_lmp.kivu_entity_manager, &g_reserve_eid);
            g_reserve_eid = 0;
            finish_failure(player, 0);
        } else if (g_rollback_eid == 0) {
            uint8_t *reserve = local_mp_kivu_get_reserve(player, &g_reserve_eid);
            if (reserve != NULL)
                bind_reserve(player, reserve);
        }
        break;
    }
    default:
        break;
    }
}

static uint32_t *__fastcall hook_create_unit(uint32_t *eid, const uint8_t **desc, void *callback)
{
    const uint8_t *description = desc != NULL ? *desc : NULL;
    int pid = owned_pid(description);
    int32_t unit_id = pid >= 0 ? *(const int32_t *)description : -1;
    int for_player = g_create_for_slot && pid >= 0 && g_spawn.player != NULL &&
        g_spawn.player[LMP_MP_OFF_PID] == pid &&
        unit_id == g_spawn.unit_id;
    uint32_t *result = orig_create_unit(eid, desc, callback);

    if (for_player && (g_spawn.phase == KIVU_CREATE || g_spawn.phase == KIVU_SPAWN) && *eid != 0) {
        g_spawn.candidate_eid = *eid;
        log_line("local_mp: Kivu player life=%u candidate=%08x pid=%d", g_spawn.life, *eid, pid);
    } else if (pid > 0 && *eid != 0)
        local_mp_kivu_bot_created(pid, unit_id, *eid);
    return result;
}

static void *__fastcall hook_template_from_description(const uint8_t *desc, void *result)
{
    enum KivuSoldierTemplate previous = g_select_soldier_template;
    int pid = owned_pid(desc);
    int32_t unit_id = pid >= 0 ? *(const int32_t *)desc : -1;
    void *name;

    g_select_soldier_template = KIVU_STOCK_TEMPLATE;
    if (g_create_for_slot && pid >= 0 && g_spawn.player != NULL &&
        g_spawn.player[LMP_MP_OFF_PID] == pid && unit_id == g_spawn.unit_id)
        g_select_soldier_template = KIVU_PLAYER_SOLDIER;
    else if (pid > 0 && local_mp_kivu_bot_slot(pid))
        g_select_soldier_template = KIVU_BOT_SOLDIER;
    name = orig_template_from_description(desc, result);
    g_select_soldier_template = previous;
    return name;
}

static void *__fastcall hook_compose_template(void *result, uint16_t type, const char *base,
    uint8_t simple, const char *additional, const char *override)
{
    char playable[192];
    const char *prefix = base;

    if (g_select_soldier_template && type == LMP_UNIT_TYPE_HUMAN) {
        if (override != NULL && override[0] != '\0')
            prefix = override;
        if (prefix != NULL && strncmp(prefix, SQUAD_PREFIX, sizeof(SQUAD_PREFIX) - 1) == 0) {
            const char *role = g_select_soldier_template == KIVU_PLAYER_SOLDIER ? "player" : "bot";
            int length = snprintf(playable, sizeof(playable), "%s+wto_infantry_%s_spawner", prefix, role);
            if (length > 0 && (size_t)length < sizeof(playable)) {
                base = playable;
                override = NULL;
                if (g_select_soldier_template == KIVU_PLAYER_SOLDIER)
                    g_spawn.soldier_template = 1;
                if (g_select_soldier_template == KIVU_PLAYER_SOLDIER)
                    log_line("local_mp: Kivu player life=%u template=%s", g_spawn.life, playable);
            }
        }
    }
    return orig_compose_template(result, type, base, simple, additional, override);
}

int install_local_mp_kivu_hooks(void)
{
    const LocalMpHookSpec hooks[] = {
        { "kivu_create_unit", g_lmp.kivu_create_unit, (void *)&hook_create_unit, (void **)&orig_create_unit },
        { "kivu_template_from_desc", g_lmp.kivu_template_from_desc, (void *)&hook_template_from_description, (void **)&orig_template_from_description },
        { "kivu_compose_template", g_lmp.kivu_compose_template, (void *)&hook_compose_template, (void **)&orig_compose_template },
    };

    fn_create_reserve = (CreateReserveFn)g_lmp.kivu_create_reserve;
    fn_set_owned = (SetOwnedUnitFn)g_lmp.kivu_set_owned;
    fn_set_controlled = (SetControlledUnitFn)g_lmp.set_controlled_unit;
    fn_destroy_entity = (DestroyEntityFn)g_lmp.kivu_destroy_entity;
    if (fn_set_controlled == NULL)
        return 0;
    g_installed = local_mp_queue_hooks("local_mp_kivu", hooks, sizeof(hooks) / sizeof(hooks[0]));
    return g_installed;
}
