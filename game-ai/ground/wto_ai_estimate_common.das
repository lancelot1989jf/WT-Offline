// Own-sight target velocity estimator, bounded 2-5 s last-seen exit watch, and
// once-per-opportunity bounded aiming bias (never reads true target velocity).
options indenting = 2
options no_global_heap = true
module wto_ai_estimate_common shared

require ecs
require math
require %appGame.wtoai.wto_ai_config_common
require %appGame.wtoai.wto_ai_math_common
require %appGame.wtoai.wto_ai_combat_types_common
require %appGame.wtoai.wto_ai_types_common

[never_inline]
def private wto_est_hash(seed : uint) : uint
  var x = seed ^ 0x9e3779b9u
  x = (x ^ (x >> 16u)) * 0x85ebca6bu
  x = (x ^ (x >> 13u)) * 0xc2b2ae35u
  return x ^ (x >> 16u)

[never_inline]
def private wto_est_rand01(seed : uint) : float
  return float(wto_est_hash(seed) & 0xffffu) / 65535.0

[never_inline]
def public wto_est_reset_samples(var p : WtoPerceiveState&)
  p.sampleCount = 0
  p.sampleHead = 0
  p.estVel = float3(0.0, 0.0, 0.0)
  p.velQuality = 0.0
  p.oppSeeded = false

[never_inline]
def public wto_est_push_visual_sample(now : float; tgtEid : EntityId; tgtPos : float3;
                                      var p : WtoPerceiveState&)
  if p.sampleTargetEid != tgtEid
    p.sampleTargetEid = tgtEid
    wto_est_reset_samples(p)
  if p.sampleCount > 0
    let lastIdx = (p.sampleHead + WTO_MAX_VEL_SAMPLES - 1) % WTO_MAX_VEL_SAMPLES
    if (now - p.sampleAt[lastIdx]) < 0.05
      return
  let dst = p.sampleHead
  p.samplePos[dst] = tgtPos
  p.sampleAt[dst] = now
  p.sampleHead = (dst + 1) % WTO_MAX_VEL_SAMPLES
  p.sampleCount = min(p.sampleCount + 1, WTO_MAX_VEL_SAMPLES)

  // Find oldest still-fresh sample (<= 1.8 s old) to compute smoothed observed velocity.
  var oldIdx = dst
  var oldestAt = now
  for k in range(p.sampleCount)
    let idx = (dst + WTO_MAX_VEL_SAMPLES - k) % WTO_MAX_VEL_SAMPLES
    let t = p.sampleAt[idx]
    if (now - t) <= 1.8 && t < oldestAt
      oldestAt = t
      oldIdx = idx
  let span = now - oldestAt
  if span < WTO_AI_EST_MIN_SPAN_SEC
    p.estVel = float3(0.0, 0.0, 0.0)
    p.velQuality = 0.0
    return
  var vRaw = (tgtPos - p.samplePos[oldIdx]) / span
  let rawSpd = length(vRaw)
  if rawSpd > 34.0
    vRaw = vRaw * (34.0 / rawSpd)
  let vDiff = length(vRaw - p.estVel)
  if p.velQuality > 0.25 && vDiff > WTO_AI_EST_JUMP_RESET_MPS
    p.oppSeeded = false
    p.estVel = lerp(p.estVel, vRaw, 0.58)
    p.velQuality *= 0.35
    return
  p.estVel = p.velQuality <= 0.01 ? vRaw : lerp(p.estVel, vRaw, 0.38)
  let spanQ = clamp((span - WTO_AI_EST_MIN_SPAN_SEC) / max(0.1, WTO_AI_EST_STABLE_SPAN_SEC - WTO_AI_EST_MIN_SPAN_SEC), 0.0, 1.0)
  let steadyQ = clamp(1.0 - vDiff * 0.07, 0.35, 1.0)
  p.velQuality = spanQ * steadyQ

