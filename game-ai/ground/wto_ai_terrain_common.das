// 3D terrain, foliage-filtered obstacle raycasting, cliff drop-off lookahead, exposed high-ground
// ridge detection, and smoke/foliage-filtered line-of-sight checks.
options indenting = 2
options no_global_heap = true
module wto_ai_terrain_common shared

require ecs
require math
require strings
require DagorMath
require Mission
require Dacoll
require RendInst
require PhysMat
require SmokeOccluder
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_types_common

let private TERRAIN_STATIC_MASK = ETF_STRUCTURES | ETF_FRT
let private TERRAIN_GROUND_MASK = ETF_LMESH | ETF_HEIGHTMAP | ETF_STRUCTURES | ETF_FRT
let private TERRAIN_LOS_MASK = ETF_LMESH | ETF_HEIGHTMAP | ETF_STRUCTURES | ETF_FRT

[never_inline]
def private wto_ri_is_soft_foliage(name : string) : bool
  if empty(name)
    return false
  if (find(name, "house") >= 0 || find(name, "building") >= 0 || find(name, "bridge") >= 0 ||
      find(name, "wall") >= 0 || find(name, "bunker") >= 0 || find(name, "rock") >= 0 ||
      find(name, "cliff") >= 0 || find(name, "stone") >= 0 || find(name, "concrete") >= 0 ||
      find(name, "brick") >= 0 || find(name, "container") >= 0 || find(name, "wagon") >= 0 ||
      find(name, "train") >= 0 || find(name, "pillar") >= 0 || find(name, "barricade") >= 0)
    return false
  return (starts_with(name, "tree_") || find(name, "_tree_") >= 0 || starts_with(name, "bush_") ||
    find(name, "_bush_") >= 0 || starts_with(name, "shrub_") || find(name, "_shrub_") >= 0 ||
    starts_with(name, "hedge_") || find(name, "_hedge_") >= 0 || starts_with(name, "genus_") ||
    find(name, "_pine_") >= 0 || find(name, "_oak_") >= 0 || find(name, "_birch_") >= 0 ||
    find(name, "_spruce_") >= 0 || find(name, "_palm_") >= 0 || find(name, "_reed_") >= 0 ||
    find(name, "lamp") >= 0 || find(name, "fence_wood") >= 0 || find(name, "wooden_fence") >= 0 ||
    find(name, "sign_") >= 0 || find(name, "bench") >= 0 || find(name, "hay") >= 0)

[never_inline]
def public wto_terrain_ri_is_hard(desc : RendInstDesc const&; acceptInvalid : bool = false) : bool
  if desc.isValid && desc.isRiExtra && desc.riExtraHandle != RIEX_HANDLE_NULL
    let handle = desc.riExtraHandle
    let poolId = uint(handle_to_ri_type(handle))
    if rendinst_isRIExtraGenPosInst(poolId)
      return false
    let initHp = riex_getInitialHP(handle)
    let isWall = riex_isWalls(poolId)
    let immortal = riex_isImmortal(poolId)
    if !isWall && wto_ri_is_soft_foliage(riex_getRIGenExtraName(poolId))
      return false
    if immortal || riex_isInvincible(handle) || isWall || initHp >= 250.0
      return true
    let bsphRad = riex_getBsphRad(poolId)
    return bsphRad >= 1.65 && initHp >= 65.0
  if !desc.isValid
    return acceptInvalid
  if rendinst_isRIGenPosInst(desc) || wto_ri_is_soft_foliage(getRIGenResName(desc))
    return false
  if !rendinst_isRIGenDestr(desc)
    return true
  let box = getRIGenBBox(desc)
  let ext = box.boxMax - box.boxMin
  return max(ext.x, ext.z) >= 2.2 && ext.y >= 1.4

