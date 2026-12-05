// Team-level navmesh flank lanes (center / left / right), 40% rally staging & launch state,
// cap recall timers, and enemy air threat tracking.
options indenting = 2
options no_global_heap = true
module wto_ai_lanes_common shared

require ecs
require math
require pathfinder
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common
require %appGame.wtoai.wto_ai_world_common

let public WTO_LANE_CENTER = 0
let public WTO_LANE_LEFT = 1
let public WTO_LANE_RIGHT = 2

[safe_when_uninitialized]
struct public WtoTeamLanes
  built : bool[16]
  centerLen : float[16]
  centerMid : float3[16]
  flankValid : bool[32]
  flankRelay : float3[32]
  rallyPos : float3[48]
  rallyStartAt : float[48]
  rallyReleased : bool[48]
  capSafeSince : float[16]
  recallActive : bool[16]
  enemyAirActive : bool[3]
  enemyAirSeenAt : float[3]

[never_inline]
def public wto_lanes_cap_key(army, capIdx : int) : int
  return clamp(army - 1, 0, 1) * 8 + clamp(capIdx, 0, 7)

[never_inline]
def public wto_lanes_sub_key(army, capIdx, laneId : int) : int
  return wto_lanes_cap_key(army, capIdx) * 3 + clamp(laneId, 0, 2)

[never_inline]
def public wto_lanes_reset(var lanes : WtoTeamLanes&)
  for i in range(16)
    lanes.built[i] = false
    lanes.centerLen[i] = 0.0
    lanes.centerMid[i] = float3(0.0, 0.0, 0.0)
    lanes.capSafeSince[i] = -100.0
    lanes.recallActive[i] = false
  for i in range(32)
    lanes.flankValid[i] = false
    lanes.flankRelay[i] = float3(0.0, 0.0, 0.0)
  for i in range(48)
    lanes.rallyPos[i] = float3(0.0, 0.0, 0.0)
    lanes.rallyStartAt[i] = -100.0
    lanes.rallyReleased[i] = false
  for a in range(3)
    lanes.enemyAirActive[a] = false
    lanes.enemyAirSeenAt[a] = -100.0

[never_inline]
def public wto_lanes_reset_rallies(var lanes : WtoTeamLanes&)
  for i in range(48)
    lanes.rallyStartAt[i] = -100.0
    lanes.rallyReleased[i] = false

[never_inline]
def private wto_nav_project_pt(navIdx : int; var pt : float3&) : bool
  if project_to_nearest_navmesh_point_no_obstacles_ex(navIdx, pt, float3(28.0, 64.0, 28.0))
    return true
  return project_to_nearest_navmesh_point_no_obstacles_ex(navIdx, pt, float3(150.0, 120.0, 150.0))

