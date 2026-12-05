/* Observe the stock health update for enemy bombing zones in LocalMP Air Arcade. */
#include "local_mp_internal.h"
#include "local_mp_offsets.h"

#include <math.h>

/* DAMAGE_ZONE uses basis points of the zone's full health, as read by BattleEconomy. */
#define ZONE_HEALTH_SCALE 10000

typedef void (__fastcall *ApplyZoneDamageFn)(uint8_t *zone, const uint8_t *offender, float damage, float contribution);
static ApplyZoneDamageFn orig_apply_zone_damage;
static int32_t damage_score_remainder;

void local_mp_zones_reset(void)
{
    damage_score_remainder = 0;
}

static uint8_t *local_zone_attacker(const uint8_t *zone, const uint8_t *offender)
{
    if (zone == NULL || offender == NULL || *(const uint16_t *)offender == UINT16_MAX)
        return NULL;
    if ((*(const uint16_t *)(zone + g_lmp.zone_flags) & g_lmp.zone_airfield_mask) != 0)
        return NULL;

    int zone_team = zone[g_lmp.zone_team];
    int attacker_team = *(const int32_t *)(offender + LMP_OFFENDER_OFF_ARMY);
    if ((zone_team != 1 && zone_team != 2) || attacker_team != 3 - zone_team)
        return NULL;
    uint8_t *mp = local_mp_find_mplayer(*(const int64_t *)(offender + LMP_OFFENDER_OFF_UID), offender[LMP_OFFENDER_OFF_PID]);
    return local_mp_is_local_mplayer(mp) && mp[LMP_MP_OFF_TEAM] == attacker_team ? mp : NULL;
}

static void report_zone_award(uint8_t *mp, uint32_t code, int32_t score, int32_t damage)
{
    LocalMpAwardEvent award = { code, NULL, 0, 0, NULL, damage };
    if (score > 0) {
        local_mp_add_personal_score(mp, (float)score, code);
        local_mp_mark_mplayer_dirty(mp);
    }
    local_mp_report_award_event(&award);
}

static void award_zone_damage(uint8_t *mp, float before, float after, float max_health, int32_t full_score)
{
    int32_t previous = (int32_t)(before / max_health * ZONE_HEALTH_SCALE + 0.5f);
    int32_t remaining = (int32_t)(after / max_health * ZONE_HEALTH_SCALE + 0.5f);
    int32_t lost = previous - remaining;
    if (lost <= 0)
        return;

    /* MPlayer::addScore truncates every delta. Carry fractional points across hits. */
    int64_t scaled = (int64_t)full_score * lost + damage_score_remainder;
    damage_score_remainder = (int32_t)(scaled % ZONE_HEALTH_SCALE);
    report_zone_award(mp, LMP_EXP_EVENT_DAMAGE_ZONE, (int32_t)(scaled / ZONE_HEALTH_SCALE), lost);
}

static void __fastcall hook_apply_zone_damage(uint8_t *zone, const uint8_t *offender, float damage, float contribution)
{
    uint8_t *mp = NULL;
    if (local_mp_is_host() && isfinite(damage) && damage > 0)
        mp = local_zone_attacker(zone, offender);
    int32_t damage_score = mp ? (int32_t)local_mp_score_param("wtoScore_zoneDamage") : 0;
    int32_t destroy_score = mp ? (int32_t)local_mp_score_param("wtoScore_zoneDestruction") : 0;
    if (damage_score <= 0 && destroy_score <= 0) {
        orig_apply_zone_damage(zone, offender, damage, contribution);
        return;
    }

    float before = *(const float *)(zone + g_lmp.zone_health);
    float max_health = *(const float *)(zone + g_lmp.zone_max_health);
    orig_apply_zone_damage(zone, offender, damage, contribution);

    float after = *(const float *)(zone + g_lmp.zone_health);
    if (!isfinite(max_health) || !(before <= max_health && after >= 0 && after < before) ||
        *(const float *)(zone + g_lmp.zone_max_health) != max_health)
        return;
    if (damage_score > 0)
        award_zone_damage(mp, before, after, max_health, damage_score);
    if (destroy_score > 0 && after == 0)
        report_zone_award(mp, LMP_EXP_EVENT_DESTROY_ZONE, destroy_score, 0);
}

int install_local_mp_zone_hooks(void)
{
    const LocalMpHookSpec hook = {
        "apply_zone_damage", g_lmp.apply_zone_damage, (void *)&hook_apply_zone_damage, (void **)&orig_apply_zone_damage,
    };
    return local_mp_queue_hooks("local_mp_zones", &hook, 1);
}
