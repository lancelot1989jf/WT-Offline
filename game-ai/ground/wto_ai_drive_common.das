// Chassis drive actuator: translates `WtoDriveCmd` into closed-loop `VehiclePhysActor` axes
// (throttle, steering, brakes, auto-transmission) with space-aware 3-point turns, smooth
// long-distance reverse control, and dead-echo watchdog return to stock movement.
options indenting = 2
options no_global_heap = true
module wto_ai_drive_common shared

require ecs
require math
require DagorMath
require DagorDataBlock
require DagorSystem
require Mission
require Unit
require IGroundModel
require vehicle
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_types_common

[never_inline]
def public wto_drive_announce_script_ready()
  let own = (WTO_AI_ENABLED && WTO_AI_LAYER_NAVIGATION && WTO_AI_NAV_DRIVE_MODE == "vehicle_phys") ? "1" : "0"
  using() <| $(var blk : DataBlock)
    add(blk, "ownMovement", own)
    call_mission_action("wtoGroundAiScriptReady", blk)

[never_inline]
def public wto_drive_request_control(eid : EntityId; holdMs : int)
  using() <| $(var blk : DataBlock)
    add(blk, "eid", "{uint(eid)}")
    add(blk, "holdMs", "{holdMs}")
    call_mission_action("wtoGroundAiDriveControl", blk)

[never_inline]
def public wto_drive_release_all()
  using() <| $(var blk : DataBlock)
    add(blk, "eid", "0")
    add(blk, "holdMs", "0")
    call_mission_action("wtoGroundAiDriveControl", blk)

[never_inline]
def private wto_set_phys_axes(var actor : VehiclePhysActor&; thr, str, brk, handBrk : float)
  actor.phys.producedCT |> ground_control_state_setAutomaticTransmission(true)
  actor.phys.producedCT |> ground_control_state_setCruiseControl(int8(0))
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_THROTTLE, clamp(thr, -1.0, 1.0))
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_STEERING, clamp(str, -1.0, 1.0))
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_BRAKE_LEFT, clamp(brk, 0.0, 1.0))
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_BRAKE_RIGHT, clamp(brk, 0.0, 1.0))
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_CLUTCH, 0.0)
  actor.phys.producedCT |> ground_control_state_setAxisValue(EGroundControlAxis.GCA_HAND_BRAKE, clamp(handBrk, 0.0, 1.0))

[never_inline]
def private wto_check_echo_watchdog(unitMissionName : string; var actor : VehiclePhysActor&;
                                    dt : float; var slot : WtoBotSlot&) : bool
  assume st = slot.drive
  let appThr = ground_control_state_getAxisValue(actor.phys.appliedCT, EGroundControlAxis.GCA_THROTTLE)
  let appStr = ground_control_state_getAxisValue(actor.phys.appliedCT, EGroundControlAxis.GCA_STEERING)
  let wantsThrottle = abs(st.prevThr) >= 0.35
  let wantsSteering = abs(st.prevStr) >= 0.45
  let throttleEchoed = !wantsThrottle || abs(appThr) >= 0.05
  let steeringEchoed = !wantsSteering || abs(appStr) >= 0.05
  if !throttleEchoed || !steeringEchoed
    st.deadEchoSec += clamp(dt, 0.0, 0.15)
    if st.deadEchoSec >= WTO_AI_NAV_DEAD_ECHO_SEC
      if !st.failLogged
        print("WTO_AI|PHYS_STALL|actor={unitMissionName}|eid={uint(slot.eid)}\n")
      return false
  else
    st.deadEchoSec = 0.0
  return true

def public wto_pivot_drive_mode(spec : WtoVehicleSpec const&; frontClearM, rearClearM : float; preferNeutral : bool) : int
  let openFront = frontClearM >= spec.halfLen + 3.5
  let neutralTurn = spec.canPivot && frontClearM >= spec.halfLen + 1.2 && rearClearM >= spec.halfLen + 1.0
  if neutralTurn && (preferNeutral || !openFront)
    return WTO_DRIVE_PIVOT
  if openFront
    return WTO_DRIVE_CRUISE
  return rearClearM >= spec.halfLen + WTO_AI_TERRAIN_MARGIN_M ? WTO_DRIVE_REVERSE : WTO_DRIVE_HALT