[never_inline]
def private wto_measure_nav_path(navIdx : int; fromPt, toPt : float3; sampleFrac : float;
                                 var outLen : float&; var outSample : float3&) : bool
  var sPt = fromPt
  var gPt = toPt
  if !wto_nav_project_pt(navIdx, sPt) || !wto_nav_project_pt(navIdx, gPt)
    return false
  var ok = false
  var totalLen = 0.0
  var sample = lerp(sPt, gPt, sampleFrac)
  find_path_ex(navIdx, sPt, gPt, float3(32.0, 48.0, 32.0), 9.0, 2.5, null) <| $(path : array<float3>#)
    let n = length(path)
    if n < 2
      return
    ok = true
    for i in range(1, n)
      totalLen += length(path[i] - path[i - 1])
    let targetD = totalLen * clamp(sampleFrac, 0.05, 0.95)
    var acc = 0.0
    sample = path[n - 1]
    for i in range(1, n)
      let seg = length(path[i] - path[i - 1])
      if acc + seg >= targetD && seg > 0.01
        sample = lerp(path[i - 1], path[i], (targetD - acc) / seg)
        break
      acc += seg
  outLen = totalLen
  outSample = sample
  return ok && totalLen > 1.0

[never_inline]
def public wto_lanes_ensure_cap(world : WtoWorldSnap const&; army, capIdx : int;
                                var lanes : WtoTeamLanes&)
  let k = wto_lanes_cap_key(army, capIdx)
  if lanes.built[k] || capIdx < 0 || capIdx >= world.capCount || !world.teamSpawnValid[army]
    return
  let navIdx = pathfinder_is_loaded_ex(1) ? 1 : (pathfinder_is_loaded_ex(0) ? 0 : -1)
  if navIdx < 0
    return
  lanes.built[k] = true
  let spawnPt = world.teamSpawnCenter[army]
  let capPt = world.caps[capIdx].center
  var cLen = 0.0
  var cRally = lerp(spawnPt, capPt, WTO_AI_CMD_RALLY_PROG_FRAC)
  if !wto_measure_nav_path(navIdx, spawnPt, capPt, WTO_AI_CMD_RALLY_PROG_FRAC, cLen, cRally)
    cLen = max(80.0, sqrt(wto_xz_dist_sq(spawnPt, capPt)))
  var cMid = lerp(spawnPt, capPt, 0.5)
  var dummyLen = 0.0
  let _midOk = wto_measure_nav_path(navIdx, spawnPt, capPt, 0.5, dummyLen, cMid)
  lanes.centerLen[k] = cLen
  lanes.centerMid[k] = cMid
  lanes.rallyPos[k * 3 + WTO_LANE_CENTER] = cRally

  let toCap = wto_xz_normalize(capPt - spawnPt, float3(1.0, 0.0, 0.0))
  let lat = float3(-toCap.z, 0.0, toCap.x)
  let straightD = sqrt(wto_xz_dist_sq(spawnPt, capPt))
  let swing = clamp(straightD * 0.34, 80.0, 260.0)
  for side in range(2)
    let sign = side == 0 ? 1.0 : -1.0
    var relay = wto_clamp_battle_xz(lerp(spawnPt, capPt, 0.5) + lat * (sign * swing), world.battleCenter, world.battleRadius, 45.0)
    let fKey = k * 2 + side
    lanes.flankValid[fKey] = false
    if !wto_nav_project_pt(navIdx, relay) || !wto_terrain_point_valid(army, relay)
      continue
    if sqrt(wto_xz_dist_sq(relay, cMid)) < WTO_AI_CMD_FLANK_MIN_SEP_M
      continue
    var len1 = 0.0
    var len2 = 0.0
    var rPt = lerp(spawnPt, relay, 0.8)
    var dummy = relay
    if !wto_measure_nav_path(navIdx, spawnPt, relay, 0.8, len1, rPt)
      continue
    if !wto_measure_nav_path(navIdx, relay, capPt, 0.5, len2, dummy)
      continue
    if (len1 + len2) > cLen * WTO_AI_CMD_FLANK_MAX_RATIO
      continue
    lanes.flankValid[fKey] = true
    lanes.flankRelay[fKey] = relay
    lanes.rallyPos[k * 3 + side + 1] = rPt

[never_inline]
def public wto_lanes_update_team_intel(world : WtoWorldSnap const&; now : float;
                                       var lanes : WtoTeamLanes&)
  let airMaxSq = wto_sq(3200.0)
  for a in range(1, 3)
    var sawAir = false
    for i in range(world.unitCount)
      assume u = world.units[i]
      if u.isAlive && u.isAir && u.army != a && wto_xz_dist_sq(u.pos, world.battleCenter) <= airMaxSq
        sawAir = true
        break
    if sawAir
      lanes.enemyAirSeenAt[a] = now
    lanes.enemyAirActive[a] = sawAir || (now - lanes.enemyAirSeenAt[a]) <= 12.0

[never_inline]
def public wto_lanes_update_recall(world : WtoWorldSnap const&; army : int; now : float;
                                   var lanes : WtoTeamLanes&; var outEnemiesInCap : int[8]&)
  for c in range(WTO_MAX_CAPS)
    outEnemiesInCap[c] = 0
  for c in range(world.capCount)
    let k = wto_lanes_cap_key(army, c)
    if world.caps[c].ownerArmy != army
      lanes.recallActive[k] = false
      lanes.capSafeSince[k] = now
      continue
    let radSq = wto_sq(world.caps[c].radius + 35.0)
    var enemies = 0
    for i in range(world.unitCount)
      assume u = world.units[i]
      if u.isAlive && u.isGround && u.army != army && wto_xz_dist_sq(u.pos, world.caps[c].center) <= radSq
        enemies++
    outEnemiesInCap[c] = enemies
    if world.caps[c].contested || enemies > 0
      if !lanes.recallActive[k] && WTO_AI_DIAG_TELEMETRY
        print("WTO_AI|RECALL|t={now}|army={army}|cap={c}|enemies={enemies}|contested={world.caps[c].contested}\n")
      lanes.recallActive[k] = true
      lanes.capSafeSince[k] = now
    elif lanes.recallActive[k] && (now - lanes.capSafeSince[k]) >= WTO_AI_CMD_RECALL_SAFE_SEC
      lanes.recallActive[k] = false

[never_inline]
def public wto_lanes_update_rallies(world : WtoWorldSnap const&; army : int; now : float;
                                    var lanes : WtoTeamLanes&; var bots : WtoBotSlot[64]&)
  let rallyRadSq = wto_sq(WTO_AI_CMD_RALLY_RADIUS_M)
  for c in range(world.capCount)
    wto_lanes_ensure_cap(world, army, c, lanes)
    for lane in range(3)
      let sk = wto_lanes_sub_key(army, c, lane)
      if lanes.rallyReleased[sk]
        continue
      let rPos = lanes.rallyPos[sk]
      if length_sq(rPos) < 1.0
        lanes.rallyReleased[sk] = true
        continue
      let rDistToCapSq = wto_xz_dist_sq(rPos, world.caps[c].center)
      var assigned = 0
      var arrived = 0
      for i in range(WTO_MAX_BOTS)
        assume b = bots[i]
        if !b.used || b.army != army || !b.order.valid || b.order.capIndex != c || b.order.laneId != lane || !wto_order_is_offensive(b.order.role)
          continue
        let uIdx = wto_world_find_unit(world, b.eid)
        if uIdx < 0
          continue
        assigned++
        let pos = world.units[uIdx].pos
        if wto_xz_dist_sq(pos, rPos) <= rallyRadSq || wto_xz_dist_sq(pos, world.caps[c].center) < rDistToCapSq
          arrived++
      if assigned <= 1
        lanes.rallyReleased[sk] = true
        continue
      if arrived > 0 && lanes.rallyStartAt[sk] < 0.0
        lanes.rallyStartAt[sk] = now
      let enough = float(arrived) >= float(assigned) * WTO_AI_CMD_RALLY_MIN_FRAC
      let timedOut = lanes.rallyStartAt[sk] >= 0.0 && (now - lanes.rallyStartAt[sk]) >= WTO_AI_CMD_RALLY_WAIT_SEC
      if enough || timedOut
        lanes.rallyReleased[sk] = true
        if WTO_AI_DIAG_TELEMETRY
          print("WTO_AI|RALLY_GO|t={now}|army={army}|cap={c}|lane={lane}|arrived={arrived}/{assigned}|timeout={timedOut}\n")
