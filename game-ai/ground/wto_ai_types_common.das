// Shared zero-heap POD data structures and domain constants for WTOffline's ground AI pipeline.
options indenting = 2
options no_global_heap = true
module wto_ai_types_common shared

require ecs
require %appGame.wtoai.wto_ai_order_common
require %appGame.wtoai.wto_ai_combat_types_common

let public WTO_MAX_BOTS = 64
let public WTO_MAX_UNITS = 96
let public WTO_MAX_WRECKS = 64
let public WTO_MAX_CAPS = 8
let public WTO_MAX_PATH_PTS = 32
let public WTO_MAX_DEATHS = 32
let public WTO_MAX_JAMS = 24
let public WTO_MAX_RADIO = 24

let public WTO_ROLE_MEDIUM = 0
let public WTO_ROLE_LIGHT = 1
let public WTO_ROLE_HEAVY = 2
let public WTO_ROLE_TD = 3
let public WTO_ROLE_SPAA = 4

let public WTO_STATE_MARCH = 0
let public WTO_STATE_RUN_AND_GUN = 1
let public WTO_STATE_PREAIM = 2
let public WTO_STATE_SHORT_HALT = 3
let public WTO_STATE_RETREAT_COVER = 4
let public WTO_STATE_COVER_RELOAD = 5
let public WTO_STATE_RELOAD_ADVANCE = 6
let public WTO_STATE_HULL_ANGLE = 7
let public WTO_STATE_REPOSITION = 8
let public WTO_STATE_DISABLED = 9
let public WTO_STATE_DISPERSE = 10
let public WTO_STATE_RIDGE_WITHDRAW = 11

let public WTO_DRIVE_HALT = 0
let public WTO_DRIVE_CRUISE = 1
let public WTO_DRIVE_PIVOT = 2
let public WTO_DRIVE_REVERSE = 3

[safe_when_uninitialized]
struct public WtoVehicleSpec
  ready : bool = false
  role : int = 0
  hasVertStab : bool = false
  isLimitedTraverse : bool = false
  yawLimitDeg : float = 180.0
  minPitchDeg : float = -8.0
  maxPitchDeg : float = 22.0
  turretYawSpd : float = 24.0
  turretPitchSpd : float = 8.0
  muzzleSpeedMps : float = 880.0
  shellDragCx : float = 0.35
  shellMassKg : float = 10.0
  shellCaliberM : float = 0.09
  shellCount : int = 0
  shells : WtoShellProfile[12]
  isAutocannonBelt : bool = false
  isPureLauncher : bool = false
  halfLen : float = 3.4
  halfWid : float = 1.75
  isTracked : bool = true
  canPivot : bool = false
  vMaxFwd : float = 13.5
  vMaxRev : float = 3.2

[safe_when_uninitialized]
struct public WtoUnitSnap
  eid : EntityId = INVALID_ENTITY_ID
  army : int = 0
  pos : float3 = float3(0.0, 0.0, 0.0)
  vel : float3 = float3(0.0, 0.0, 0.0)
  hullFwd : float3 = float3(1.0, 0.0, 0.0)
  halfLen : float = 3.4
  halfWid : float = 1.75
  engineRpm : float = 0.0
  isAlive : bool = false
  isGround : bool = false
  isAir : bool = false
  isLightTag : bool = false
  isShooting : bool = false
  isBurn : bool = false
  isHuman : bool = false

[safe_when_uninitialized]
struct public WtoWreckSnap
  eid : EntityId = INVALID_ENTITY_ID
  pos : float3 = float3(0.0, 0.0, 0.0)
  halfLen : float = 3.4
  halfWid : float = 1.75

[safe_when_uninitialized]
struct public WtoCapSnap
  zoneId : int = -1
  center : float3 = float3(0.0, 0.0, 0.0)
  radius : float = 25.0
  ownerArmy : int = 0
  progress : float = 0.0
  contested : bool = false

[safe_when_uninitialized]
struct public WtoDeathEvent
  pos : float3 = float3(0.0, 0.0, 0.0)
  army : int = 0
  at : float = -100.0

[safe_when_uninitialized]
struct public WtoJamZone
  pos : float3 = float3(0.0, 0.0, 0.0)
  untilAt : float = -100.0
  hits : int = 0

[safe_when_uninitialized]
struct public WtoRadioSpot
  pos : float3 = float3(0.0, 0.0, 0.0)
  army : int = 0
  targetEid : EntityId = INVALID_ENTITY_ID
  untilAt : float = -100.0

[safe_when_uninitialized]
struct public WtoWorldSnap
  valid : bool = false
  time : float = 0.0
  matchStartAt : float = -100.0
  unitCount : int = 0
  units : WtoUnitSnap[96]
  wreckCount : int = 0
  wrecks : WtoWreckSnap[64]
  deadIdCursor : int = 0
  recordedDeadEids : EntityId[64]
  battleMode : int = 0
  zoneVersion : int = 0
  capCount : int = 0
  caps : WtoCapSnap[8]
  nextCapRefreshAt : float = -100.0
  battleCenter : float3 = float3(0.0, 0.0, 0.0)
  battleRadius : float = 0.0
  teamSpawnFromPoints : bool[3]
  teamSpawnValid : bool[3]
  teamSpawnCenter : float3[3]
  deathCursor : int = 0
  deaths : WtoDeathEvent[32]
  jamCursor : int = 0
  jams : WtoJamZone[24]
  radioCursor : int = 0
  radioSpots : WtoRadioSpot[24]

