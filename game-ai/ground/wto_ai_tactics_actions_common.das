// Tactics action handlers: damage retreat & repair (plan 6.1), cover retreat & 3-way reload
// actions, and stalemate detection / reposition unlock.
options indenting = 2
options no_global_heap = true
module wto_ai_tactics_actions_common shared

require ecs
require math
require %game.unit.repair_system_events
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_combat_types_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common
require %appGame.wtoai.wto_ai_cover_common

[never_inline]
def public wto_sm_set_state(now : float; newState : int; goalPos : float3; speedMps : float;
                            reason : string; distXZ : float; var slot : WtoBotSlot&)
  assume tac = slot.tactics
  if tac.state != newState
    if WTO_AI_DIAG_TELEMETRY
      print("WTO_AI|STATE|t={now}|eid={uint(slot.eid)}|from={tac.state}|to={newState}|reason={reason}|dist={distXZ}|v={slot.drive.lastVFwd}\n")
    tac.state = newState
    tac.stateEnteredAt = now
    if newState == WTO_STATE_SHORT_HALT
      tac.haltEnterAt = now
      tac.haltStartShots = slot.fire.shotCount
      slot.nextNavAt = now
  tac.moveGoal = goalPos
  tac.desiredSpeedMps = speedMps

[never_inline]
def public wto_friendly_retreat_dir(world : WtoWorldSnap const&; army : int;
                                    myPos, threatDir : float3) : float3
  if world.teamSpawnValid[army]
    let toSpawn = wto_xz_normalize(world.teamSpawnCenter[army] - myPos, -threatDir)
    let blended = toSpawn * 0.65 - threatDir * 0.35
    return wto_xz_normalize(blended, toSpawn)
  return wto_xz_normalize(-threatDir, float3(1.0, 0.0, 0.0))

