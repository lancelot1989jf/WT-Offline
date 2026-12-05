// Shared speed limit for the movement command and the shot permission check.
options indenting = 2
options no_global_heap = true
module wto_ai_fire_speed_common shared

require math
require %appGame.wtoai.wto_ai_config_common

def public wto_fire_speed_limit_mps(distXZ, maxFwdMps : float) : float
  let stop = WTO_AI_FC_STOP_SPEED_MAX_MPS
  if distXZ > WTO_AI_FC_MID_RANGE_M
    return stop
  let close = max(stop, min(maxFwdMps, WTO_AI_FC_CLOSE_MAX_MPS))
  let mid = clamp(min(maxFwdMps * WTO_AI_FC_MID_SLOW_RATIO, WTO_AI_FC_MID_SLOW_MAX_MPS), stop, close)
  if distXZ <= WTO_AI_FC_CLOSE_RANGE_M
    let pointBlank = max(close, min(maxFwdMps, WTO_AI_FC_POINT_BLANK_MAX_MPS))
    return lerp(pointBlank, close, distXZ / WTO_AI_FC_CLOSE_RANGE_M)
  let frac = (distXZ - WTO_AI_FC_CLOSE_RANGE_M) / (WTO_AI_FC_MID_RANGE_M - WTO_AI_FC_CLOSE_RANGE_M)
  return lerp(close, mid, frac)
