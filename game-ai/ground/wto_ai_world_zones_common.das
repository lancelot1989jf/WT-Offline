// Capture zone, battle mode detection, and team spawn anchor resolution for the world snapshot.
options indenting = 2
options no_global_heap = true
module wto_ai_world_zones_common shared

require ecs
require math
require strings
require DagorMath
require Mission
require Unit
require Dacoll
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_types_common

[never_inline]
def private wto_snap_cap_y(x, refY, z : float) : float
  let top = float3(x, refY + 25.0, z)
  var drop = 65.0
  if tracedown_normalized(top, drop, ETF_LMESH | ETF_HEIGHTMAP | ETF_STRUCTURES)
    return top.y - drop
  let hiTop = float3(x, max(refY + 120.0, 800.0), z)
  var hiDrop = hiTop.y + 200.0
  if tracedown_normalized(hiTop, hiDrop, ETF_LMESH | ETF_HEIGHTMAP)
    return hiTop.y - hiDrop
  return refY

[never_inline]
def private wto_detect_battle_mode(var snap : WtoWorldSnap&; nameHint : int)
  if snap.battleMode != WTO_MODE_UNKNOWN || snap.capCount <= 0
    return
  var own0 = 0
  var own1 = 0
  var own2 = 0
  for i in range(snap.capCount)
    let o = snap.caps[i].ownerArmy
    if o == 1
      own1++
    elif o == 2
      own2++
    else
      own0++
  if nameHint != WTO_MODE_UNKNOWN
    snap.battleMode = nameHint
  elif own1 >= 1 && own2 >= 1
    snap.battleMode = WTO_MODE_BTTL
  elif snap.capCount == 1
    snap.battleMode = WTO_MODE_CONQ
  else
    snap.battleMode = WTO_MODE_DOM
  print("WTO_AI|MODE|mode={snap.battleMode}|caps={snap.capCount}|own={own0}/{own1}/{own2}\n")

[never_inline]
def private wto_collect_zone_entities(var pIds : int[8]&; var pPos : float3[8]&;
                                      var pRad : float[8]&; var pOwn : int[8]&;
                                      var nameHint : int&) : int
  var pCount = 0
  query() <| $ [es] (capture_zone__zoneId : int; transform : float3x4;
                     capture_zone__name : string = ""; sphere_zone__radius : float = 0.0;
                     capzone__approximateRadius : float = 0.0; capzone__owningTeam : int = -1)
    if pCount >= WTO_MAX_CAPS || capture_zone__zoneId < 0
      return
    if nameHint == WTO_MODE_UNKNOWN && !empty(capture_zone__name)
      if find(capture_zone__name, "bttl") >= 0
        nameHint = WTO_MODE_BTTL
      elif find(capture_zone__name, "conq") >= 0
        nameHint = WTO_MODE_CONQ
      elif find(capture_zone__name, "dom") >= 0
        nameHint = WTO_MODE_DOM
    var rad = max(sphere_zone__radius, capzone__approximateRadius)
    if rad <= 2.0 && !empty(capture_zone__name)
      let areaId = get_area_id(capture_zone__name)
      if areaId >= 0
        let lim = get_area_limits_xz(areaId)
        rad = 0.25 * (abs(lim.z - lim.x) + abs(lim.w - lim.y))
    if rad <= 2.0
      rad = 0.5 * min(length(transform[0]), length(transform[2]))
    pIds[pCount] = capture_zone__zoneId
    pPos[pCount] = transform[3]
    pRad[pCount] = clamp(rad > 2.0 ? rad : 25.0, 10.0, 180.0)
    pOwn[pCount] = (capzone__owningTeam == 1 || capzone__owningTeam == 2) ? capzone__owningTeam : 0
    pCount++
  return pCount