[never_inline]
def private wto_compute_pivot_axes(cmd : WtoDriveCmd const&; spec : WtoVehicleSpec const&;
                                   fwd, left : float3; vFwd, omega : float;
                                   var outThr, outStr, outBrk : float&)
  let wish = wto_xz_normalize(cmd.desiredDir, fwd)
  let errRad = atan2(dot(wish, left), dot(wish, fwd))
  let turnSign = errRad >= 0.0 ? 1.0 : -1.0
  if abs(vFwd) > 3.6
    outThr = vFwd > 0.0 ? -0.9 : 0.9
    outBrk = 1.0
    outStr = turnSign * WTO_AI_NAV_STEER_SIGN
    return
  let mode = wto_pivot_drive_mode(spec, cmd.frontClearM, cmd.rearClearM, cmd.speedMps <= 0.0)
  if mode == WTO_DRIVE_PIVOT
    let response = errRad / (WTO_AI_NAV_PIVOT_ANGLE_DEG * WTO_DEG_TO_RAD)
    outStr = clamp(response - omega * 0.35, -1.0, 1.0) * WTO_AI_NAV_STEER_SIGN
    return
  if mode == WTO_DRIVE_CRUISE
    // Two-beat turn micro: launch straight to 2nd gear before applying full steering.
    outThr = 1.0
    outStr = abs(vFwd) < WTO_AI_SM_TURN_LAUNCH_MPS ? 0.0 : (turnSign * WTO_AI_NAV_STEER_SIGN)
    return
  if mode == WTO_DRIVE_HALT
    outBrk = 1.0
    return
  // Tight front obstacle: execute clean 3-point reverse turn instead of ramming the wall.
  outThr = vFwd > -WTO_AI_SM_TURN_LAUNCH_MPS ? -1.0 : -0.6
  outStr = (abs(vFwd) < 1.2 ? 0.0 : -turnSign) * WTO_AI_NAV_STEER_SIGN

[never_inline]
def private wto_compute_reverse_axes(cmd : WtoDriveCmd const&; spec : WtoVehicleSpec const&;
                                     fwd, left : float3; vFwd, omega : float;
                                     var outThr, outStr, outBrk, outHand : float&)
  if cmd.rearClearM < 2.1
    outThr = 0.0
    outBrk = 1.0
    outHand = 1.0
    return
  if vFwd > 0.30
    outThr = -1.0
    outBrk = 1.0
    return
  let rear = -fwd
  let wishRear = wto_xz_normalize(cmd.desiredDir, rear)
  // Coordinate-free signed rear angle: >0 means desired rear travel lies toward hull LEFT (+Z).
  let rearErr = atan2(dot(wishRear, left), dot(wishRear, rear))
  outStr = clamp(rearErr * 1.45 + omega * 0.28, -1.0, 1.0) * WTO_AI_NAV_STEER_SIGN
  let maxSafeRev = min(spec.vMaxRev, sqrt(max(1.0, (cmd.rearClearM - 1.8) * 2.2)))
  let vTarget = -clamp(cmd.speedMps, 1.2, max(1.4, maxSafeRev))
  let vErr = vTarget - vFwd
  outThr = vErr < -0.15 ? clamp(-0.52 + vErr * 0.32, -1.0, -0.35) : -0.28

[never_inline]
def private wto_compute_cruise_axes(cmd : WtoDriveCmd const&; spec : WtoVehicleSpec const&;
                                    fwd, left : float3; speedMps, omega : float; firingOnMove : bool;
                                    var outThr, outStr, outBrk : float&)
  let wish = wto_xz_normalize(cmd.desiredDir, fwd)
  let yawErr = atan2(dot(wish, left), dot(wish, fwd))
  outStr = clamp(yawErr * 1.38 - omega * 0.28, -1.0, 1.0) * WTO_AI_NAV_STEER_SIGN
  let absErr = abs(yawErr)
  var vLimit = min(cmd.speedMps, spec.vMaxFwd)
  if absErr > 0.22
    let radiusEst = max(4.0, 14.0 / max(0.25, absErr))
    vLimit = min(vLimit, sqrt(WTO_AI_NAV_CORNER_BRAKE_ACCEL * radiusEst))
  if cmd.frontClearM < 12.0
    vLimit = min(vLimit, max(2.2, (cmd.frontClearM - 2.0) * 0.75))
  let vErr = vLimit - speedMps
  if firingOnMove
    let response = vErr / WTO_AI_NAV_MOVING_FIRE_SPEED_RAMP_MPS
    outThr = clamp(response, 0.0, 1.0)
    outBrk = clamp(-response, 0.0, 1.0)
    return
  if vErr < -1.5
    outThr = 0.0
    outBrk = clamp((-vErr - 1.2) * 0.35, 0.2, 1.0)
  elif vErr >= 0.6
    outThr = 1.0
  else
    outThr = clamp(0.45 + vErr * 0.45, 0.15, 1.0)

[never_inline]
def private wto_drive_is_immobilized(actor : VehiclePhysActor const&) : bool
  assume dmg = actor.phys.currentState.damageState
  return (!dmg.allowMoveControl || dmg.engineReadyness <= 0.0 ||
          dmg.driverReadyness <= 0.0 || (dmg.trackLBroken && dmg.trackRBroken))

