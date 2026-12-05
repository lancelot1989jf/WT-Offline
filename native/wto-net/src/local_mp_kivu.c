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
#define KIVU_PHASE_TIMEOUT_MS 15000u
#define KIVU_CONFIRM_TIMEOUT_MS 20000u
#define KIVU_UNIT_NAME_MAX 96

static __declspec(align(16)) uint8_t g_reflection[LMP_REFL_SIZE];
static uint32_t g_reserve_eid;
static uint32_t g_rollback_eid;
/* Unit creation is requested on the game thread. Its resource loading is
 * asynchronous. The selector is active on that thread for the one slot. */
static __declspec(thread) int g_create_for_slot;
static __declspec(thread) int g_select_soldier_template;
static struct {
    enum KivuPhase phase;
    uint8_t *player;
    uint64_t deadline;
    int32_t slot_id, spare_type, base_id, rejection;
    uint32_t original_eid, candidate_eid;
    int32_t unit_id;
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
    if (!g_installed || !local_mp_kivu_gui_ready() || player == NULL ||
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
    if (g_spawn.phase == KIVU_CONFIRMED)
        set_phase(KIVU_RESERVE, KIVU_PHASE_TIMEOUT_MS);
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
    log_line("local_mp: Kivu %s (unit=%s slot=%d base=%d)", reason,
        g_spawn.name, g_spawn.slot_id, g_spawn.base_id);
    if (g_spawn.candidate_eid != 0 && g_spawn.candidate_eid != g_spawn.original_eid)
        fn_destroy_entity(g_lmp.kivu_entity_manager, &g_spawn.candidate_eid);
    if (matches_name(unit, RESERVE_NAME) ||
        (g_spawn.phase == KIVU_RESERVE && unit != NULL)) {
        finish_failure(player, 1);
        return;
    }
    set_phase(KIVU_RESTORE, KIVU_PHASE_TIMEOUT_MS);
}

static uint8_t *get_reserve(uint8_t *player)
{
    uint8_t *unit;

    if (g_reserve_eid == 0) {
        fn_create_reserve(&g_reserve_eid, RESERVE_NAME, "dummy_plane_default", "",
            1, (int32_t)player[LMP_MP_OFF_TEAM]);
        log_line("local_mp: Kivu rollback placeholder requested (eid=%08x)", g_reserve_eid);
    }
    unit = g_reserve_eid != 0 ? g_lmp_get_unit_by_eid(g_reserve_eid) : NULL;
    return matches_name(unit, RESERVE_NAME) ? unit : NULL;
}

static void bind_reserve(uint8_t *player, uint8_t *reserve)
{
    g_rollback_eid = g_reserve_eid;
    g_reserve_eid = 0;
    fn_set_owned(player, reserve, 1);
    /* A zero controlled EID uses the newly installed owned unit. */
    fn_set_controlled(player, 0);
}

static void wait_for_reserve(uint8_t *player)
{
    uint8_t *unit = controlled_owned_unit(player);
    uint8_t *reserve;
    uint8_t started;

    if (unit == NULL && g_rollback_eid != 0)
        return;
    reserve = get_reserve(player);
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
    g_spawn.unit_id = *(const uint16_t *)(unit + g_lmp.kivu_unit_uid) & 0x7ff;
    set_phase(KIVU_CREATE, KIVU_PHASE_TIMEOUT_MS);
    set_gui_state(player, LMP_GUI_STATE_CA_LOADING);
    g_create_for_slot = 1;
    started = ((ChangeUnitFn)g_lmp.unit_change_aircraft)(unit, g_reflection, 1);
    release_loadout();
    if (!started)
        begin_restore(player, "unit creation refused");
}

static void dispatch_spawn(uint8_t *player, LmpDoRespawnFn respawn)
{
    uint8_t *unit = controlled_owned_unit(player);
    void *app = g_local_mp_app ? *g_local_mp_app : NULL;
    uint32_t eid = owned_eid(player);

    if (player[LMP_MP_OFF_GUI_STATE] != LMP_GUI_STATE_CA_READY ||
        !matches_name(unit, g_spawn.name) ||
        (g_spawn.candidate_eid != 0 && g_spawn.candidate_eid != eid))
        return;
    if (*(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE) == LMP_UNIT_TYPE_HUMAN &&
        !g_spawn.soldier_template) {
        begin_restore(player, "no playable soldier template");
        return;
    }

    g_spawn.candidate_eid = eid;
    g_create_for_slot = 0;
    local_mp_apply_spawn_base(player, g_spawn.base_id);
    set_phase(KIVU_SPAWN, KIVU_PHASE_TIMEOUT_MS);
    log_line("local_mp: Kivu respawn requested (unit=%s base=%d eid=%08x)",
        g_spawn.name, g_spawn.base_id, eid);
    if (app == NULL || !respawn(app))
        begin_restore(player, "respawn refused");
}

void local_mp_kivu_update(uint8_t *gui_state, uint8_t *player, LmpDoRespawnFn respawn)
{
    int expired;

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
        if (player[LMP_MP_OFF_GUI_STATE] == LMP_GUI_STATE_PILOT_CONTROL &&
            owned_eid(player) == g_spawn.candidate_eid &&
            matches_name(controlled_owned_unit(player), g_spawn.name)) {
            log_line("local_mp: Kivu player controls %s at base=%d (eid=%08x)",
                g_spawn.name, g_spawn.base_id, g_spawn.candidate_eid);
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
            uint8_t *reserve = get_reserve(player);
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
    int for_player = g_create_for_slot && desc != NULL && *desc != NULL &&
        *(const int32_t *)*desc == g_spawn.unit_id;
    uint32_t *result = orig_create_unit(eid, desc, callback);

    if (for_player && g_spawn.phase == KIVU_CREATE && *eid != 0)
        g_spawn.candidate_eid = *eid;
    return result;
}

static void *__fastcall hook_template_from_description(const uint8_t *desc, void *result)
{
    int previous = g_select_soldier_template;
    void *name;

    g_select_soldier_template = g_create_for_slot && desc != NULL &&
        *(const int32_t *)desc == g_spawn.unit_id;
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
            const char *soldier = prefix + sizeof(SQUAD_PREFIX) - 1;
            int length = snprintf(playable, sizeof(playable), "%s+wto_kivu_single_soldier", soldier);
            if (soldier[0] != '\0' && length > 0 && (size_t)length < sizeof(playable)) {
                base = playable;
                override = NULL;
                g_spawn.soldier_template = 1;
                log_line("local_mp: Kivu resolved playable soldier template %s", playable);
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
