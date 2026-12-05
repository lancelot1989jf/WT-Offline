// Mechanical angles of the selected ground weapon, read from the original mount definition.
options indenting = 2
options no_global_heap = true
module wto_ai_traverse_common shared

require ecs
require app
require math
require strings
require DagorMath
require DagorDataBlock
require Unit
require Weapon
require %game.utils.utils_common
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_combat_types_common

// The engine's weapon trigger parser maps "gunnerN" to N + 0x13.
let private WTO_FIRST_GUNNER_TRIGGER = int(0x13)

def public wto_unit_model_path(className : string) : string
  return find(className, "/") >= 0 ? ("gamedata/units/" + className + ".blk") : ("gamedata/units/tankModels/" + className + ".blk")

def private wto_valid_angle_range(angles : float2) : bool
  return wto_is_finite(angles.x) && wto_is_finite(angles.y) && angles.x <= angles.y

[never_inline]
def private wto_read_gunner_mount(className : string; triggerNo, weaponIndex : int;
                                  readMount : block<(mount : DataBlock) : void>)
  if empty(className) || triggerNo < WTO_FIRST_GUNNER_TRIGGER || weaponIndex < 0
    return
  let trigger = "gunner{triggerNo - WTO_FIRST_GUNNER_TRIGGER}"
  datablock_load_cached(wto_unit_model_path(className), DataBlockReadFlag.ROBUST) <| $(unitBlk)
    let common = unitBlk |> datablock_get_block_by_name("commonWeapons")
    if common == null
      return
    var index = 0
    datablock_for_each_block(*common, "Weapon") <| $(mount)
      if (mount |> datablock_getStr("trigger", "")) != trigger
        return
      if index == weaponIndex && (mount |> datablock_getStr("triggerGroup", "primary")) == "primary"
        invoke(readMount, mount)
      index++

[never_inline]
def private wto_load_gun_traverse(className : string; triggerNo, weaponIndex : int; var traverse : WtoGunTraverse&)
  traverse = WtoGunTraverse()
  wto_read_gunner_mount(className, triggerNo, weaponIndex) <| $(mount)
    let limits = mount |> datablock_get_block_by_name("limits")
    if limits == null
      return
    let yaw = *limits |> datablock_getPoint2("yaw", float2(1.0, 0.0))
    if !wto_valid_angle_range(yaw) || abs(yaw.x) > 360.0 || abs(yaw.y) > 360.0
      return
    traverse.known = true
    traverse.yaw = yaw
    let pitch = *limits |> datablock_getPoint2("pitch", float2(1.0, 0.0))
    if wto_valid_angle_range(pitch)
      traverse.pitch = pitch
    let sectors = mount |> datablock_get_block_by_name("limitsTable")
    traverse.hasPitchTable = sectors != null && sectors.paramCount > 0u

def private wto_full_gun_traverse(yaw : float2) : bool
  return yaw.y - yaw.x >= 360.0

def private wto_yaw_in_mount_coordinates(yaw : float; arc : float2) : float
  let center = (arc.x + arc.y) * 0.5
  return center + wto_wrap_deg(yaw - center)

[never_inline]
def private wto_gun_pitch_at_yaw(className : string; triggerNo, weaponIndex : int; yaw : float;
                                var traverse : WtoGunTraverse&) : float2
  if !traverse.hasPitchTable
    return traverse.pitch
  if yaw >= traverse.pitchSector.x && yaw < traverse.pitchSector.y
    return float2(traverse.pitchSector.z, traverse.pitchSector.w)
  var sector = float4(traverse.yaw.x, traverse.yaw.y, traverse.pitch.x, traverse.pitch.y)
  wto_read_gunner_mount(className, triggerNo, weaponIndex) <| $(mount)
    let sectors = mount |> datablock_get_block_by_name("limitsTable")
    if sectors == null
      return
    // A DataBlock can repeat a parameter name. Read each sector by its original index.
    for index in 0u..sectors.paramCount
      if (*sectors |> datablock_getParamType(index)) != int(DataBlockParamType.TYPE_POINT4)
        continue
      let entry = *sectors |> datablock_getPoint4(int(index))
      if !wto_valid_angle_range(float2(entry.x, entry.y)) || !wto_valid_angle_range(float2(entry.z, entry.w))
        continue
      if yaw < entry.x
        sector.y = min(sector.y, entry.x)
      elif yaw > entry.y
        sector.x = max(sector.x, entry.y)
      else
        sector = entry
        break
  traverse.pitchSector = sector
  return float2(sector.z, sector.w)

[never_inline]
def public wto_world_to_hull_deg(worldDir, hullFwd, hullUp, hullLeft : float3;
                                  var outYawDeg, outPitchDeg : float&)
  let len = length(worldDir)
  if !wto_is_finite3(worldDir) || len < 1.0e-5
    outYawDeg = 0.0
    outPitchDeg = 0.0
    return
  let d = worldDir / len
  let f = dot(d, hullFwd)
  let u = dot(d, hullUp)
  let l = dot(d, hullLeft)
  let horiz = sqrt(f * f + l * l)
  outYawDeg = horiz > 1.0e-5 ? (-atan2(l, f) * WTO_RAD_TO_DEG) : 0.0
  outPitchDeg = atan2(u, max(1.0e-5, horiz)) * WTO_RAD_TO_DEG