[never_inline]
def private wto_drive_halt_on_failure(var actor : VehiclePhysActor&;
                                      var slot : WtoBotSlot&; reason : string)
  assume st = slot.drive
  if !st.failLogged
    st.failLogged = true
    print("WTO_AI|DRIVE_FAIL|eid={uint(slot.eid)}|reason={reason}\n")
  st.prevThr = 0.0
  st.prevStr = 0.0
  st.deadEchoSec = 0.0
  wto_set_phys_axes(actor, 0.0, 0.0, 1.0, 1.0)

[never_inline]
def private wto_ensure_phys_owner(gm : IGroundModel const?; var actor : VehiclePhysActor&;
                                  var slot : WtoBotSlot&) : bool
  assume st = slot.drive
  if gm == null || gm.moveSys == null
    return false
  if !st.routeBOwned || !gm.moveSys.inactive
    wto_drive_request_control(slot.eid, 1000)
    if !gm.moveSys.inactive
      return false
    if !st.routeBOwned
      slot.spec.isTracked = actor.phys.trackWidth > 0.01
      slot.spec.canPivot = slot.spec.canPivot && slot.spec.isTracked && actor.phys.haveSeparateBrakes
      st.routeBOwned = true
  return st.routeBOwned

[never_inline]
def private wto_apply_drive_cmd(var actor : VehiclePhysActor&; fwd, left, velocity : float3;
                                 var slot : WtoBotSlot&)
  assume st = slot.drive
  assume cmd = slot.driveCmd
  let vFwd = st.lastVFwd
  var thr = 0.0
  var str = 0.0
  var brk = 0.0
  var hand = 0.0
  if cmd.mode == WTO_DRIVE_PIVOT
    wto_compute_pivot_axes(cmd, slot.spec, fwd, left, vFwd, st.omegaYawRad, thr, str, brk)
  elif cmd.mode == WTO_DRIVE_HALT || cmd.speedMps <= 0.05
    thr = abs(vFwd) > 0.35 ? (vFwd > 0.0 ? -1.0 : 1.0) : 0.0
    brk = 1.0
    hand = abs(vFwd) > 0.35 ? 0.0 : 1.0
  elif cmd.mode == WTO_DRIVE_REVERSE
    wto_compute_reverse_axes(cmd, slot.spec, fwd, left, vFwd, st.omegaYawRad, thr, str, brk, hand)
  else
    let firingOnMove = slot.tactics.state == WTO_STATE_RUN_AND_GUN
    let speed = firingOnMove ? length(velocity) : vFwd
    wto_compute_cruise_axes(cmd, slot.spec, fwd, left, speed, st.omegaYawRad, firingOnMove, thr, str, brk)
  st.prevThr = thr
  st.prevStr = str
  wto_set_phys_axes(actor, thr, str, brk, hand)

[never_inline]
def public wto_drive_step_phys(var unit : Unit?; unitMissionName : string;
                               gm : IGroundModel const?; var actor : VehiclePhysActor&;
                               dt, now : float; var slot : WtoBotSlot&)
  if unit == null || actor.physEdit == null
    return
  if !wto_ensure_phys_owner(gm, actor, slot)
    return
  if !slot.driveCmd.valid || (!slot.order.valid && !WTO_AI_LAYER_TACTICS)
    wto_drive_halt_on_failure(actor, slot, "invalid_drive_cmd")
    return
  if now > slot.nextNavAt + WTO_AI_NAV_TICK_SEC * 2.0
    wto_drive_halt_on_failure(actor, slot, "stale_nav_tick")
    return
  let immobile = wto_drive_is_immobilized(actor)
  slot.tactics.immobilized = immobile
  if immobile
    slot.drive.prevThr = 0.0
    slot.drive.prevStr = 0.0
    slot.drive.deadEchoSec = 0.0
    wto_set_phys_axes(actor, 0.0, 0.0, 1.0, 1.0)
    return
  if !wto_check_echo_watchdog(unitMissionName, actor, dt, slot)
    wto_drive_halt_on_failure(actor, slot, "dead_echo")
    return
  slot.drive.failLogged = false
  vehicle_actor_set_allow_move_control(actor, true)
  assume st = slot.drive
  let fwd = wto_xz_normalize(unit.unitTm[0], float3(1.0, 0.0, 0.0))
  let left = float3(-fwd.z, 0.0, fwd.x)
  let curYaw = atan2(fwd.z, fwd.x)
  st.lastVFwd = dot(vehicle_phys_getCurrentStateVelocity(actor.phys), fwd)
  let age = now - st.prevYawAt
  st.omegaYawRad = (age > 1.0e-4 && age <= 0.25) ? lerp(clamp(wto_wrap_rad(curYaw - st.prevYaw) / age, -3.0, 3.0), st.omegaYawRad, 0.6) : 0.0
  st.prevYaw = curYaw
  st.prevYawAt = now
  wto_apply_drive_cmd(actor, fwd, left, unit.vel, slot)