[never_inline]
def public wto_terrain_hard_ray(startPos, dir : float3; maxRange : float) : float
  if maxRange <= 0.0
    return 0.0
  var structDist = maxRange
  var sTraveled = 0.0
  for _hop in range(0, 4)
    var hitD = maxRange - sTraveled
    if hitD <= 0.0
      break
    var mat = PHYSMAT_INVALID
    var norm = float3(0.0)
    var desc = RendInstDesc()
    let origin = startPos + dir * sTraveled
    if !traceray_normalized(origin, dir, hitD, mat, norm, TERRAIN_STATIC_MASK, desc, PHYSMAT_INVALID)
      break
    if norm.y < 0.72
      structDist = clamp(sTraveled + hitD, 0.0, maxRange)
      break
    sTraveled += max(0.0, hitD) + 0.5
  var traveled = 0.0
  for _hop in range(0, 4)
    var hitDist = structDist - traveled
    if hitDist <= 0.0
      break
    var mat = PHYSMAT_INVALID
    var norm = float3(0.0)
    var desc = RendInstDesc()
    let origin = startPos + dir * traveled
    if !traceray_normalized(origin, dir, hitDist, mat, norm, ETF_RI | ETF_RI_PHYS, desc, PHYSMAT_INVALID)
      break
    if norm.y < 0.72 && wto_terrain_ri_is_hard(desc, true)
      return clamp(traveled + hitDist, 0.0, structDist)
    traveled += max(0.0, hitDist) + 0.35
  return structDist

[never_inline]
def private wto_trace_bridge_deck(refY, testX, testZ, maxUp, maxDown : float;
                                  var outY, outNormY : float&) : bool
  let topY = refY + min(maxUp, 2.8) + 0.45
  let span = max(0.5, topY - (refY - maxDown - 0.5))
  var traveled = 0.0
  let downDir = float3(0.0, -1.0, 0.0)
  for _hop in range(0, 4)
    var hitD = span - traveled
    if hitD <= 0.0
      break
    var mat = PHYSMAT_INVALID
    var norm = float3(0.0)
    var desc = RendInstDesc()
    let origin = float3(testX, topY - traveled, testZ)
    if !traceray_normalized(origin, downDir, hitD, mat, norm, ETF_RI | ETF_RI_PHYS, desc, PHYSMAT_INVALID)
      break
    let hitY = topY - traveled - max(0.0, hitD)
    if hitY > refY + maxUp || !wto_terrain_ri_is_hard(desc, false)
      traveled += max(0.0, hitD) + 0.35
      continue
    outY = hitY
    outNormY = norm.y
    return true
  return false

[never_inline]
def public wto_terrain_drivable_yn(refPos : float3; testX, testZ : float;
                                   var outGroundY, outNormY : float&) : bool
  outGroundY = refPos.y
  outNormY = 1.0
  let horizDist = max(1.0, sqrt(wto_sq(testX - refPos.x) + wto_sq(testZ - refPos.z)))
  let climbTan = tan(WTO_AI_TERRAIN_MAX_CLIMB_DEG * WTO_DEG_TO_RAD)
  let dropTan = tan(WTO_AI_TERRAIN_MAX_DROP_DEG * WTO_DEG_TO_RAD)
  let maxUp = min(3.6, horizDist * climbTan + 0.38)
  let maxDown = min(3.0, horizDist * dropTan + 0.35)
  let probeTop = float3(testX, refPos.y + min(max(2.2, maxUp + 0.6), 3.0), testZ)
  var drop = max(7.0, maxDown + 4.5)
  var baseNorm = float3(0.0, 1.0, 0.0)
  let baseHit = tracedown_normalized(probeTop, drop, baseNorm, TERRAIN_GROUND_MASK)
  let baseY = probeTop.y - drop
  var riY = 0.0
  var riNormY = 0.0
  let riHit = wto_trace_bridge_deck(refPos.y, testX, testZ, maxUp, maxDown, riY, riNormY)
  var ok = false
  if riHit && riY <= refPos.y + maxUp && riY >= refPos.y - maxDown && riNormY >= 0.68
    if !baseHit || riY > baseY + 0.15 || baseNorm.y < 0.82
      outGroundY = riY
      outNormY = riNormY
      ok = true
  let minNormY = cos(max(WTO_AI_TERRAIN_MAX_CLIMB_DEG, WTO_AI_TERRAIN_MAX_DROP_DEG) * WTO_DEG_TO_RAD)
  if !ok && baseHit && refPos.y - baseY <= maxDown && baseY - refPos.y <= maxUp && baseNorm.y >= minNormY
    outGroundY = baseY
    outNormY = baseNorm.y
    ok = true
  if !ok
    return false
  let waterProbe = float3(testX, outGroundY + 0.5, testZ)
  var waterY = 0.0
  if traceht_water(waterProbe, waterY) && waterY - outGroundY > WTO_AI_TERRAIN_MAX_WATER_M
    return false
  return true

[never_inline]
def public wto_terrain_drivable_y(refPos : float3; testX, testZ : float; var outGroundY : float&) : bool
  var ny = 1.0
  return wto_terrain_drivable_yn(refPos, testX, testZ, outGroundY, ny)

