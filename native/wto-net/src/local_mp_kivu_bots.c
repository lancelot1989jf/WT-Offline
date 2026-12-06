/* The isolated Kivu roster assigns one unit at a time to each existing LocalMP AI seat. */
#include "hooks.h"
#include "hook_config.h"
#include "local_mp_internal.h"
#include "local_mp_offsets.h"

#include <string.h>

#define KIVU_SEATS 128u
#define KIVU_TEAM_SEATS (KIVU_SEATS / 2u)
#define KIVU_BOT_NAME_SIZE 64u
#define KIVU_BOT_TIMEOUT_MS 20000u
#define KIVU_BOT_RESPAWN_MS 5000u
#define KIVU_BOT_INTERVAL_MS 120u
#define KIVU_MAX_PENDING_BOTS 4u
#define KIVU_MAX_FAILED_ATTEMPTS 3u

typedef enum KivuBotPhase {
    BOT_COOLDOWN, BOT_RESERVE, BOT_CREATING, BOT_REQUESTED, BOT_ACTIVE, BOT_FAILED
} KivuBotPhase;

typedef struct KivuBot {
    char name[KIVU_BOT_NAME_SIZE];
    uint32_t reserve_eid;
    uint32_t candidate_eid;
    uint32_t original_eid;
    int32_t unit_id;
    uint64_t deadline;
    unsigned attempt;
    unsigned failures;
    uint8_t team;
    uint8_t traced;
    KivuBotPhase phase;
} KivuBot;

static KivuBot g_bots[KIVU_SEATS];
static char g_bot_names[2][KIVU_TEAM_SEATS][KIVU_BOT_NAME_SIZE];
static unsigned g_bot_counts[2];
static unsigned g_next_bot_name[2];
static uint32_t g_stock_request_eids[KIVU_SEATS];
static int g_roster_ready;
static int g_reported_missing_roster;
static unsigned g_next_pid;
static uint64_t g_next_deployment;
static uint64_t g_next_summary;
static uint8_t g_traced_team[3];
static __declspec(thread) unsigned g_creating_pid;

static uint32_t owned_eid(const uint8_t *owner)
{
    return *(const uint32_t *)(owner + LMP_MP_OFF_UNIT_EID);
}

static uint8_t *bot_owner(unsigned pid)
{
    uint8_t *owner;

    if (pid == 0 || pid >= KIVU_SEATS)
        return NULL;
    owner = local_mp_find_mplayer(-1, (uint8_t)pid);
    if (owner == NULL || owner[LMP_MP_OFF_PID] != pid || local_mp_is_local_mplayer(owner) ||
        *(const int64_t *)(owner + LMP_MP_OFF_USER_ID) >= -1)
        return NULL;
    return owner;
}

int local_mp_kivu_bot_slot(int pid)
{
    return pid > 0 && bot_owner((unsigned)pid) != NULL;
}

static unsigned team_roster(const char *csv, char names[KIVU_TEAM_SEATS][KIVU_BOT_NAME_SIZE])
{
    unsigned count = 0;

    while (csv != NULL && *csv != '\0') {
        size_t length = strspn(csv, "abcdefghijklmnopqrstuvwxyz_0123456789");
        if (length == 0 || length >= KIVU_BOT_NAME_SIZE || count >= KIVU_TEAM_SEATS ||
            (csv[length] != '\0' && csv[length] != ';'))
            return 0;
        memcpy(names[count], csv, length);
        names[count++][length] = '\0';
        if (csv[length] == '\0')
            break;
        csv += length + 1;
        if (*csv == '\0')
            return 0;
    }
    return count;
}

static int read_roster(void)
{
    const uint8_t *settings = g_local_mp_mission_settings + LMP_MIS_OFF_CUSTOM_BOTS;
    g_bot_counts[0] = team_roster(g_lmp_datablock_get_str(settings, "wtoKivuBotUnitsA", ""), g_bot_names[0]);
    g_bot_counts[1] = team_roster(g_lmp_datablock_get_str(settings, "wtoKivuBotUnitsB", ""), g_bot_names[1]);
    if (g_bot_counts[0] == 0 || g_bot_counts[1] == 0 || g_bot_counts[0] + g_bot_counts[1] >= KIVU_SEATS) {
        if (!g_reported_missing_roster) {
            log_line("local_mp: infantry roster unavailable (teamA=%u teamB=%u); using the stock bot pool",
                g_bot_counts[0], g_bot_counts[1]);
            g_reported_missing_roster = 1;
        }
        return 0;
    }
    log_line("local_mp: infantry AI roster received (teamA=%u teamB=%u)", g_bot_counts[0], g_bot_counts[1]);
    return 1;
}

