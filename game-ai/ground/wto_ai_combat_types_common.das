// Zero-heap POD types for perception exposure, shell ballistics profiles, and fire control.
options indenting = 2
options no_global_heap = true
module wto_ai_combat_types_common shared

require ecs

let public WTO_MAX_EXPOSURE_TRACKS = 8
let public WTO_MAX_VEL_SAMPLES = 6
let public WTO_MAX_SHELL_PROFILES = 12

let public WTO_BLOCK_NONE = 0
let public WTO_BLOCK_TERRAIN = 1
let public WTO_BLOCK_OBJECT = 2
let public WTO_BLOCK_WRECK = 3
let public WTO_BLOCK_VEHICLE = 4
let public WTO_BLOCK_SMOKE = 5
let public WTO_BLOCK_FOLIAGE = 6

let public WTO_DENY_OK = 0
let public WTO_DENY_NO_TARGET = 1
let public WTO_DENY_NOT_READY = 2
let public WTO_DENY_SPEED = 3
let public WTO_DENY_LONG_WINDOW = 4
let public WTO_DENY_AIM_ERR = 5
let public WTO_DENY_SETTLE = 6
let public WTO_DENY_BUDGET = 7
let public WTO_DENY_MUZZLE_HARD = 8
let public WTO_DENY_ARC_HARD = 9
let public WTO_DENY_FRIENDLY = 10
let public WTO_DENY_MULTI_GUN = 11
let public WTO_DENY_TRAVERSE = 12

[safe_when_uninitialized]
struct public WtoShellProfile
  nameHash : uint = 0u
  speedMps : float = 880.0
  dragCx : float = 0.35
  massKg : float = 10.0
  caliberM : float = 0.09
  isSoftShell : bool = false
  isAntiArmor : bool = true

[safe_when_uninitialized]
struct public WtoPerceiveState
  targetEid : EntityId = INVALID_ENTITY_ID
  targetIsAir : bool = false
  hasClearLos : bool = false
  visiblePointCount : int = 0
  goodLosSec : float = 0.0
  visibleAimPt : float3 = float3(0.0, 0.0, 0.0)
  knownPos : float3 = float3(0.0, 0.0, 0.0)
  estVel : float3 = float3(0.0, 0.0, 0.0)
  velQuality : float = 0.0
  sampleTargetEid : EntityId = INVALID_ENTITY_ID
  sampleCount : int = 0
  sampleHead : int = 0
  samplePos : float3[6]
  sampleAt : float[6]
  wasEngaging : bool = false
  watchPos : float3 = float3(0.0, 0.0, 0.0)
  watchUntil : float = -100.0
  oppKey : uint = 0u
  oppBiasU : float = 0.0
  oppBiasV : float = 0.0
  oppSeeded : bool = false
  lastSeenAt : float = -100.0
  lockedEid : EntityId = INVALID_ENTITY_ID
  lockedUntil : float = -100.0
  alertYawRad : float = 0.0
  alertUntil : float = -100.0
  lastDamagedAt : float = -100.0
  lastHitYawRad : float = 0.0
  lastOffenderEid : EntityId = INVALID_ENTITY_ID
  lastRadioSentAt : float = -100.0
  expEids : EntityId[8]
  expScore : float[8]
  expGoodLosSec : float[8]

[safe_when_uninitialized]
struct public WtoGunTraverse
  known : bool = false
  yaw : float2 = float2(0.0, 0.0)
  pitch : float2 = float2(1.0, 0.0)
  hasPitchTable : bool = false
  pitchSector : float4 = float4(1.0, 0.0, 1.0, 0.0)

[safe_when_uninitialized]
struct public WtoFireState
  turretNo : int = -1
  traverseTurretNo : int = -1
  traverse : WtoGunTraverse = WtoGunTraverse()
  hullAimTarget : EntityId = INVALID_ENTITY_ID
  hullAimDir : float3 = float3(0.0, 0.0, 0.0)
  gunReady : bool = false
  reloading : bool = false
  gunDamaged : bool = false
  loadedBulletIdx : int = -1
  activeSpeedMps : float = 880.0
  activeDragCx : float = 0.35
  activeMassKg : float = 10.0
  activeCaliberM : float = 0.09
  pitchBlocked : bool = false
  pitchClampSec : float = 0.0
  curYawDeg : float = 0.0
  curPitchDeg : float = 0.0
  prevPitchDeg : float = 0.0
  servoInit : bool = false
  aimTargetEid : EntityId = INVALID_ENTITY_ID
  prevAimOffset : float3 = float3(0.0, 0.0, 0.0)
  prevAimAt : float = -100.0
  aimDriftDegSec : float = 0.0
  settleHoldSec : float = 0.0
  lastAligned : bool = false
  lastAimErrDeg : float = 0.0
  lastShotAt : float = -100.0
  prevLoadedAmmo : int = -1
  pendingShotConfirm : bool = false
  pendingShotAt : float = -100.0
  lastDenyReason : int = 0
  lastDenyBlock : int = 0
  lastDenyLogAt : float = -100.0
  shotCount : int = 0
  shotErrSumDeg : float = 0.0
  maxShotErrDeg : float = 0.0