[never_inline]
def public wto_terrain_point_valid(army : int; var pt : float3&) : bool
  let checkPt = pt
  if !das_is_in_battle_area(checkPt, true, army, 0.0, false, false)
    return false
  let probeTop = float3(pt.x, pt.y + 80.0, pt.z)
  var drop = 220.0
  var norm = float3(0.0, 1.0, 0.0)
  if !tracedown_normalized(probeTop, drop, norm, TERRAIN_GROUND_MASK) || norm.y < 0.82
    return false
  let gy = probeTop.y - drop
  let waterProbe = float3(pt.x, gy + 0.5, pt.z)
  var waterY = 0.0
  if traceht_water(waterProbe, waterY) && waterY - gy > WTO_AI_TERRAIN_MAX_WATER_M
    return false
  pt.y = gy
  return true

// Detect sheer cliff drop-offs or deep water beyond an uphill/flat crest along `dirXZ`.
[never_inline]
def public wto_terrain_has_cliff_ahead(startPos, dirXZ : float3; lookaheadM : float) : bool
  let dir = wto_xz_normalize(dirXZ, float3(1.0, 0.0, 0.0))
  let stepM = 3.5
  let steps = clamp(int(lookaheadM / stepM), 2, 10)
  let dropTan = tan(WTO_AI_TERRAIN_MAX_DROP_DEG * WTO_DEG_TO_RAD)
  let minDropNormY = cos((WTO_AI_TERRAIN_MAX_DROP_DEG + 4.0) * WTO_DEG_TO_RAD)
  var curY = startPos.y
  var peakY = startPos.y
  for s in range(1, steps + 1)
    let d = float(s) * stepM
    let tx = startPos.x + dir.x * d
    let tz = startPos.z + dir.z * d
    let top = float3(tx, curY + 4.0, tz)
    var drop = 18.0
    var norm = float3(0.0, 1.0, 0.0)
    if !tracedown_normalized(top, drop, norm, TERRAIN_GROUND_MASK)
      return true
    let gy = top.y - drop
    var deckY = 0.0
    var deckNormY = 0.0
    if wto_trace_bridge_deck(curY, tx, tz, 3.0, 3.0, deckY, deckNormY) && deckNormY >= 0.72 && deckY > gy + 0.3
      curY = deckY
      peakY = max(peakY, deckY)
      continue
    let stepDrop = curY - gy
    if stepDrop > stepM * dropTan + 0.48
      return true
    if stepDrop > 0.8 && norm.y < minDropNormY
      return true
    if peakY - gy > 2.6 && norm.y < 0.80
      return true
    let wProbe = float3(tx, gy + 0.5, tz)
    var wY = 0.0
    if traceht_water(wProbe, wY) && wY - gy > WTO_AI_TERRAIN_MAX_WATER_M
      return true
    curY = gy
    peakY = max(peakY, gy)
  return false

// True when perched on an elevated plateau/ridge whose enemy-facing edge drops off into a cliff
// while the friendly rear has a drivable gentler back-slope.
[never_inline]
def public wto_terrain_is_exposed_ridge(pos, threatDirXZ, backDirXZ : float3) : bool
  if !wto_terrain_has_cliff_ahead(pos, threatDirXZ, WTO_AI_TERRAIN_CREST_LOOKAHEAD_M)
    return false
  let bDir = wto_xz_normalize(backDirXZ, -wto_xz_normalize(threatDirXZ, float3(1.0, 0.0, 0.0)))
  var backY = pos.y
  let bx = pos.x + bDir.x * 10.0
  let bz = pos.z + bDir.z * 10.0
  if !wto_terrain_drivable_y(pos, bx, bz, backY)
    return false
  return backY <= pos.y + 1.4

// Foliage-ignoring LOS check: blocks on terrain, buildings, smoke screens, and hard RendInsts,
// while seeing cleanly through soft bushes/leaves without 4 Hz aim flicker.
[never_inline]
def public wto_terrain_los_clear(fromPos, toPos : float3) : bool
  let delta = toPos - fromPos
  let dist = length(delta)
  if dist <= 1.5
    return true
  let dir = delta / dist
  let traceLen = max(0.5, dist - 1.2)
  var p0 = fromPos
  var p1 = toPos
  if rayhit_smoke_occluders(p0, p1)
    return false
  if rayhit_normalized(p0, dir, traceLen, TERRAIN_LOS_MASK, -1)
    return false
  return wto_terrain_hard_ray(p0, dir, traceLen) >= traceLen - 0.25