static int assign_seat(KivuBot *bot, const uint8_t *owner)
{
    const unsigned team = owner[LMP_MP_OFF_TEAM];
    unsigned side, index;

    if (bot->team != 0)
        return bot->team == team;
    if (team < 1 || team > 2)
        return 0;
    side = team - 1;
    index = g_next_bot_name[side]++;
    /* The engine can publish the teams several frames apart. An extra seat uses
     * a soldier from that team rather than consuming a second support quota. */
    if (index >= g_bot_counts[side])
        index = g_bot_counts[side] - 1;
    strcpy_s(bot->name, sizeof(bot->name), g_bot_names[side][index]);
    bot->team = (uint8_t)team;
    return 1;
}

int local_mp_kivu_bot_uses_roster(const uint8_t *unit)
{
    const uint8_t *owner;

    if (unit == NULL || !local_mp_kivu_is_active())
        return 0;
    owner = *(uint8_t *const *)(unit + LMP_UNIT_OFF_MPLAYER);
    if (owner == NULL || bot_owner(owner[LMP_MP_OFF_PID]) != owner)
        return 0;
    if (!g_roster_ready)
        g_roster_ready = read_roster();
    return g_roster_ready && assign_seat(&g_bots[owner[LMP_MP_OFF_PID]], owner);
}

void local_mp_kivu_bots_reset(void)
{
    memset(g_bots, 0, sizeof(g_bots));
    memset(g_traced_team, 0, sizeof(g_traced_team));
    memset(g_next_bot_name, 0, sizeof(g_next_bot_name));
    memset(g_stock_request_eids, 0, sizeof(g_stock_request_eids));
    g_roster_ready = 0;
    g_reported_missing_roster = 0;
    g_next_pid = 1;
    g_next_deployment = 0;
    g_next_summary = 0;
    g_creating_pid = 0;
}

int local_mp_kivu_bot_creating(int pid, int32_t unit_id)
{
    return g_roster_ready && pid > 0 && pid < (int)KIVU_SEATS &&
        (g_creating_pid == 0 || g_creating_pid == (unsigned)pid) &&
        g_bots[pid].unit_id == unit_id &&
        (g_bots[pid].phase == BOT_CREATING || g_bots[pid].phase == BOT_REQUESTED);
}

void local_mp_kivu_bot_created(int pid, int32_t unit_id, uint32_t eid)
{
    KivuBot *bot;

    if (!local_mp_kivu_bot_creating(pid, unit_id))
        return;
    bot = &g_bots[pid];
    if (eid != bot->original_eid && bot->phase == BOT_CREATING && bot->candidate_eid == 0)
        bot->candidate_eid = eid;
}

static void cooldown(KivuBot *bot, uint64_t now)
{
    bot->candidate_eid = 0;
    bot->reserve_eid = 0;
    bot->original_eid = 0;
    bot->phase = BOT_COOLDOWN;
    bot->deadline = now + KIVU_BOT_RESPAWN_MS;
}

static void spawn_failed(KivuBot *bot, unsigned pid, uint64_t now, const char *reason)
{
    log_line("local_mp: Kivu bot pid=%u team=%u life=%u unit=%s failed (%s, stage=%d, eid=%08x)",
        pid, bot->team, bot->attempt, bot->name, reason, (int)bot->phase, bot->candidate_eid);
    if (bot->candidate_eid != bot->original_eid)
        local_mp_kivu_destroy(bot->candidate_eid);
    local_mp_kivu_destroy(bot->reserve_eid);
    cooldown(bot, now);
    if (++bot->failures >= KIVU_MAX_FAILED_ATTEMPTS)
        bot->phase = BOT_FAILED;
}

static const char *bare_unit_name(const uint8_t *unit)
{
    const char *name = unit ? local_mp_unit_name(unit) : NULL;
    const char *slash = name ? strrchr(name, '/') : NULL;

    return slash ? slash + 1 : name;
}

static uint8_t *seat_unit(uint8_t *owner, uint32_t eid)
{
    uint8_t *unit = eid != 0 && owned_eid(owner) == eid ? g_lmp_get_unit_by_eid(eid) : NULL;

    return unit != NULL && *(uint8_t *const *)(unit + LMP_UNIT_OFF_MPLAYER) == owner ? unit : NULL;
}

