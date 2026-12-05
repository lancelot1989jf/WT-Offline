// Anchor point selection and safety helpers for the team commander.
options indenting = 2
options no_global_heap = true
module wto_ai_commander_anchors_common shared

require ecs
require math
require Dacoll
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common

[never_inline]
def public wto_cmd_vehicle_penalty(unitRole, cmdRole : int) : float
  if cmdRole == WTO_CMD_FLANK
    if unitRole == WTO_ROLE_LIGHT
      return -180.0
    if unitRole == WTO_ROLE_HEAVY
      return 120.0
    if unitRole == WTO_ROLE_TD
      return 160.0
    return 0.0
  if cmdRole == WTO_CMD_OVERWATCH || cmdRole == WTO_CMD_DEFEND
    if unitRole == WTO_ROLE_TD
      return -160.0
    if unitRole == WTO_ROLE_HEAVY
      return -40.0
    if unitRole == WTO_ROLE_LIGHT
      return 120.0
    return 0.0
  if cmdRole == WTO_CMD_ASSAULT
    if unitRole == WTO_ROLE_MEDIUM || unitRole == WTO_ROLE_HEAVY
      return -80.0
    if unitRole == WTO_ROLE_TD
      return 140.0
    return 0.0
  return 0.0

[never_inline]
def public wto_cmd_log_summary(world : WtoWorldSnap const&; army : int; now : float;
                               candCount : int; cands : int[64]; candPos : float3[64];
                               capAssigned, capInsiders : int[8]; spaaCount : int;
                               bots : WtoBotSlot[64])
  if !WTO_AI_DIAG_TELEMETRY
    return
  var rCnt : int[6]
  for r in range(6)
    rCnt[r] = 0
  rCnt[WTO_CMD_SPAA] = spaaCount
  var atFront = 0
  for ci in range(candCount)
    assume b = bots[cands[ci]]
    rCnt[clamp(b.order.role, 0, 5)]++
    if wto_order_is_offensive(b.order.role) && b.order.capIndex >= 0 && wto_xz_dist_sq(candPos[ci], world.caps[b.order.capIndex].center) <= 40000.0
      atFront++
  print("WTO_AI|CMD|t={now}|army={army}|mode={world.battleMode}|n={candCount}|roles={rCnt[0]}/{rCnt[1]}/{rCnt[2]}/{rCnt[3]}/{rCnt[5]}|caps={capAssigned[0]}/{capAssigned[1]}/{capAssigned[2]}|in={capInsiders[0]}/{capInsiders[1]}/{capInsiders[2]}|front={atFront}\n")

[never_inline]
def public wto_cmd_death_zone_kills(world : WtoWorldSnap const&; army : int; pos : float3; now : float) : int
  let radSq = wto_sq(WTO_AI_MACRO_DEATH_ZONE_RAD_M)
  var kills = 0
  for i in range(WTO_MAX_DEATHS)
    assume d = world.deaths[i]
    if d.army == army && (now - d.at) <= WTO_AI_MACRO_DEATH_ZONE_TTL_SEC && wto_xz_dist_sq(pos, d.pos) <= radSq
      kills++
  return kills

[never_inline]
def public wto_cmd_clamp_away_enemy_spawn(world : WtoWorldSnap const&; army : int; pos : float3) : float3
  let enemyArmy = army == 1 ? 2 : 1
  if enemyArmy < 1 || enemyArmy > 2 || !world.teamSpawnValid[enemyArmy]
    return pos
  let eSpawn = world.teamSpawnCenter[enemyArmy]
  let minDist = WTO_AI_MACRO_ENEMY_SPAWN_AVOID_M
  let dSq = wto_xz_dist_sq(pos, eSpawn)
  if dSq >= minDist * minDist
    return pos
  let away = wto_xz_normalize(pos - eSpawn, float3(1.0, 0.0, 0.0))
  return float3(eSpawn.x + away.x * minDist, pos.y, eSpawn.z + away.z * minDist)

[never_inline]
def private wto_try_anchor_candidate(world : WtoWorldSnap const&; army : int; rawPos : float3;
                                     var outPos : float3&) : bool
  var cand = wto_cmd_clamp_away_enemy_spawn(world, army, rawPos)
  cand = wto_clamp_battle_xz(cand, world.battleCenter, world.battleRadius, 40.0)
  if wto_terrain_point_valid(army, cand)
    outPos = cand
    return true
  return false