[safe_when_uninitialized]
struct public WtoCrowdInfo
  nearestAllyEid : EntityId = INVALID_ENTITY_ID
  nearestAllyDistM : float = 999.0
  nearPersonalCount : int = 0
  clusterAllyCount : int = 0
  repulseDirXZ : float3 = float3(0.0, 0.0, 0.0)
  isCrowded : bool = false

[safe_when_uninitialized]
struct public WtoCrowdSummary
  crowdedBotCount : int = 0
  maxClusterSize : int = 1
  minPairDistM : float = 999.0
  disperseEvents : int = 0

[safe_when_uninitialized]
struct public WtoTacticsState
  state : int = 0
  stateEnteredAt : float = -100.0
  moveGoal : float3 = float3(0.0, 0.0, 0.0)
  desiredSpeedMps : float = 10.0
  movingShotBlockedSince : float = -100.0
  haltEnterAt : float = -100.0
  haltStartShots : int = 0
  shortHaltCooldownUntil : float = -100.0
  immobilized : bool = false
  lastCoverPos : float3 = float3(0.0, 0.0, 0.0)
  lastCoverValid : bool = false
  lastCoverAt : float = -100.0
  retreatTarget : float3 = float3(0.0, 0.0, 0.0)
  retreatUntil : float = -100.0
  retreatReverse : bool = false
  hullAngleDir : float3 = float3(1.0, 0.0, 0.0)
  repositionGoal : float3 = float3(0.0, 0.0, 0.0)
  repositionOrigin : float3 = float3(0.0, 0.0, 0.0)
  repositionActive : bool = false
  engageTargetEid : EntityId = INVALID_ENTITY_ID
  engageShotsNoEffect : int = 0
  engageNoShotHalts : int = 0
  engageTotalHaltSec : float = 0.0
  lastEffectAt : float = -100.0
  repairCoverGoal : float3 = float3(0.0, 0.0, 0.0)
  repairCoverValid : bool = false
  spaaYieldAir : bool = false
  onExposedRidge : bool = false
  ridgeEnterAt : float = -100.0
  ridgeShotsStart : int = 0
  withdrawAnchor : float3 = float3(0.0, 0.0, 0.0)
  withdrawUntil : float = -100.0
  disperseGoal : float3 = float3(0.0, 0.0, 0.0)
  disperseUntil : float = -100.0

[safe_when_uninitialized]
struct public WtoRouteState
  corridor : float3[32]
  corridorLen : int = 0
  corridorIdx : int = 0
  corridorGoal : float3 = float3(0.0, 0.0, 0.0)
  nextReplanAt : float = -100.0
  nextShortcutAt : float = -100.0
  wingInit : bool = false
  wingSign : int = 0
  laneOffsetM : float = 0.0
  wingCapIdx : int = -2
  wingRelayPos : float3 = float3(0.0, 0.0, 0.0)
  wingRelayValid : bool = false
  shortcutPos : float3 = float3(0.0, 0.0, 0.0)
  shortcutValid : bool = false
  detourPos : float3 = float3(0.0, 0.0, 0.0)
  detourValid : bool = false
  detourUntil : float = -100.0
  detourCount : int = 0
  lastStartOk : bool = false
  lastGoalOk : bool = false

[safe_when_uninitialized]
struct public WtoNavState
  steerDir : float3 = float3(1.0, 0.0, 0.0)
  frontClearM : float = 30.0
  rearClearM : float = 16.0
  cliffAhead : bool = false
  stuckOrigin : float3 = float3(0.0, 0.0, 0.0)
  stuckCheckAt : float = -100.0
  reverseAnchor : float3 = float3(0.0, 0.0, 0.0)
  reverseUntil : float = -100.0
  reverseCount : int = 0
  ridgeWithdrawEvents : int = 0

[safe_when_uninitialized]
struct public WtoDriveCmd
  valid : bool = false
  mode : int = 0
  targetPos : float3 = float3(0.0, 0.0, 0.0)
  desiredDir : float3 = float3(1.0, 0.0, 0.0)
  speedMps : float = 0.0
  frontClearM : float = 30.0
  rearClearM : float = 16.0

[safe_when_uninitialized]
struct public WtoDriveState
  routeBOwned : bool = false
  routeAFallback : bool = false
  failLogged : bool = false
  nextControlRequestAt : float = -1.0
  deadEchoSec : float = 0.0
  prevYaw : float = 0.0
  prevYawAt : float = -100.0
  omegaYawRad : float = 0.0
  prevThr : float = 0.0
  prevStr : float = 0.0
  lastVFwd : float = 0.0

[safe_when_uninitialized]
struct public WtoBotSlot
  used : bool = false
  eid : EntityId = INVALID_ENTITY_ID
  army : int = 0
  lastSeenAt : float = -100.0
  prepared : bool = false
  nextTacticsAt : float = -100.0
  nextNavAt : float = -100.0
  spec : WtoVehicleSpec = WtoVehicleSpec()
  crowd : WtoCrowdInfo = WtoCrowdInfo()
  order : WtoTaskOrder = WtoTaskOrder()
  perceive : WtoPerceiveState = WtoPerceiveState()
  tactics : WtoTacticsState = WtoTacticsState()
  route : WtoRouteState = WtoRouteState()
  nav : WtoNavState = WtoNavState()
  driveCmd : WtoDriveCmd = WtoDriveCmd()
  drive : WtoDriveState = WtoDriveState()
  fire : WtoFireState = WtoFireState()