[never_inline]
def public wto_sm_handle_disabled_and_repair(world : WtoWorldSnap const&; now : float;
                                             myPos, threatPos, threatDir : float3;
                                             isBurn : bool; repairRemainingSec, distXZ : float;
                                             var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  assume p = slot.perceive
  tac.spaaYieldAir = false
  if slot.spec.role == WTO_ROLE_SPAA
    if p.hasClearLos && p.targetIsAir && !!p.targetEid
      tac.spaaYieldAir = true
      wto_sm_set_state(now, WTO_STATE_MARCH, myPos, 0.0, "spaa_air_engage", distXZ, slot)
      return true
    if p.hasClearLos && !p.targetIsAir && !!p.targetEid && distXZ < 220.0
      let backDir = wto_friendly_retreat_dir(world, slot.army, myPos, threatDir)
      let goal = wto_clamp_battle_xz(myPos + backDir * 70.0, world.battleCenter, world.battleRadius, 40.0)
      wto_sm_set_state(now, WTO_STATE_DISABLED, goal, slot.spec.vMaxFwd, "spaa_evade_tank", distXZ, slot)
      return true

  // Engine/tracks broken (cannot move): halt in place and request native repair; gun keeps self-defending.
  if tac.immobilized
    tac.repairCoverValid = false
    if !isBurn && repairRemainingSec <= 0.0
      sendEvent(slot.eid, EventRepairSystemRequestRepair(repair = true))
    wto_sm_set_state(now, WTO_STATE_DISABLED, myPos, 0.0, "immobilized_repair", distXZ, slot)
    return true

  // Main gun damaged or burning while mobile: immediately retreat to an enemy-free cover and repair there.
  if slot.fire.gunDamaged || isBurn
    let inSafeSpot = (tac.repairCoverValid && wto_xz_dist_sq(myPos, tac.repairCoverGoal) <= 25.0) || (wto_cover_is_hull_concealed(world, slot.eid, p.targetEid, myPos, threatPos) && distXZ > 90.0)
    if inSafeSpot
      if !isBurn && repairRemainingSec <= 0.0
        sendEvent(slot.eid, EventRepairSystemRequestRepair(repair = true))
      wto_sm_set_state(now, WTO_STATE_DISABLED, myPos, 0.0, "cover_repair_hold", distXZ, slot)
      return true
    if !tac.repairCoverValid
      var cov = myPos
      if wto_cover_pick_candidate(world, now, myPos, threatPos, true, slot, cov)
        tac.repairCoverGoal = cov
      else
        let backDir = wto_friendly_retreat_dir(world, slot.army, myPos, threatDir)
        tac.repairCoverGoal = wto_clamp_battle_xz(myPos + backDir * 75.0, world.battleCenter, world.battleRadius, 40.0)
      tac.repairCoverValid = true
    wto_sm_set_state(now, WTO_STATE_DISABLED, tac.repairCoverGoal, slot.spec.vMaxFwd, slot.fire.gunDamaged ? "gun_damaged_retreat" : "burn_retreat", distXZ, slot)
    return true

  tac.repairCoverValid = false
  if repairRemainingSec > 0.0
    wto_sm_set_state(now, WTO_STATE_DISABLED, myPos, 0.0, "finishing_repair", distXZ, slot)
    return true
  return false

[never_inline]
def public wto_sm_continue_cover_retreat(world : WtoWorldSnap const&; now : float;
                                         myPos, threatPos : float3; distXZ : float;
                                         var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  if tac.state == WTO_STATE_RETREAT_COVER
    let arrived = wto_xz_dist_sq(myPos, tac.retreatTarget) <= 12.25
    let concealed = wto_cover_is_hull_concealed(world, slot.eid, slot.perceive.targetEid, myPos, threatPos)
    if arrived || concealed
      wto_sm_set_state(now, WTO_STATE_COVER_RELOAD, myPos, 0.0, "cover_reached", distXZ, slot)
      return true
    if now >= tac.retreatUntil
      return false
    let spd = tac.retreatReverse ? max(2.2, slot.spec.vMaxRev) : (slot.spec.vMaxFwd * 0.92)
    wto_sm_set_state(now, WTO_STATE_RETREAT_COVER, tac.retreatTarget, spd, "cover_retreating", distXZ, slot)
    return true
  if tac.state == WTO_STATE_COVER_RELOAD
    if slot.fire.reloading
      wto_sm_set_state(now, WTO_STATE_COVER_RELOAD, myPos, 0.0, "cover_reloading", distXZ, slot)
      return true
    return false
  return false

[never_inline]
def public wto_sm_start_reload_action(world : WtoWorldSnap const&; now : float;
                                      myPos, hullFwd, threatPos, baseGoal : float3;
                                      distXZ, distGoal : float; var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  // Option 1: pull back into remembered or nearby cover (6..24m).
  var cov = myPos
  if wto_cover_pick_candidate(world, now, myPos, threatPos, false, slot, cov)
    let toCov = wto_xz_normalize(cov - myPos, -hullFwd)
    let behindHull = dot(toCov, hullFwd) < -0.15
    tac.retreatTarget = cov
    tac.retreatUntil = now + WTO_AI_SM_COVER_RETREAT_SEC
    tac.retreatReverse = behindHull && slot.nav.rearClearM > 3.2 && slot.spec.vMaxRev >= 2.0
    let spd = tac.retreatReverse ? max(2.2, slot.spec.vMaxRev) : (slot.spec.vMaxFwd * 0.92)
    wto_sm_set_state(now, WTO_STATE_RETREAT_COVER, cov, spd, "reload_pullback", distXZ, slot)
    return true
  // Option 2: no near cover and offensive/advancing -> zigzag push toward objective.
  if wto_order_is_offensive(slot.order.role) || distGoal > 35.0
    let toGoal = wto_xz_normalize(baseGoal - myPos, hullFwd)
    let zigSign = (uint(slot.eid) & 1u) == 0u ? 1.0 : -1.0
    let ang = zigSign * WTO_AI_SM_RELOAD_ADV_DEG * WTO_DEG_TO_RAD
    let zigDir = float3(toGoal.x * cos(ang) - toGoal.z * sin(ang), 0.0, toGoal.x * sin(ang) + toGoal.z * cos(ang))
    let zigGoal = wto_clamp_battle_xz(myPos + zigDir * min(distGoal, 48.0), world.battleCenter, world.battleRadius, 35.0)
    wto_sm_set_state(now, WTO_STATE_RELOAD_ADVANCE, zigGoal, slot.spec.vMaxFwd * 0.92, "reload_advance", distXZ, slot)
    return true
  // Option 3: defensive hold with side/rear exposed > 30 deg -> angle hull front +/-15 deg toward threat.
  let toThreat = wto_xz_normalize(threatPos - myPos, hullFwd)
  let exposureDeg = acos(clamp(dot(hullFwd, toThreat), -1.0, 1.0)) * WTO_RAD_TO_DEG
  let hasPivotRoom = slot.nav.frontClearM >= slot.spec.halfLen + 1.5 && slot.nav.rearClearM >= slot.spec.halfLen + 1.2
  if exposureDeg > WTO_AI_SM_HULL_ANGLE_TRIG_DEG && hasPivotRoom
    let angSign = (uint(slot.eid) & 1u) == 0u ? 1.0 : -1.0
    let ang = angSign * WTO_AI_SM_HULL_ANGLE_TGT_DEG * WTO_DEG_TO_RAD
    tac.hullAngleDir = float3(toThreat.x * cos(ang) - toThreat.z * sin(ang), 0.0, toThreat.x * sin(ang) + toThreat.z * cos(ang))
    wto_sm_set_state(now, WTO_STATE_HULL_ANGLE, myPos, 0.0, "reload_angle_hull", distXZ, slot)
    return true
  return false

[never_inline]
def public wto_sm_handle_reposition(world : WtoWorldSnap const&; now : float;
                                    myPos, threatDir, baseGoal : float3;
                                    distXZ : float; var slot : WtoBotSlot&) : bool
  assume tac = slot.tactics
  if tac.repositionActive
    let movedSq = wto_xz_dist_sq(myPos, tac.repositionOrigin)
    let remSq = wto_xz_dist_sq(myPos, tac.repositionGoal)
    if movedSq >= wto_sq(WTO_AI_SM_REPOS_MIN_MOVE_M) || remSq <= 64.0
      tac.repositionActive = false
      tac.engageTotalHaltSec = 0.0
      return false
    if distXZ <= WTO_AI_FC_CLOSE_RANGE_M
      return false
    wto_sm_set_state(now, WTO_STATE_REPOSITION, tac.repositionGoal, slot.spec.vMaxFwd * 0.92, "reposition_move", distXZ, slot)
    return true

  let shotTimeoutOk = (now - slot.fire.lastShotAt) >= 1.2
  let staleShots = tac.engageShotsNoEffect >= WTO_AI_SM_STALE_MISS_SHOTS && shotTimeoutOk
  let staleHalts = tac.engageNoShotHalts >= WTO_AI_SM_STALE_NOSHOT_HALTS
  let staleTime = tac.engageTotalHaltSec >= WTO_AI_SM_MAX_TOTAL_HALT_SEC
  if !staleShots && !staleHalts && !staleTime
    return false
  let lat = float3(-threatDir.z, 0.0, threatDir.x)
  let side = (uint(slot.eid) & 1u) == 0u ? 1.0 : -1.0
  var goal = baseGoal
  for attempt in range(2)
    let s = attempt == 0 ? side : -side
    var cand = wto_clamp_battle_xz(myPos + lat * (s * WTO_AI_SM_REPOS_STEP_M) + threatDir * 14.0, world.battleCenter, world.battleRadius, 35.0)
    if wto_terrain_point_valid(slot.army, cand)
      goal = cand
      break
  tac.repositionOrigin = myPos
  tac.repositionGoal = goal
  tac.repositionActive = true
  tac.engageShotsNoEffect = 0
  tac.engageNoShotHalts = 0
  tac.engageTotalHaltSec = 0.0
  wto_sm_set_state(now, WTO_STATE_REPOSITION, goal, slot.spec.vMaxFwd * 0.92, staleShots ? "stale_no_effect" : (staleHalts ? "stale_no_shot" : "stale_halt_time"), distXZ, slot)
  return true
