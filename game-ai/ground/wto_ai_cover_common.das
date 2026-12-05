// Cover memory, hull concealment check, 9-candidate retreat cover search, and
// enemy-free repair cover search (plan sections 5.1, 6, 6.1).
options indenting = 2
options no_global_heap = true
module wto_ai_cover_common shared

require ecs
require math
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_combat_types_common
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_terrain_common
require %appGame.wtoai.wto_ai_sight_common

[never_inline]
def public wto_cover_is_hull_concealed(world : WtoWorldSnap const&;
                                       selfEid, targetEid : EntityId;
                                       myPos, threatPos : float3) : bool
  let myHull = myPos + float3(0.0, 1.15, 0.0)
  let tgtEye = threatPos + float3(0.0, 1.85, 0.0)
  return wto_sight_hard_segment_blocked(world, selfEid, targetEid, myHull, tgtEye, 0.0, 0.45, 0.65) != WTO_BLOCK_NONE

[never_inline]
def public wto_cover_update_memory(world : WtoWorldSnap const&; now : float;
                                   myPos : float3; var slot : WtoBotSlot&)
  assume tac = slot.tactics
  assume p = slot.perceive
  if tac.state == WTO_STATE_RETREAT_COVER || tac.state == WTO_STATE_COVER_RELOAD || tac.state == WTO_STATE_DISABLED
    return
  if !p.targetEid || p.targetIsAir || (now - p.lastSeenAt) > WTO_AI_TACTICS_MEMORY_TTL_SEC
    return
  if wto_cover_is_hull_concealed(world, slot.eid, p.targetEid, myPos, p.knownPos)
    tac.lastCoverPos = myPos
    tac.lastCoverValid = true
    tac.lastCoverAt = now

[never_inline]
def private wto_cover_enemy_danger(world : WtoWorldSnap const&; now : float;
                                   army : int; cand : float3) : float
  var danger = 0.0
  let safeR = WTO_AI_SM_REPAIR_SAFE_DIST_M
  let safeRSq = safeR * safeR
  for i in range(world.unitCount)
    assume u = world.units[i]
    if !u.isAlive || !u.isGround || u.army == army
      continue
    let dSq = wto_xz_dist_sq(cand, u.pos)
    if dSq < safeRSq
      let d = sqrt(dSq)
      danger += (safeR - d) * 2.5
  for r in range(WTO_MAX_RADIO)
    assume sp = world.radioSpots[r]
    if sp.untilAt <= now || sp.army != army
      continue
    let dSq = wto_xz_dist_sq(cand, sp.pos)
    if dSq < safeRSq
      let d = sqrt(dSq)
      danger += (safeR - d) * 1.2
  return danger

[never_inline]
def private wto_cover_eval_candidate(world : WtoWorldSnap const&; now : float;
                                     myPos, threatPos, spawnDir : float3;
                                     avoidEnemies : bool; isOriginalCover : bool;
                                     candIn : float3; slot : WtoBotSlot const&;
                                     var bestScore : float&; var outPos : float3&) : bool
  var cand = wto_clamp_battle_xz(candIn, world.battleCenter, world.battleRadius, 35.0)
  if !wto_terrain_point_valid(slot.army, cand)
    return false
  if !wto_cover_is_hull_concealed(world, slot.eid, slot.perceive.targetEid, cand, threatPos)
    return false
  let dist = sqrt(wto_xz_dist_sq(myPos, cand))
  var sc = dist
  if isOriginalCover
    sc -= 14.0
  let stepDir = wto_xz_normalize(cand - myPos, spawnDir)
  sc -= dot(stepDir, spawnDir) * (avoidEnemies ? 18.0 : 6.0)
  if avoidEnemies
    sc += wto_cover_enemy_danger(world, now, slot.army, cand)
  if sc < bestScore
    bestScore = sc
    outPos = cand
    return true
  return false

[never_inline]
def public wto_cover_pick_candidate(world : WtoWorldSnap const&; now : float;
                                    myPos, threatPos : float3; avoidEnemies : bool;
                                    slot : WtoBotSlot const&; var outPos : float3&) : bool
  let threatDir = wto_xz_normalize(threatPos - myPos, float3(1.0, 0.0, 0.0))
  let away = -threatDir
  let lat = float3(-threatDir.z, 0.0, threatDir.x)
  let spawnDir = world.teamSpawnValid[slot.army] ? wto_xz_normalize(world.teamSpawnCenter[slot.army] - myPos, away) : away
  var bestScore = 1.0e9
  var found = false

  // Candidate 0: remembered last cover position along the peek path.
  assume tac = slot.tactics
  if tac.lastCoverValid && (now - tac.lastCoverAt) <= 25.0
    let dOrig = sqrt(wto_xz_dist_sq(myPos, tac.lastCoverPos))
    if dOrig >= WTO_AI_SM_COVER_MIN_DIST_M && dOrig <= (avoidEnemies ? 45.0 : WTO_AI_SM_COVER_MAX_DIST_M)
      if wto_cover_eval_candidate(world, now, myPos, threatPos, spawnDir, avoidEnemies, true, tac.lastCoverPos, slot, bestScore, outPos)
        found = true

  // Candidates 1..8: two rings (rear + side-rear) around current position.
  let r1 = avoidEnemies ? 24.0 : 14.0
  let r2 = avoidEnemies ? 44.0 : 24.0
  var offsets : float3[8]
  offsets[0] = away * r1
  offsets[1] = wto_xz_normalize(away + lat * 0.75, away) * r1
  offsets[2] = wto_xz_normalize(away - lat * 0.75, away) * r1
  offsets[3] = lat * r1
  offsets[4] = -lat * r1
  offsets[5] = away * r2
  offsets[6] = wto_xz_normalize(away + lat * 0.9, away) * r2
  offsets[7] = wto_xz_normalize(away - lat * 0.9, away) * r2
  for k in range(8)
    if wto_cover_eval_candidate(world, now, myPos, threatPos, spawnDir, avoidEnemies, false, myPos + offsets[k], slot, bestScore, outPos)
      found = true
  return found