static void prepare_unit(KivuBot *bot, unsigned pid, uint8_t *owner, uint64_t now)
{
    uint8_t *unit = seat_unit(owner, owned_eid(owner));
    const char *name = bare_unit_name(unit);
    unsigned previous;
    int accepted;

    if (name == NULL || strcmp(name, "dummy_plane") != 0) {
        if (bot->reserve_eid == 0 || owned_eid(owner) != bot->reserve_eid) {
            uint8_t *reserve = local_mp_kivu_get_reserve(owner, &bot->reserve_eid);
            if (reserve != NULL)
                local_mp_kivu_bind_unit(owner, reserve);
        }
        return;
    }

    bot->original_eid = owned_eid(owner);
    bot->unit_id = *(const uint16_t *)(unit + g_lmp.kivu_unit_uid) & 0x7ff;
    if (bot->original_eid == bot->reserve_eid)
        bot->reserve_eid = 0;
    bot->phase = BOT_CREATING;
    previous = g_creating_pid;
    g_creating_pid = pid;
    accepted = local_mp_kivu_change_bot(unit, bot->name);
    g_creating_pid = previous;
    if (!accepted)
        spawn_failed(bot, pid, now, "engine refused loadout");
}

static void update_deployment(KivuBot *bot, unsigned pid, uint8_t *owner, uint64_t now)
{
    uint8_t *unit;
    unsigned previous;
    int sent;

    if (bot->phase == BOT_ACTIVE) {
        if (seat_unit(owner, bot->candidate_eid) == NULL)
            cooldown(bot, now);
        return;
    }
    if (bot->phase == BOT_COOLDOWN || bot->phase == BOT_FAILED)
        return;
    if (now >= bot->deadline) {
        spawn_failed(bot, pid, now, "deployment timeout");
        return;
    }
    if (bot->phase == BOT_RESERVE) {
        prepare_unit(bot, pid, owner, now);
        return;
    }

    unit = seat_unit(owner, bot->candidate_eid);
    if (unit == NULL && bot->phase == BOT_REQUESTED) {
        const uint32_t eid = owned_eid(owner);
        uint8_t *soldier = seat_unit(owner, eid);
        if (eid != bot->original_eid && soldier != NULL &&
            *(const uint16_t *)(soldier + LMP_UNIT_OFF_TYPE) == LMP_UNIT_TYPE_HUMAN &&
            (*(const uint16_t *)(soldier + g_lmp.kivu_unit_uid) & 0x7ff) == bot->unit_id) {
            bot->candidate_eid = eid;
            unit = soldier;
        }
    }
    if (unit == NULL)
        return;
    {
        const char *name = bare_unit_name(unit);
        if (name == NULL || strcmp(name, bot->name) != 0) {
            spawn_failed(bot, pid, now, "unexpected unit");
            return;
        }
    }
    if (!local_mp_kivu_unit_delayed(unit)) {
        bot->phase = BOT_ACTIVE;
        bot->failures = 0;
        if (bot->traced)
            log_line("local_mp: Kivu bot active (pid=%u team=%u life=%u unit=%s eid=%08x)",
                pid, bot->team, bot->attempt, bot->name, bot->candidate_eid);
    } else if (bot->phase == BOT_CREATING) {
        if (!g_traced_team[bot->team] && *(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE) == LMP_UNIT_TYPE_HUMAN) {
            g_traced_team[bot->team] = 1;
            bot->traced = 1;
        }
        bot->phase = BOT_REQUESTED;
        if (bot->traced)
            log_line("local_mp: Kivu bot requesting auto base (pid=%u team=%u life=%u unit=%s eid=%08x)",
                pid, bot->team, bot->attempt, bot->name, bot->candidate_eid);
        previous = g_creating_pid;
        g_creating_pid = pid;
        sent = local_mp_kivu_send_spawn(unit, owner, -1);
        g_creating_pid = previous;
        if (!sent)
            spawn_failed(bot, pid, now, "respawn bridge unavailable");
    }
}

void local_mp_kivu_bot_actor_ready(uint8_t *unit, uint8_t *owner, uint32_t eid)
{
    unsigned pid = owner[LMP_MP_OFF_PID];
    KivuBot *bot;
    const char *name;

    if (bot_owner(pid) != owner || !local_mp_kivu_unit_delayed(unit))
        return;
    bot = &g_bots[pid];
    name = bare_unit_name(unit);
    if (g_roster_ready && bot->phase == BOT_CREATING && name != NULL && strcmp(name, bot->name) == 0 &&
        eid != bot->original_eid && (bot->candidate_eid == 0 || eid == bot->candidate_eid) &&
        (*(const uint16_t *)(unit + g_lmp.kivu_unit_uid) & 0x7ff) == bot->unit_id) {
        bot->candidate_eid = eid;
        update_deployment(bot, pid, owner, GetTickCount64());
    } else if ((!g_roster_ready || bot->team == 0) && g_stock_request_eids[pid] != eid) {
        g_stock_request_eids[pid] = eid;
        local_mp_kivu_send_spawn(unit, owner, -1);
    }
}

