// Per-bot hull state machine orchestrator: strict priority arbitration across safety/repair,
// active cover retreat, ridge withdrawal, stalemate reposition, short-halt budget, dispersion,
// 3-way reload actions, and distance-tier x task-order movement/shooting.
options indenting = 2
options no_global_heap = true
module wto_ai_tactics_common shared

require ecs
require math
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_combat_types_common
require %appGame.wtoai.wto_ai_fire_speed_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common
require %appGame.wtoai.wto_ai_crowd_common
require %appGame.wtoai.wto_ai_cover_common
require %appGame.wtoai.wto_ai_tactics_actions_common

[never_inline]
def private wto_sm_sync_engagement_counters(dt : float; var slot : WtoBotSlot&)
  assume tac = slot.tactics
  assume p = slot.perceive
  if p.hasClearLos && !!p.targetEid && !p.targetIsAir && tac.engageTargetEid != p.targetEid
    tac.engageTargetEid = p.targetEid
    tac.movingShotBlockedSince = -100.0
    tac.engageShotsNoEffect = 0
    tac.engageNoShotHalts = 0
    tac.engageTotalHaltSec = 0.0
  if tac.state == WTO_STATE_SHORT_HALT
    tac.engageTotalHaltSec += dt

[never_inline]
def private wto_sm_handle_ridge(world : WtoWorldSnap const&; now : float;
                                myPos, threatDir : float3; distXZ : float;
                                var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  if now < tac.withdrawUntil
    wto_sm_set_state(now, WTO_STATE_RIDGE_WITHDRAW, tac.withdrawAnchor, max(2.2, slot.spec.vMaxRev), "ridge_hold", distXZ, slot)
    return true
  let backDir = wto_friendly_retreat_dir(world, slot.army, myPos, threatDir)
  if !wto_terrain_is_exposed_ridge(myPos, threatDir, backDir)
    tac.onExposedRidge = false
    return false
  if !tac.onExposedRidge
    tac.onExposedRidge = true
    tac.ridgeEnterAt = now
    tac.ridgeShotsStart = slot.fire.shotCount
  let dwellOver = (now - tac.ridgeEnterAt) >= WTO_AI_TERRAIN_RIDGE_MAX_DWELL_SEC
  let shotsOver = (slot.fire.shotCount - tac.ridgeShotsStart) >= WTO_AI_TERRAIN_RIDGE_MAX_SHOTS
  if dwellOver || shotsOver || slot.fire.pitchBlocked
    let lat = float3(-backDir.z, 0.0, backDir.x)
    let side = (uint(slot.eid) & 1u) == 0u ? 1.0 : -1.0
    var anc = myPos + backDir * WTO_AI_NAV_TAC_REV_DIST_M + lat * (side * 16.0)
    anc = wto_clamp_battle_xz(anc, world.battleCenter, world.battleRadius, 40.0)
    tac.withdrawAnchor = anc
    tac.withdrawUntil = now + WTO_AI_NAV_TAC_REV_MAX_SEC
    tac.onExposedRidge = false
    slot.nav.ridgeWithdrawEvents++
    wto_sm_set_state(now, WTO_STATE_RIDGE_WITHDRAW, anc, max(2.2, slot.spec.vMaxRev), "ridge_withdraw", distXZ, slot)
    return true
  return false

[never_inline]
def private wto_sm_stop_range_allowed(distXZ : float; slot : WtoBotSlot const&) : bool
  let maxStop = slot.order.valid ? slot.order.maxStopRangeM : WTO_AI_FC_MAX_RANGE_M
  if distXZ > min(maxStop, WTO_AI_FC_MAX_RANGE_M)
    return false
  return (distXZ <= WTO_AI_FC_LONG_RANGE_M ||
    (slot.perceive.goodLosSec >= WTO_AI_FC_LONG_WINDOW_SEC && slot.perceive.visiblePointCount >= 2))

[never_inline]
def private wto_sm_continue_short_halt(now : float; myPos : float3; hasGroundTgt : bool;
                                       distXZ : float; var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  if tac.state != WTO_STATE_SHORT_HALT
    return false
  if slot.fire.shotCount > tac.haltStartShots || slot.fire.reloading
    if slot.fire.shotCount > tac.haltStartShots
      tac.engageShotsNoEffect += slot.fire.shotCount - tac.haltStartShots
      tac.haltStartShots = slot.fire.shotCount
    return false
  if !hasGroundTgt || !wto_sm_stop_range_allowed(distXZ, slot)
    return false
  if (now - tac.haltEnterAt) >= WTO_AI_SM_SHORT_HALT_MAX_SEC
    tac.engageNoShotHalts++
    tac.shortHaltCooldownUntil = now + WTO_AI_SM_SHORT_HALT_COOLDOWN_SEC
    return false
  wto_sm_set_state(now, WTO_STATE_SHORT_HALT, myPos, 0.0, "halt_continue", distXZ, slot)
  return true

[never_inline]
def private wto_sm_handle_dispersion(world : WtoWorldSnap const&; now : float;
                                     myPos, threatDir : float3; distXZ : float;
                                     var slot : WtoBotSlot&; var crowdSummary : WtoCrowdSummary&) : bool
  assume tac = slot.tactics
  if distXZ <= WTO_AI_FC_CLOSE_RANGE_M
    return false
  if now < tac.disperseUntil && wto_xz_dist_sq(myPos, tac.disperseGoal) > 25.0
    wto_sm_set_state(now, WTO_STATE_DISPERSE, tac.disperseGoal, slot.spec.vMaxFwd * 0.85, "disperse_hold", distXZ, slot)
    return true
  if !slot.crowd.isCrowded
    return false
  tac.disperseGoal = wto_crowd_pick_disperse_pos(world, slot.army, slot.eid, myPos, threatDir, slot.crowd)
  tac.disperseUntil = now + WTO_AI_CROWD_DISPERSE_HOLD_SEC
  crowdSummary.disperseEvents++
  wto_sm_set_state(now, WTO_STATE_DISPERSE, tac.disperseGoal, slot.spec.vMaxFwd * 0.85, "disperse_start", distXZ, slot)
  return true

[never_inline]
def private wto_sm_march_speed(slot : WtoBotSlot const&; distGoal : float) : float
  if distGoal <= 8.0
    return 0.0
  let capScale = slot.order.cautious ? 0.78 : 0.98
  return distGoal < 24.0 ? min(slot.spec.vMaxFwd * 0.55, 6.0) : (slot.spec.vMaxFwd * capScale)

[never_inline]
def private wto_sm_waited_for_moving_shot(now : float; aimReady : bool; var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  let deny = slot.fire.lastDenyReason
  let blocked = deny == WTO_DENY_SPEED || deny == WTO_DENY_AIM_ERR || deny == WTO_DENY_SETTLE
  if tac.state != WTO_STATE_RUN_AND_GUN || !aimReady || !blocked
    tac.movingShotBlockedSince = -100.0
    return false
  if tac.movingShotBlockedSince < tac.stateEnteredAt
    tac.movingShotBlockedSince = now
  return now - tac.movingShotBlockedSince >= WTO_AI_SM_MOVING_SHOT_WAIT_SEC

[never_inline]
def private wto_sm_handle_combat(world : WtoWorldSnap const&; now : float;
                                 myPos, hullFwd, threatPos, baseGoal : float3;
                                 distXZ, distGoal : float; var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  assume fc = slot.fire
  let marchSpd = wto_sm_march_speed(slot, distGoal)
  if fc.reloading
    return wto_sm_start_reload_action(world, now, myPos, hullFwd, threatPos, baseGoal, distXZ, distGoal, slot)
  let close = distXZ <= WTO_AI_FC_CLOSE_RANGE_M
  let urgentPush = slot.order.urgency == WTO_URGENCY_HIGH || distGoal > 130.0
  let canHalt = now >= tac.shortHaltCooldownUntil && !tac.repositionActive && wto_sm_stop_range_allowed(distXZ, slot)
  let aimReady = (fc.gunReady && fc.aimTargetEid == slot.perceive.targetEid &&
    (fc.lastAimErrDeg <= WTO_AI_SM_PREAIM_DEG || slot.spec.isLimitedTraverse))
  if marchSpd > 0.0 && (close || (distXZ <= WTO_AI_FC_MID_RANGE_M && urgentPush))
    if wto_sm_waited_for_moving_shot(now, aimReady, slot) && canHalt
      wto_sm_set_state(now, WTO_STATE_SHORT_HALT, myPos, 0.0, "moving_shot_halt", distXZ, slot)
    else
      let speed = min(marchSpd, wto_fire_speed_limit_mps(distXZ, slot.spec.vMaxFwd))
      wto_sm_set_state(now, WTO_STATE_RUN_AND_GUN, baseGoal, speed, close ? "close_run_gun" : "mid_slow_fire", distXZ, slot)
    return true
  if !canHalt
    return false
  if !aimReady
    wto_sm_set_state(now, WTO_STATE_PREAIM, baseGoal, marchSpd, "preaim_move", distXZ, slot)
    return true
  wto_sm_set_state(now, WTO_STATE_SHORT_HALT, myPos, 0.0, "short_halt_ready", distXZ, slot)
  return true

[never_inline]
def public wto_tactics_update(world : WtoWorldSnap const&; now, dt : float;
                              myPos, rawHullFwd : float3; isBurn : bool;
                              repairRemainingSec : float;
                              var slot : WtoBotSlot&; var crowdSummary : WtoCrowdSummary&)
  let hullFwd = wto_xz_normalize(rawHullFwd, float3(1.0, 0.0, 0.0))
  let baseGoal = slot.order.valid ? slot.order.goalPos : world.battleCenter
  let distGoal = sqrt(wto_xz_dist_sq(myPos, baseGoal))
  if !WTO_AI_LAYER_TACTICS
    wto_sm_set_state(now, WTO_STATE_MARCH, slot.order.valid ? slot.order.goalPos : myPos, slot.spec.vMaxFwd * 0.9, "layer_off", 9999.0, slot)
    return
  assume p = slot.perceive
  let hasGroundTgt = p.hasClearLos && !!p.targetEid && !p.targetIsAir
  let distXZ = hasGroundTgt ? sqrt(wto_xz_dist_sq(myPos, p.knownPos)) : 9999.0
  let threatPos = !!p.targetEid ? p.knownPos : baseGoal
  let threatDir = wto_xz_normalize(threatPos - myPos, hullFwd)

  wto_sm_sync_engagement_counters(dt, slot)
  wto_cover_update_memory(world, now, myPos, slot)
  if wto_sm_handle_disabled_and_repair(world, now, myPos, threatPos, threatDir, isBurn, repairRemainingSec, distXZ, slot)
    return
  if wto_sm_continue_cover_retreat(world, now, myPos, threatPos, distXZ, slot)
    return
  if wto_sm_handle_ridge(world, now, myPos, threatDir, distXZ, slot)
    return
  if wto_sm_handle_reposition(world, now, myPos, threatDir, baseGoal, distXZ, slot)
    return
  if wto_sm_continue_short_halt(now, myPos, hasGroundTgt, distXZ, slot)
    return
  if wto_sm_handle_dispersion(world, now, myPos, threatDir, distXZ, slot, crowdSummary)
    return
  if hasGroundTgt && wto_sm_handle_combat(world, now, myPos, hullFwd, threatPos, baseGoal, distXZ, distGoal, slot)
    return
  if slot.fire.reloading && !!p.targetEid && (now - p.lastSeenAt) <= WTO_AI_TACTICS_MEMORY_TTL_SEC
    if wto_sm_start_reload_action(world, now, myPos, hullFwd, threatPos, baseGoal, distXZ, distGoal, slot)
      return
  // Stationary overwatch/defend bots hold their firing post briefly to watch the enemy's last exit point;
  // marching/pushing bots keep advancing while the turret watches.
  if !hasGroundTgt && now < p.watchUntil && slot.order.urgency != WTO_URGENCY_HIGH && distGoal <= 35.0
    wto_sm_set_state(now, WTO_STATE_MARCH, myPos, 0.0, "watch_last_exit", distXZ, slot)
    return
  // Hold at the 40% rally staging point until the group launches (unless threatened inside 300 m).
  if slot.order.rallyHold && slot.order.routeRelayValid && distXZ > WTO_AI_FC_MID_RANGE_M
    let rallyHoldRad = max(18.0, WTO_AI_CMD_RALLY_RADIUS_M * 0.55)
    if wto_xz_dist_sq(myPos, slot.order.routeRelayPos) <= rallyHoldRad * rallyHoldRad
      wto_sm_set_state(now, WTO_STATE_MARCH, myPos, 0.0, "rally_wait", distXZ, slot)
      return
  let marchSpd = wto_sm_march_speed(slot, distGoal)
  let marchGoal = distGoal <= 8.0 ? myPos : baseGoal
  wto_sm_set_state(now, WTO_STATE_MARCH, marchGoal, marchSpd, "march_task", distXZ, slot)
