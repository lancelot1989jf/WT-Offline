// Task order contract between the team commander and per-bot hull behavior.
// Every per-bot decision reads `WtoTaskOrder` rather than guessing team intent.
options indenting = 2
options no_global_heap = true
module wto_ai_order_common shared

let public WTO_MODE_UNKNOWN = 0
let public WTO_MODE_BTTL = 1
let public WTO_MODE_CONQ = 2
let public WTO_MODE_DOM = 3

let public WTO_CMD_ASSAULT = 0
let public WTO_CMD_FLANK = 1
let public WTO_CMD_OVERWATCH = 2
let public WTO_CMD_DEFEND = 3
let public WTO_CMD_RESERVE = 4
let public WTO_CMD_SPAA = 5

let public WTO_URGENCY_LOW = 0
let public WTO_URGENCY_MED = 1
let public WTO_URGENCY_HIGH = 2

[safe_when_uninitialized]
struct public WtoTaskOrder
  valid : bool = false
  role : int = 0
  capIndex : int = -1
  laneId : int = 0
  goalPos : float3 = float3(0.0, 0.0, 0.0)
  routeRelayValid : bool = false
  routeRelayPos : float3 = float3(0.0, 0.0, 0.0)
  rallyHold : bool = false
  urgency : int = 1
  maxStopRangeM : float = 800.0
  assignedAt : float = -100.0
  expiresAt : float = -100.0
  cautious : bool = false
  overwatchOutside : bool = false
  spaaAnchorValid : bool = false
  spaaAnchorPos : float3 = float3(0.0, 0.0, 0.0)
  spaaRelocateAt : float = -100.0

[never_inline]
def public wto_order_is_offensive(role : int) : bool
  return role == WTO_CMD_ASSAULT || role == WTO_CMD_FLANK

[never_inline]
def public wto_order_max_stop_range(role, urgency : int; maxEngageRangeM : float) : float
  if role == WTO_CMD_ASSAULT || role == WTO_CMD_FLANK
    return 300.0
  if role == WTO_CMD_OVERWATCH
    return maxEngageRangeM
  if role == WTO_CMD_DEFEND
    return urgency == WTO_URGENCY_HIGH ? 300.0 : maxEngageRangeM
  if role == WTO_CMD_RESERVE
    return 800.0
  return 300.0