[never_inline]
def public wto_cmd_pick_role_anchor(world : WtoWorldSnap const&; army : int; eid : EntityId;
                                    capIdx, cmdRole : int; insideCircle : bool) : float3
  assume cap = world.caps[capIdx]
  let h = uint(eid)
  let friendlySpawn = world.teamSpawnValid[army] ? world.teamSpawnCenter[army] : world.battleCenter
  let toCap = wto_xz_normalize(cap.center - friendlySpawn, float3(1.0, 0.0, 0.0))
  let lat = float3(-toCap.z, 0.0, toCap.x)
  var chosen = cap.center

  if cmdRole == WTO_CMD_ASSAULT && insideCircle
    let slotAng = float(h % 5u) * (2.0 * WTO_PI / 5.0) + float(capIdx) * 0.7
    let inRad = clamp(cap.radius * 0.52, 7.0, max(8.0, cap.radius - 4.5))
    var pt = float3(cap.center.x + cos(slotAng) * inRad, cap.center.y, cap.center.z + sin(slotAng) * inRad)
    if wto_terrain_point_valid(army, pt)
      return pt
    return cap.center

  let sideSign = (h & 1u) == 0u ? 1.0 : -1.0
  let tier = float((h / 2u) % 3u)
  var latDist = cap.radius + 18.0 + tier * 12.0
  var backDist = 14.0 + tier * 10.0
  if cmdRole == WTO_CMD_FLANK
    latDist = max(cap.radius + 20.0, WTO_AI_CMD_FLANK_STANDOFF_M + tier * 16.0)
    backDist = 8.0 - tier * 12.0
  elif cmdRole == WTO_CMD_OVERWATCH
    latDist = (tier - 1.0) * 34.0 + sideSign * 22.0
    backDist = max(cap.radius + 25.0, WTO_AI_CMD_OVERWATCH_STANDOFF_M + tier * 18.0)
  elif cmdRole == WTO_CMD_DEFEND || cmdRole == WTO_CMD_RESERVE
    latDist = sideSign * (cap.radius + 14.0 + tier * 12.0)
    backDist = 12.0 + tier * 10.0

  for attempt in range(4)
    let flip = (attempt == 1 || attempt == 3) ? -1.0 : 1.0
    let scale = attempt >= 2 ? 0.6 : 1.0
    let cand = cap.center + lat * (sideSign * latDist * flip * scale) - toCap * (backDist * scale)
    if wto_try_anchor_candidate(world, army, cand, chosen)
      return chosen
  return wto_clamp_battle_xz(cap.center - toCap * (cap.radius + 18.0), world.battleCenter, world.battleRadius, 40.0)

[never_inline]
def private wto_cmd_has_open_sky(pos : float3) : bool
  var p0 = pos + float3(0.0, 2.5, 0.0)
  let upDir = float3(0.0, 1.0, 0.0)
  return !rayhit_normalized(p0, upDir, 45.0, ETF_ALL, -1)

[never_inline]
def public wto_cmd_assign_spaa(world : WtoWorldSnap const&; now : float; myPos, frontPt : float3;
                               airActive : bool; var slot : WtoBotSlot&)
  let army = slot.army
  assume ord = slot.order
  let needNew = !ord.spaaAnchorValid || now >= ord.spaaRelocateAt || (slot.fire.lastShotAt > ord.spaaRelocateAt - WTO_AI_MACRO_SPAA_RELOCATE_SEC && (now - slot.fire.lastShotAt) > 3.0)
  if needNew
    let spawnPt = world.teamSpawnValid[army] ? world.teamSpawnCenter[army] : myPos
    let toFront = wto_xz_normalize(frontPt - spawnPt, float3(1.0, 0.0, 0.0))
    let lat = float3(-toFront.z, 0.0, toFront.x)
    let followOff = airActive ? (WTO_AI_CMD_SPAA_FOLLOW_OFFSET_M * 1.15) : WTO_AI_CMD_SPAA_FOLLOW_OFFSET_M
    let base = frontPt - toFront * followOff
    let tickIdx = max(0, int(now / max(5.0, WTO_AI_MACRO_SPAA_RELOCATE_SEC)))
    var picked = myPos
    var foundOpen = false
    for attempt in range(5)
      let phase = int((uint(slot.eid) + uint(tickIdx) + uint(attempt)) % 5u)
      let side = float(phase - 2) * 42.0
      var cand = wto_clamp_battle_xz(base + lat * side, world.battleCenter, world.battleRadius, 45.0)
      cand = wto_cmd_clamp_away_enemy_spawn(world, army, cand)
      if !wto_terrain_point_valid(army, cand)
        continue
      if !foundOpen
        picked = cand
      if wto_cmd_has_open_sky(cand)
        picked = cand
        foundOpen = true
        break
    ord.spaaAnchorPos = picked
    ord.spaaAnchorValid = true
    ord.spaaRelocateAt = now + WTO_AI_MACRO_SPAA_RELOCATE_SEC
  ord.role = WTO_CMD_SPAA
  ord.capIndex = -1
  ord.laneId = 0
  ord.routeRelayValid = false
  ord.rallyHold = false
  ord.goalPos = ord.spaaAnchorPos
  ord.urgency = airActive ? WTO_URGENCY_MED : WTO_URGENCY_LOW
  ord.maxStopRangeM = wto_order_max_stop_range(WTO_CMD_SPAA, ord.urgency, WTO_AI_FC_MAX_RANGE_M)
  ord.overwatchOutside = true
  ord.cautious = false
  ord.assignedAt = now
  ord.expiresAt = now + WTO_AI_MACRO_SPAA_RELOCATE_SEC
  ord.valid = true