void local_mp_kivu_bot_died(uint8_t *unit)
{
    uint8_t *owner;
    KivuBot *bot;
    unsigned pid;

    if (!g_roster_ready || unit == NULL || !local_mp_kivu_is_active())
        return;
    owner = *(uint8_t *const *)(unit + LMP_UNIT_OFF_MPLAYER);
    if (owner == NULL)
        return;
    pid = owner[LMP_MP_OFF_PID];
    if (bot_owner(pid) != owner)
        return;
    bot = &g_bots[pid];
    if (bot->phase != BOT_ACTIVE || seat_unit(owner, bot->candidate_eid) != unit)
        return;
    if (bot->traced)
        log_line("local_mp: Kivu bot died (pid=%u team=%u life=%u eid=%08x)",
            pid, bot->team, bot->attempt, bot->candidate_eid);
    cooldown(bot, GetTickCount64());
}

typedef struct KivuBotTotals {
    unsigned participants, infantry, tanks, helicopters, aircraft, ships, pending, failed;
} KivuBotTotals;

static void report_roster(uint64_t now)
{
    KivuBotTotals side[3] = { 0 };
    unsigned pid, team;

    if (now < g_next_summary)
        return;
    g_next_summary = now + 10000u;
    for (pid = 1; pid < KIVU_SEATS; ++pid) {
        KivuBot *bot = &g_bots[pid];
        uint8_t *owner = bot_owner(pid);
        KivuBotTotals *totals = &side[bot->team];
        uint8_t *unit = owner && bot->phase == BOT_ACTIVE ? seat_unit(owner, bot->candidate_eid) : NULL;

        if (bot->team == 0)
            continue;
        ++totals->participants;
        if (bot->phase == BOT_FAILED)
            ++totals->failed;
        else if (unit == NULL)
            ++totals->pending;
        else {
            switch (*(const uint16_t *)(unit + LMP_UNIT_OFF_TYPE)) {
            case LMP_UNIT_TYPE_HUMAN: ++totals->infantry; break;
            case LMP_UNIT_TYPE_HELICOPTER: ++totals->helicopters; break;
            case LMP_UNIT_TYPE_AIRCRAFT: ++totals->aircraft; break;
            case LMP_UNIT_TYPE_SHIP: ++totals->ships; break;
            default: ++totals->tanks; break;
            }
        }
    }
    for (team = 1; team <= 2; ++team) {
        const KivuBotTotals *total = &side[team];
        log_line("local_mp: Kivu AI team=%u seats=%u fielded infantry=%u ground=%u helicopter=%u air=%u naval=%u pending=%u failed=%u",
            team, total->participants, total->infantry, total->tanks, total->helicopters,
            total->aircraft, total->ships, total->pending, total->failed);
    }
}

void local_mp_kivu_bots_update(void)
{
    unsigned pid, scanned, pending = 0;
    uint64_t now;

    if (!g_roster_ready || !local_mp_kivu_is_active())
        return;
    now = GetTickCount64();
    for (pid = 1; pid < KIVU_SEATS; ++pid) {
        KivuBot *bot = &g_bots[pid];
        uint8_t *owner = bot_owner(pid);
        if (owner != NULL && assign_seat(bot, owner))
            update_deployment(bot, pid, owner, now);
        if (bot->phase == BOT_RESERVE || bot->phase == BOT_CREATING || bot->phase == BOT_REQUESTED)
            ++pending;
    }
    report_roster(now);
    if (pending >= KIVU_MAX_PENDING_BOTS || now < g_next_deployment)
        return;
    for (scanned = 1; scanned < KIVU_SEATS; ++scanned) {
        KivuBot *bot = &g_bots[g_next_pid];
        pid = g_next_pid++;
        if (g_next_pid == KIVU_SEATS)
            g_next_pid = 1;
        if (bot->team == 0 || bot->phase != BOT_COOLDOWN || now < bot->deadline)
            continue;
        ++bot->attempt;
        bot->phase = BOT_RESERVE;
        bot->deadline = now + KIVU_BOT_TIMEOUT_MS;
        g_next_deployment = now + KIVU_BOT_INTERVAL_MS;
        return;
    }
}