[never_inline]
def public wto_world_refresh_caps(var snap : WtoWorldSnap&)
  let prevCount = snap.capCount
  var prevOwners : int[8]
  for i in range(WTO_MAX_CAPS)
    prevOwners[i] = i < prevCount ? snap.caps[i].ownerArmy : -1
  snap.capCount = 0
  var pIds : int[8]
  var pPos : float3[8]
  var pRad : float[8]
  var pOwn : int[8]
  var nameHint = WTO_MODE_UNKNOWN
  let pCount = wto_collect_zone_entities(pIds, pPos, pRad, pOwn, nameHint)
  for_each_capture_zone() <| $(zone : CaptureZone)
    if snap.capCount >= WTO_MAX_CAPS || !zone.isEnabled
      return
    var f = -1
    for p in range(pCount)
      if pIds[p] == zone.id
        f = p
        break
    if f < 0
      return
    let c = float3(pPos[f].x, wto_snap_cap_y(pPos[f].x, pPos[f].y, pPos[f].z), pPos[f].z)
    let cIdx = snap.capCount
    let own = pOwn[f]
    let prog = float(zone.captureProgressVal)
    snap.caps[cIdx].zoneId = zone.id
    snap.caps[cIdx].center = c
    snap.caps[cIdx].radius = pRad[f]
    snap.caps[cIdx].ownerArmy = own
    snap.caps[cIdx].progress = prog
    snap.caps[cIdx].contested = (own == 1 && prog > -99.0) || (own == 2 && prog < 99.0) || (own == 0 && abs(prog) > 1.0)
    snap.capCount = cIdx + 1
  wto_detect_battle_mode(snap, nameHint)
  var changed = snap.capCount != prevCount
  for i in range(snap.capCount)
    if !changed && snap.caps[i].ownerArmy != prevOwners[i]
      changed = true
  if changed
    snap.zoneVersion++

[never_inline]
def private wto_resolve_team_spawns(var snap : WtoWorldSnap&)
  if snap.teamSpawnFromPoints[1] && snap.teamSpawnFromPoints[2]
    return
  var sumPos : float3[3]
  var spCnt : int[3]
  for a in range(3)
    sumPos[a] = float3(0.0, 0.0, 0.0)
    spCnt[a] = 0
  let maxDistSq = wto_sq(max(snap.battleRadius * 2.2, 2200.0))
  get_respawn_points() <| $(active, resptype, team, pos)
    if !active || (team != 1 && team != 2)
      return
    if resptype == "human" || resptype == "aircraft" || resptype == "helicopter"
      return
    if snap.battleRadius > 1.0 && wto_xz_dist_sq(pos, snap.battleCenter) > maxDistSq
      return
    sumPos[team] += pos
    spCnt[team]++
  for a in range(1, 3)
    if spCnt[a] > 0
      snap.teamSpawnCenter[a] = sumPos[a] / float(spCnt[a])
      snap.teamSpawnValid[a] = true
      snap.teamSpawnFromPoints[a] = true
    elif !snap.teamSpawnValid[a]
      var uSum = float3(0.0, 0.0, 0.0)
      var uCnt = 0
      for i in range(snap.unitCount)
        assume u = snap.units[i]
        if u.isAlive && u.isGround && u.army == a
          uSum += u.pos
          uCnt++
      if uCnt > 0
        snap.teamSpawnCenter[a] = uSum / float(uCnt)
        snap.teamSpawnValid[a] = true

[never_inline]
def public wto_world_refresh_bounds_and_spawns(var snap : WtoWorldSnap&)
  var sum = float3(0.0, 0.0, 0.0)
  for i in range(snap.capCount)
    sum += snap.caps[i].center
  if snap.capCount > 0
    snap.battleCenter = sum / float(snap.capCount)
    var maxDSq = 0.0
    for i in range(snap.capCount)
      maxDSq = max(maxDSq, wto_xz_dist_sq(snap.caps[i].center, snap.battleCenter))
    snap.battleRadius = clamp(sqrt(maxDSq) + 650.0, 850.0, 2400.0)
  wto_resolve_team_spawns(snap)
  if snap.capCount == 0
    var fallbackSum = float3(0.0, 0.0, 0.0)
    var fallbackCnt = 0
    for a in range(1, 3)
      if snap.teamSpawnValid[a]
        fallbackSum += snap.teamSpawnCenter[a]
        fallbackCnt++
    if fallbackCnt > 0
      snap.battleCenter = fallbackSum / float(fallbackCnt)
      snap.battleRadius = 1200.0
