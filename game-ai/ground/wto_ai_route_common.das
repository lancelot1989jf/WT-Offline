// Corridor route planner: wide-projected `nm1` NavMesh pathfinding (fixing off-road hill caps),
// 5-wing lateral approach relays, crest-safe cross-country shortcuts, and corridor-independent
// jam/cluster bypass waypoints.
options indenting = 2
options no_global_heap = true
module wto_ai_route_common shared

require ecs
require math
require pathfinder
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common
require %appGame.wtoai.wto_ai_world_common
require %appGame.wtoai.wto_ai_crowd_common

[never_inline]
def private wto_project_nav_wide(navIdx : int; var pt : float3&) : bool
  if project_to_nearest_navmesh_point_no_obstacles_ex(navIdx, pt, float3(28.0, 64.0, 28.0))
    return true
  return project_to_nearest_navmesh_point_no_obstacles_ex(navIdx, pt, float3(165.0, 130.0, 165.0))

[never_inline]
def private wto_replan_corridor(now : float; myPos, goal : float3; var rt : WtoRouteState&)
  rt.nextReplanAt = now + 2.8
  rt.corridorGoal = goal
  rt.corridorLen = 0
  rt.corridorIdx = 0
  let navIdx = pathfinder_is_loaded_ex(1) ? 1 : (pathfinder_is_loaded_ex(0) ? 0 : -1)
  if navIdx < 0
    rt.lastStartOk = false
    rt.lastGoalOk = false
    return
  var sPt = myPos
  var gPt = goal
  rt.lastStartOk = wto_project_nav_wide(navIdx, sPt)
  rt.lastGoalOk = wto_project_nav_wide(navIdx, gPt)
  if !rt.lastStartOk || !rt.lastGoalOk
    return
  let maxKeep = WTO_MAX_PATH_PTS - 1
  find_path_ex(navIdx, sPt, gPt, float3(32.0, 48.0, 32.0), 9.0, 2.5, null) <| $(path : array<float3>#)
    let total = length(path)
    if total <= 0
      return
    rt.corridor[0] = path[0]
    rt.corridorLen = 1
    let minStepSq = total > maxKeep ? wto_sq(max(12.0, float(total) * 9.0 / float(maxKeep))) : 0.0
    for i in range(1, total)
      if rt.corridorLen >= maxKeep
        break
      let prev = rt.corridor[rt.corridorLen - 1]
      var isCorner = false
      if i + 1 < total
        let d0 = wto_xz_normalize(path[i] - prev, float3(1.0, 0.0, 0.0))
        let d1 = wto_xz_normalize(path[i + 1] - path[i], d0)
        isCorner = dot(d0, d1) < 0.86
      if i == total - 1 || isCorner || wto_xz_dist_sq(prev, path[i]) >= minStepSq
        rt.corridor[rt.corridorLen] = path[i]
        rt.corridorLen++
    if rt.corridorLen < maxKeep && wto_xz_dist_sq(rt.corridor[rt.corridorLen - 1], path[total - 1]) > 9.0
      rt.corridor[rt.corridorLen] = path[total - 1]
      rt.corridorLen++
  if rt.corridorLen > 0 && rt.corridorLen < WTO_MAX_PATH_PTS && wto_xz_dist_sq(rt.corridor[rt.corridorLen - 1], goal) > 64.0
    rt.corridor[rt.corridorLen] = goal
    rt.corridorLen++

// Validate a crest-safe cross-country shortcut (<= 145m) with zero cliff drop-offs or jams.
[never_inline]
def private wto_try_shortcut(world : WtoWorldSnap const&; now : float; myPos, target : float3;
                             var slot : WtoBotSlot&)
  assume rt = slot.route
  rt.shortcutValid = false
  rt.nextShortcutAt = now + 1.1
  let dist = sqrt(wto_xz_dist_sq(myPos, target))
  if dist < 22.0 || dist > 145.0
    return
  let dir = wto_xz_normalize(target - myPos, float3(1.0, 0.0, 0.0))
  if wto_terrain_has_cliff_ahead(myPos, dir, min(dist, WTO_AI_TERRAIN_CREST_LOOKAHEAD_M + 8.0))
    return
  let steps = clamp(int(dist / 7.5), 2, 20)
  var prev = myPos
  for s in range(1, steps + 1)
    let d = (dist * float(s)) / float(steps)
    let tx = myPos.x + dir.x * d
    let tz = myPos.z + dir.z * d
    var gy = prev.y
    if !wto_terrain_drivable_y(prev, tx, tz, gy)
      return
    let samplePt = float3(tx, gy, tz)
    if wto_world_jam_penalty(world, samplePt, now) > 4.0 || wto_crowd_point_penalty(world, slot.army, slot.eid, samplePt) > 18.0
      return
    if wto_terrain_hard_ray(prev + float3(0.0, 1.3, 0.0), dir, 8.0) < 7.5
      return
    prev = samplePt
  rt.shortcutPos = target
  rt.shortcutValid = true

// Generate a lateral bypass waypoint around an obstacle/jam, even when no NavMesh corridor exists.
[never_inline]
def public wto_route_request_detour(world : WtoWorldSnap const&; now : float;
                                    myPos, blockedDir : float3; var slot : WtoBotSlot&)
  assume rt = slot.route
  let fwd = wto_xz_normalize(blockedDir, float3(1.0, 0.0, 0.0))
  let lat = float3(-fwd.z, 0.0, fwd.x)
  let pref = ((uint(slot.eid) + uint(rt.detourCount)) & 1u) == 0u ? 1.0 : -1.0
  var bestScore = -1.0e9
  var found = false
  var bestPt = myPos
  for k in range(4)
    let side = (k % 2 == 0 ? pref : -pref) * (k < 2 ? 38.0 : 56.0)
    let fwdStep = k < 2 ? 22.0 : 12.0
    var cand = wto_clamp_battle_xz(myPos + fwd * fwdStep + lat * side, world.battleCenter, world.battleRadius, 35.0)
    if !wto_terrain_point_valid(slot.army, cand)
      continue
    let candDir = wto_xz_normalize(cand - myPos, lat)
    if wto_terrain_has_cliff_ahead(myPos, candDir, 18.0)
      continue
    if wto_terrain_hard_ray(myPos + float3(0.0, 1.3, 0.0), candDir, 16.0) < 10.0
      continue
    let score = -wto_world_jam_penalty(world, cand, now) - wto_crowd_point_penalty(world, slot.army, slot.eid, cand)
    if score > bestScore
      bestScore = score
      bestPt = cand
      found = true
  if found
    rt.detourPos = bestPt
    rt.detourValid = true
    rt.detourUntil = now + 11.0
    rt.detourCount++

[never_inline]
def public wto_route_select_waypoint(world : WtoWorldSnap const&; now : float;
                                     myPos, finalGoal : float3; var slot : WtoBotSlot&) : float3
  assume rt = slot.route
  if rt.detourValid
    if now < rt.detourUntil && wto_xz_dist_sq(myPos, rt.detourPos) > 100.0
      return rt.detourPos
    rt.detourValid = false

  if !rt.wingInit
    rt.wingInit = true
    rt.laneOffsetM = float(int((uint(slot.eid) / 5u) % 5u) - 2) * 4.0
  let st = slot.tactics.state
  let useRelay = (st == WTO_STATE_MARCH || st == WTO_STATE_PREAIM || st == WTO_STATE_RELOAD_ADVANCE) && slot.order.routeRelayValid
  var activeGoal = finalGoal
  if useRelay
    let relay = slot.order.routeRelayPos
    let distMeToRelaySq = wto_xz_dist_sq(myPos, relay)
    let distMeToGoalSq = wto_xz_dist_sq(myPos, finalGoal)
    let distRelayToGoalSq = wto_xz_dist_sq(relay, finalGoal)
    if slot.order.rallyHold || (distMeToRelaySq > 1444.0 && distMeToGoalSq > distRelayToGoalSq)
      activeGoal = relay

  if now >= rt.nextShortcutAt
    wto_try_shortcut(world, now, myPos, activeGoal, slot)
  if rt.shortcutValid && wto_xz_dist_sq(rt.shortcutPos, activeGoal) <= 144.0
    return activeGoal

  if now >= rt.nextReplanAt || wto_xz_dist_sq(rt.corridorGoal, activeGoal) > 400.0
    wto_replan_corridor(now, myPos, activeGoal, rt)
  while rt.corridorIdx < rt.corridorLen - 1 && wto_xz_dist_sq(myPos, rt.corridor[rt.corridorIdx]) <= 256.0
    rt.corridorIdx++
  if rt.corridorLen > 0 && rt.corridorIdx < rt.corridorLen
    let wp = rt.corridor[rt.corridorIdx]
    let toWp = wto_xz_normalize(wp - myPos, float3(1.0, 0.0, 0.0))
    let lat = float3(-toWp.z, 0.0, toWp.x)
    return wp + lat * clamp(rt.laneOffsetM, -6.0, 6.0)
  return activeGoal