[never_inline]
def public wto_est_on_los_lost(now : float; selfEid : EntityId; var p : WtoPerceiveState&)
  wto_est_reset_samples(p)
  if !p.wasEngaging
    return
  p.wasEngaging = false
  if !p.targetEid || p.targetIsAir
    return
  p.watchPos = length_sq(p.visibleAimPt) > 1.0 ? p.visibleAimPt : (p.knownPos + float3(0.0, 1.4, 0.0))
  let seed = uint(selfEid) ^ (uint(p.targetEid) * 2654435761u) ^ uint(max(0.0, now * 100.0))
  let frac = wto_est_rand01(seed)
  let dur = lerp(WTO_AI_EST_WATCH_MIN_SEC, WTO_AI_EST_WATCH_MAX_SEC, frac)
  p.watchUntil = now + dur
  if WTO_AI_DIAG_TELEMETRY
    print("WTO_AI|WATCH|eid={uint(selfEid)}|tgt={uint(p.targetEid)}|dur={dur}\n")

[never_inline]
def public wto_est_compute_biased_lead(muzzlePos, myVel, aimBase : float3;
                                       var slot : WtoBotSlot&;
                                       var outLeadPt : float3&) : float
  assume p = slot.perceive
  let rawDelta = aimBase - muzzlePos
  let rawDist = length(rawDelta)
  let dragLoss = clamp(slot.fire.activeDragCx * 0.00011 * rawDist, 0.0, 0.28)
  let vEff = max(120.0, slot.fire.activeSpeedMps * (1.0 - dragLoss))

  // Lead uses ONLY our own visual velocity estimate, scaled by observation quality.
  let leadScale = p.sampleCount >= 2 ? clamp(0.35 + 0.65 * p.velQuality, 0.0, 1.0) : 0.0
  let usedVel = p.estVel * leadScale
  var leadPt = aimBase
  var tof = 0.0
  for _iter in range(2)
    tof = clamp(length(leadPt - muzzlePos) / vEff, 0.0, 3.5)
    leadPt = aimBase + usedVel * tof - myVel * (tof * 0.85)

  // Sample bounded natural bias ONCE per shooting opportunity (target + shot + state + 12m grid).
  let gx = uint(int(muzzlePos.x / 12.0) + 4096)
  let gz = uint(int(muzzlePos.z / 12.0) + 4096)
  let key = (uint(p.targetEid) ^ (uint(slot.fire.shotCount) * 2654435761u) ^
             (uint(slot.tactics.state) * 40503u) ^ (gx * 73856093u) ^ (gz * 19349663u))
  if !p.oppSeeded || p.oppKey != key
    p.oppKey = key
    p.oppSeeded = true
    let sBase = key ^ (uint(slot.eid) * 2246822519u)
    p.oppBiasU = (wto_est_rand01(sBase) + wto_est_rand01(sBase ^ 0x517cc1b7u)) - 1.0
    p.oppBiasV = (wto_est_rand01(sBase ^ 0x9e3779b9u) + wto_est_rand01(sBase ^ 0x85ebca6bu)) - 1.0

  // Error envelope shrinks naturally as observation quality converges.
  let tgtSpd = length(p.estVel)
  let leadSpread = tgtSpd * tof * WTO_AI_EST_LEAD_ERR_FRAC * (1.0 - 0.72 * p.velQuality)
  let distSpread = WTO_AI_EST_BASE_SIGMA_M * clamp(rawDist / 350.0, 0.25, 2.6) * (1.2 - 0.55 * p.velQuality)
  let latOff = clamp((leadSpread + distSpread) * p.oppBiasU, -WTO_AI_EST_MAX_BIAS_M, WTO_AI_EST_MAX_BIAS_M)
  let vertOff = clamp(distSpread * 0.65 * p.oppBiasV, -WTO_AI_EST_MAX_BIAS_M * 0.5, WTO_AI_EST_MAX_BIAS_M * 0.5)
  let toAimXZ = wto_xz_normalize(rawDelta, float3(1.0, 0.0, 0.0))
  let latAxis = float3(-toAimXZ.z, 0.0, toAimXZ.x)
  outLeadPt = leadPt + latAxis * latOff + float3(0.0, vertOff, 0.0)
  return rawDist