[never_inline]
def private wto_hull_deg_to_world(yawDeg, pitchDeg : float; hullFwd, hullUp, hullLeft : float3) : float3
  let yr = yawDeg * WTO_DEG_TO_RAD
  let pr = pitchDeg * WTO_DEG_TO_RAD
  let cp = cos(pr)
  let dir = hullFwd * (cp * cos(yr)) - hullLeft * (cp * sin(yr)) + hullUp * sin(pr)
  let l = length(dir)
  return l > 1.0e-5 ? (dir / l) : hullFwd

def private wto_step_mounted_yaw(current, desired, step : float; arc : float2) : float
  if wto_full_gun_traverse(arc)
    return wto_wrap_deg(current + clamp(wto_wrap_deg(desired - current), -step, step))
  let clampedCurrent = clamp(wto_yaw_in_mount_coordinates(current, arc), arc.x, arc.y)
  let clampedTarget = clamp(wto_yaw_in_mount_coordinates(desired, arc), arc.x, arc.y)
  return clamp(clampedCurrent + clamp(clampedTarget - clampedCurrent, -step, step), arc.x, arc.y)

def private wto_track_blocked_pitch(wishPitchDeg, dtStep : float; var slot : WtoBotSlot&)
  assume fc = slot.fire
  let pitchSpd = abs(fc.curPitchDeg - fc.prevPitchDeg) / dtStep
  fc.prevPitchDeg = fc.curPitchDeg
  if slot.perceive.hasClearLos && wishPitchDeg < fc.curPitchDeg - 2.3 && pitchSpd < 0.8
    fc.pitchClampSec = min(2.0, fc.pitchClampSec + dtStep)
    fc.pitchBlocked = fc.pitchClampSec >= 0.75
  else
    fc.pitchClampSec = max(0.0, fc.pitchClampSec - dtStep * 2.5)
    if fc.pitchClampSec <= 0.05
      fc.pitchBlocked = false

[never_inline]
def public wto_drive_mounted_gun(var unit : Unit?; className : string; dt : float;
                                  wishYawDeg, wishPitchDeg : float; var slot : WtoBotSlot&)
  assume fc = slot.fire
  let dtStep = clamp(dt, 0.005, 0.12)
  if fc.traverseTurretNo != fc.turretNo
    fc.traverseTurretNo = fc.turretNo
    fc.traverse = WtoGunTraverse()
    fc.servoInit = false
    fc.pitchBlocked = false
    fc.pitchClampSec = 0.0
  for tIdx, turret in iter_range(unit.weap.turret), unit.weap.turret
    if tIdx != fc.turretNo
      continue
    let triggerNo = int(turret.triggerNo)
    let weaponIndex = int(turret.weaponIndex)
    if !fc.servoInit
      wto_load_gun_traverse(className, triggerNo, weaponIndex, fc.traverse)
      fc.prevPitchDeg = turret.currentState.pitch
      fc.servoInit = true
    fc.curYawDeg = turret.currentState.yaw
    fc.curPitchDeg = turret.currentState.pitch
    if !fc.traverse.known
      return
    wto_track_blocked_pitch(wishPitchDeg, dtStep, slot)
    let yaw = fc.traverse.yaw
    let maxYawStep = max(24.0, slot.spec.turretYawSpd * 1.1) * dtStep
    let cmdYaw = wto_step_mounted_yaw(fc.curYawDeg, wishYawDeg, maxYawStep, yaw)
    let maxPitchStep = max(10.0, slot.spec.turretPitchSpd * 1.1) * dtStep
    let pitch = wto_gun_pitch_at_yaw(className, triggerNo, weaponIndex, cmdYaw, fc.traverse)
    turret.yawLim = cmdYaw
    if pitch.x <= pitch.y
      let pitchDelta = clamp(wishPitchDeg - fc.curPitchDeg, -maxPitchStep, maxPitchStep)
      turret.pitchLim = clamp(fc.curPitchDeg + pitchDelta, pitch.x, pitch.y)
    break
  if fc.traverse.known
    var uPos = unit.pos
    updateWeaponAnims(*unit.weap, dtStep, 1.0, uPos)

def public wto_set_hull_aim(unit : Unit const?; active : bool; wishYaw : float; liveBarrelDir : float3;
                            var slot : WtoBotSlot&)
  assume fc = slot.fire
  var target = INVALID_ENTITY_ID
  if active
    var arc = fc.traverse.yaw
    if !fc.traverse.known
      var fixedYaw, pitch : float
      wto_world_to_hull_deg(liveBarrelDir, unit.unitTm[0], unit.unitTm[1], unit.unitTm[2], fixedYaw, pitch)
      arc = float2(fixedYaw, fixedYaw)
    let aimYaw = wto_yaw_in_mount_coordinates(wishYaw, arc)
    let tolerance = arc.x == arc.y ? WTO_AI_FC_BASE_ALIGN_DEG : 0.0
    if !wto_full_gun_traverse(arc) && (aimYaw < arc.x - tolerance || aimYaw > arc.y + tolerance)
      target = slot.perceive.targetEid
      let yawToTurn = wto_wrap_deg(wishYaw - (arc.x + arc.y) * 0.5)
      fc.hullAimDir = wto_hull_deg_to_world(yawToTurn, 0.0, unit.unitTm[0], unit.unitTm[1], unit.unitTm[2])
  if target != fc.hullAimTarget
    slot.nextNavAt = 0.0
  fc.hullAimTarget = target
