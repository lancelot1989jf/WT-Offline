/**
 * Ground AI configuration contract shared between `@wto/server` tuning and `@wto/patcher`
 * build-time daScript constant compilation (`game/wtoai/wto_ai_config_common.das`).
 */

/**
 * Which parts of the ground AI replace stock behavior. Each mode is a complete combination:
 * - `stock`: stock tankBot moves, aims and fires; no scripts are packed.
 * - `fire`: stock movement and destinations; custom perception and fire permission.
 * - `drive`: custom team orders and driving; stock aiming and firing (debugging).
 * - `full`: every custom layer.
 */
export const GROUND_AI_MODES = ['stock', 'fire', 'drive', 'full'] as const;
export type GroundAiMode = (typeof GROUND_AI_MODES)[number];
export const GROUND_AI_DRIVE_MODES = ['vehicle_phys', 'movesys'] as const;
export type GroundAiDriveMode = (typeof GROUND_AI_DRIVE_MODES)[number];

export interface GroundAiLoadoutConfig {
  readonly lowReadyRackThreshold: number;
  readonly topUpAmmoCount: number;
  readonly primaryAmmoPct: number;
  readonly secondaryMinRounds: number;
  readonly penetrationCompareDistM: number;
}

export interface GroundAiConfig {
  readonly mode: GroundAiMode;
  readonly loadout: GroundAiLoadoutConfig;
  readonly cadence: {
    readonly maxBots: number;
    readonly macroTickSec: number;
    readonly tacticsTickSec: number;
    readonly navTickSec: number;
  };
  readonly commander: {
    readonly rebalanceSec: number;
    readonly roleHoldSec: number;
    readonly bttlAssaultPct: number;
    readonly bttlFlankPct: number;
    readonly bttlOverwatchPct: number;
    readonly conqAssaultPct: number;
    readonly conqFlankPct: number;
    readonly conqHoldDefendPct: number;
    readonly conqHoldOverwatchPct: number;
    readonly domAssaultPct: number;
    readonly domMaxDefendersPerCap: number;
    readonly overwatchStandOffM: number;
    readonly flankStandOffM: number;
    readonly spaaFollowOffsetM: number;
    readonly flankMaxLengthRatio: number;
    readonly flankMinSeparationM: number;
    readonly rallyProgressFrac: number;
    readonly rallyWaitSec: number;
    readonly rallyMinFrac: number;
    readonly rallyRadiusM: number;
    readonly recallSafeHoldSec: number;
  };
  readonly macro: {
    readonly openingSplitSec: number;
    readonly capMaxInsiders: number;
    readonly recaptureMinBots: number;
    readonly recaptureMaxBots: number;
    readonly capStickyBonusM: number;
    readonly deathZoneRadiusM: number;
    readonly deathZoneTtlSec: number;
    readonly deathZoneMinKills: number;
    readonly spaaRearOffsetM: number;
    readonly spaaRelocateSec: number;
    readonly enemySpawnAvoidM: number;
  };
  readonly crowd: {
    readonly personalSpaceM: number;
    readonly clusterRadiusM: number;
    readonly clusterMaxAllies: number;
    readonly disperseStepM: number;
    readonly disperseHoldSec: number;
  };
  readonly terrain: {
    readonly maxClimbSlopeDeg: number;
    readonly maxDropSlopeDeg: number;
    readonly maxWaterDepthM: number;
    readonly collisionMarginM: number;
    readonly crestLookaheadM: number;
    readonly ridgeMaxDwellSec: number;
    readonly ridgeMaxShots: number;
  };
  readonly navigation: {
    readonly driveMode: GroundAiDriveMode;
    readonly maxPhysBots: number;
    readonly steerSign: 1 | -1;
    readonly deadEchoSec: number;
    readonly controlTimeoutSec: number;
    readonly cornerBrakeAccel: number;
    readonly movingFireSpeedRampMps: number;
    readonly pivotAngleDeg: number;
    readonly stuckWindowSec: number;
    readonly stuckMinMoveM: number;
    readonly unstickReverseSec: number;
    readonly tacticalReverseDistM: number;
    readonly tacticalReverseMaxSec: number;
  };
  readonly perception: {
    readonly foliageTransparency: number;
    readonly nearSpotRangeM: number;
    readonly firingSpotRangeM: number;
    readonly fastSpotSec: number;
    readonly normalSpotSec: number;
    readonly farSpotSec: number;
    readonly decayPerSec: number;
    readonly frontConeHalfDeg: number;
    readonly peripheralCloseM: number;
  };
  readonly stateMachine: {
    readonly preaimAngleDeg: number;
    readonly movingShotWaitSec: number;
    readonly shortHaltMaxSec: number;
    readonly shortHaltCooldownSec: number;
    readonly turnLaunchSpeedMps: number;
    readonly coverMinDistM: number;
    readonly coverMaxDistM: number;
    readonly coverRetreatBudgetSec: number;
    readonly reloadAdvanceAngleDeg: number;
    readonly hullAngleTriggerDeg: number;
    readonly hullAngleTargetDeg: number;
    readonly maxTotalHaltSec: number;
    readonly stalemateMissShots: number;
    readonly stalemateNoShotHalts: number;
    readonly repositionMinMoveM: number;
    readonly repositionStepM: number;
    readonly repairSafeEnemyDistM: number;
  };
  readonly tactics: {
    readonly visionRangeM: number;
    readonly visionFovDeg: number;
    readonly peripheralRangeM: number;
    readonly engineAudioRangeM: number;
    readonly shotAudioRangeM: number;
    readonly radioShareRangeM: number;
    readonly memoryTtlSec: number;
    readonly targetStickinessSec: number;
    readonly peekCooldownSec: number;
  };
  readonly estimation: {
    readonly watchMinSec: number;
    readonly watchMaxSec: number;
    readonly velSampleMinSpanSec: number;
    readonly velStableSpanSec: number;
    readonly velJumpResetMps: number;
    readonly baseAimSigmaM: number;
    readonly leadErrorFrac: number;
    readonly maxBiasM: number;
  };
  readonly fireControl: {
    readonly maxEngageRangeM: number;
    readonly closeRangeM: number;
    readonly midRangeM: number;
    readonly longRangeM: number;
    readonly midSlowSpeedRatio: number;
    readonly midSlowMaxMps: number;
    readonly closeRangeMaxSpeedKmh: number;
    readonly pointBlankMaxSpeedKmh: number;
    readonly stopSpeedMaxMps: number;
    readonly longRangeWindowSec: number;
    readonly baseAlignDeg: number;
    readonly closeHitRadiusM: number;
    readonly barrelSettleDegSec: number;
    readonly closeSettleHoldSec: number;
    readonly settleHoldSec: number;
    readonly unstabilizedStopSpeedMps: number;
    readonly stabilizedCreepSpeedMps: number;
    readonly friendlyCorridorM: number;
    readonly ballisticStepMaxM: number;
    readonly ballisticSweepRadiusM: number;
    readonly maxPreFireChecksPerTick: number;
  };
  readonly diagnostics: {
    readonly telemetry: boolean;
    readonly telemetryIntervalSec: number;
  };
}

export function isGroundAiActive(config: GroundAiConfig | undefined): boolean {
  return config !== undefined && config.mode !== 'stock';
}

/** True when custom team orders and driving replace stock movement. */
export function groundAiOwnsMovement(config: GroundAiConfig): boolean {
  return config.mode === 'drive' || config.mode === 'full';
}

/** True when custom perception and fire permission replace stock aiming and firing. */
export function groundAiOwnsFire(config: GroundAiConfig): boolean {
  return config.mode === 'fire' || config.mode === 'full';
}

type DasEntry = readonly [name: string, kind: 'bool' | 'int' | 'float' | 'string', value: boolean | number | string];

export function compileGroundAiConfigDas(config: GroundAiConfig): string {
  const entries = collectConfigEntries(config);
  const lines = [
    '// Auto-generated from tuning/ground-ai.jsonc during game copy build. Do not edit by hand.',
    'options indenting = 2',
    'options no_global_heap = true',
    'module wto_ai_config_common shared',
    '',
  ];
  for (const [name, kind, value] of entries) {
    lines.push(`let public ${name} : ${kind} = ${formatDasLiteral(name, kind, value)}`);
  }
  lines.push('');
  return lines.join('\n');
}

function collectConfigEntries(c: GroundAiConfig): readonly DasEntry[] {
  const movement = groundAiOwnsMovement(c);
  const fire = groundAiOwnsFire(c);
  return [
    ['WTO_AI_ENABLED', 'bool', isGroundAiActive(c)],
    ['WTO_AI_LAYER_MACRO', 'bool', movement],
    // Perception runs inside the tactics layer, so every custom mode keeps it on.
    ['WTO_AI_LAYER_TACTICS', 'bool', movement || fire],
    ['WTO_AI_LAYER_NAVIGATION', 'bool', movement],
    ['WTO_AI_LAYER_FIRE_CONTROL', 'bool', fire],
    ['WTO_AI_MAX_TRACKED_BOTS', 'int', c.cadence.maxBots],
    ['WTO_AI_MACRO_TICK_SEC', 'float', c.cadence.macroTickSec],
    ['WTO_AI_TACTICS_TICK_SEC', 'float', c.cadence.tacticsTickSec],
    ['WTO_AI_NAV_TICK_SEC', 'float', c.cadence.navTickSec],
    ['WTO_AI_CMD_REBALANCE_SEC', 'float', c.commander.rebalanceSec],
    ['WTO_AI_CMD_ROLE_HOLD_SEC', 'float', c.commander.roleHoldSec],
    ['WTO_AI_CMD_BTTL_ASSAULT_PCT', 'int', c.commander.bttlAssaultPct],
    ['WTO_AI_CMD_BTTL_FLANK_PCT', 'int', c.commander.bttlFlankPct],
    ['WTO_AI_CMD_BTTL_OVERWATCH_PCT', 'int', c.commander.bttlOverwatchPct],
    ['WTO_AI_CMD_CONQ_ASSAULT_PCT', 'int', c.commander.conqAssaultPct],
    ['WTO_AI_CMD_CONQ_FLANK_PCT', 'int', c.commander.conqFlankPct],
    ['WTO_AI_CMD_CONQ_HOLD_DEFEND_PCT', 'int', c.commander.conqHoldDefendPct],
    ['WTO_AI_CMD_CONQ_HOLD_OVERWATCH_PCT', 'int', c.commander.conqHoldOverwatchPct],
    ['WTO_AI_CMD_DOM_ASSAULT_PCT', 'int', c.commander.domAssaultPct],
    ['WTO_AI_CMD_DOM_MAX_DEFENDERS', 'int', c.commander.domMaxDefendersPerCap],
    ['WTO_AI_CMD_OVERWATCH_STANDOFF_M', 'float', c.commander.overwatchStandOffM],
    ['WTO_AI_CMD_FLANK_STANDOFF_M', 'float', c.commander.flankStandOffM],
    ['WTO_AI_CMD_SPAA_FOLLOW_OFFSET_M', 'float', c.commander.spaaFollowOffsetM],
    ['WTO_AI_CMD_FLANK_MAX_RATIO', 'float', c.commander.flankMaxLengthRatio],
    ['WTO_AI_CMD_FLANK_MIN_SEP_M', 'float', c.commander.flankMinSeparationM],
    ['WTO_AI_CMD_RALLY_PROG_FRAC', 'float', c.commander.rallyProgressFrac],
    ['WTO_AI_CMD_RALLY_WAIT_SEC', 'float', c.commander.rallyWaitSec],
    ['WTO_AI_CMD_RALLY_MIN_FRAC', 'float', c.commander.rallyMinFrac],
    ['WTO_AI_CMD_RALLY_RADIUS_M', 'float', c.commander.rallyRadiusM],
    ['WTO_AI_CMD_RECALL_SAFE_SEC', 'float', c.commander.recallSafeHoldSec],
    ['WTO_AI_MACRO_OPENING_SPLIT_SEC', 'float', c.macro.openingSplitSec],
    ['WTO_AI_MACRO_CAP_MAX_INSIDERS', 'int', c.macro.capMaxInsiders],
    ['WTO_AI_MACRO_RECAP_MIN_BOTS', 'int', c.macro.recaptureMinBots],
    ['WTO_AI_MACRO_RECAP_MAX_BOTS', 'int', c.macro.recaptureMaxBots],
    ['WTO_AI_MACRO_CAP_STICKY_BONUS_M', 'float', c.macro.capStickyBonusM],
    ['WTO_AI_MACRO_DEATH_ZONE_RAD_M', 'float', c.macro.deathZoneRadiusM],
    ['WTO_AI_MACRO_DEATH_ZONE_TTL_SEC', 'float', c.macro.deathZoneTtlSec],
    ['WTO_AI_MACRO_DEATH_ZONE_MIN_KILLS', 'int', c.macro.deathZoneMinKills],
    ['WTO_AI_MACRO_SPAA_REAR_OFFSET_M', 'float', c.macro.spaaRearOffsetM],
    ['WTO_AI_MACRO_SPAA_RELOCATE_SEC', 'float', c.macro.spaaRelocateSec],
    ['WTO_AI_MACRO_ENEMY_SPAWN_AVOID_M', 'float', c.macro.enemySpawnAvoidM],
    ['WTO_AI_CROWD_PERSONAL_SPACE_M', 'float', c.crowd.personalSpaceM],
    ['WTO_AI_CROWD_CLUSTER_RADIUS_M', 'float', c.crowd.clusterRadiusM],
    ['WTO_AI_CROWD_CLUSTER_MAX_ALLIES', 'int', c.crowd.clusterMaxAllies],
    ['WTO_AI_CROWD_DISPERSE_STEP_M', 'float', c.crowd.disperseStepM],
    ['WTO_AI_CROWD_DISPERSE_HOLD_SEC', 'float', c.crowd.disperseHoldSec],
    ['WTO_AI_TERRAIN_MAX_CLIMB_DEG', 'float', c.terrain.maxClimbSlopeDeg],
    ['WTO_AI_TERRAIN_MAX_DROP_DEG', 'float', c.terrain.maxDropSlopeDeg],
    ['WTO_AI_TERRAIN_MAX_WATER_M', 'float', c.terrain.maxWaterDepthM],
    ['WTO_AI_TERRAIN_MARGIN_M', 'float', c.terrain.collisionMarginM],
    ['WTO_AI_TERRAIN_CREST_LOOKAHEAD_M', 'float', c.terrain.crestLookaheadM],
    ['WTO_AI_TERRAIN_RIDGE_MAX_DWELL_SEC', 'float', c.terrain.ridgeMaxDwellSec],
    ['WTO_AI_TERRAIN_RIDGE_MAX_SHOTS', 'int', c.terrain.ridgeMaxShots],
    ['WTO_AI_NAV_DRIVE_MODE', 'string', c.navigation.driveMode],
    ['WTO_AI_NAV_MAX_PHYS_BOTS', 'int', c.navigation.maxPhysBots],
    ['WTO_AI_NAV_STEER_SIGN', 'float', c.navigation.steerSign],
    ['WTO_AI_NAV_DEAD_ECHO_SEC', 'float', c.navigation.deadEchoSec],
    ['WTO_AI_NAV_CONTROL_TIMEOUT_SEC', 'float', c.navigation.controlTimeoutSec],
    ['WTO_AI_NAV_CORNER_BRAKE_ACCEL', 'float', c.navigation.cornerBrakeAccel],
    ['WTO_AI_NAV_MOVING_FIRE_SPEED_RAMP_MPS', 'float', c.navigation.movingFireSpeedRampMps],
    ['WTO_AI_NAV_PIVOT_ANGLE_DEG', 'float', c.navigation.pivotAngleDeg],
    ['WTO_AI_NAV_STUCK_WINDOW_SEC', 'float', c.navigation.stuckWindowSec],
    ['WTO_AI_NAV_STUCK_MIN_MOVE_M', 'float', c.navigation.stuckMinMoveM],
    ['WTO_AI_NAV_UNSTICK_REV_SEC', 'float', c.navigation.unstickReverseSec],
    ['WTO_AI_NAV_TAC_REV_DIST_M', 'float', c.navigation.tacticalReverseDistM],
    ['WTO_AI_NAV_TAC_REV_MAX_SEC', 'float', c.navigation.tacticalReverseMaxSec],
    ['WTO_AI_PERC_FOLIAGE_TRANS', 'float', c.perception.foliageTransparency],
    ['WTO_AI_PERC_NEAR_SPOT_M', 'float', c.perception.nearSpotRangeM],
    ['WTO_AI_PERC_FIRING_SPOT_M', 'float', c.perception.firingSpotRangeM],
    ['WTO_AI_PERC_FAST_SPOT_SEC', 'float', c.perception.fastSpotSec],
    ['WTO_AI_PERC_NORMAL_SPOT_SEC', 'float', c.perception.normalSpotSec],
    ['WTO_AI_PERC_FAR_SPOT_SEC', 'float', c.perception.farSpotSec],
    ['WTO_AI_PERC_DECAY_PER_SEC', 'float', c.perception.decayPerSec],
    ['WTO_AI_PERC_FRONT_CONE_DEG', 'float', c.perception.frontConeHalfDeg],
    ['WTO_AI_PERC_PERIPH_CLOSE_M', 'float', c.perception.peripheralCloseM],
    ['WTO_AI_SM_PREAIM_DEG', 'float', c.stateMachine.preaimAngleDeg],
    ['WTO_AI_SM_MOVING_SHOT_WAIT_SEC', 'float', c.stateMachine.movingShotWaitSec],
    ['WTO_AI_SM_SHORT_HALT_MAX_SEC', 'float', c.stateMachine.shortHaltMaxSec],
    ['WTO_AI_SM_SHORT_HALT_COOLDOWN_SEC', 'float', c.stateMachine.shortHaltCooldownSec],
    ['WTO_AI_SM_TURN_LAUNCH_MPS', 'float', c.stateMachine.turnLaunchSpeedMps],
    ['WTO_AI_SM_COVER_MIN_DIST_M', 'float', c.stateMachine.coverMinDistM],
    ['WTO_AI_SM_COVER_MAX_DIST_M', 'float', c.stateMachine.coverMaxDistM],
    ['WTO_AI_SM_COVER_RETREAT_SEC', 'float', c.stateMachine.coverRetreatBudgetSec],
    ['WTO_AI_SM_RELOAD_ADV_DEG', 'float', c.stateMachine.reloadAdvanceAngleDeg],
    ['WTO_AI_SM_HULL_ANGLE_TRIG_DEG', 'float', c.stateMachine.hullAngleTriggerDeg],
    ['WTO_AI_SM_HULL_ANGLE_TGT_DEG', 'float', c.stateMachine.hullAngleTargetDeg],
    ['WTO_AI_SM_MAX_TOTAL_HALT_SEC', 'float', c.stateMachine.maxTotalHaltSec],
    ['WTO_AI_SM_STALE_MISS_SHOTS', 'int', c.stateMachine.stalemateMissShots],
    ['WTO_AI_SM_STALE_NOSHOT_HALTS', 'int', c.stateMachine.stalemateNoShotHalts],
    ['WTO_AI_SM_REPOS_MIN_MOVE_M', 'float', c.stateMachine.repositionMinMoveM],
    ['WTO_AI_SM_REPOS_STEP_M', 'float', c.stateMachine.repositionStepM],
    ['WTO_AI_SM_REPAIR_SAFE_DIST_M', 'float', c.stateMachine.repairSafeEnemyDistM],
    ['WTO_AI_TACTICS_VISION_RANGE_M', 'float', c.tactics.visionRangeM],
    ['WTO_AI_TACTICS_VISION_FOV_DEG', 'float', c.tactics.visionFovDeg],
    ['WTO_AI_TACTICS_PERIPHERAL_RANGE_M', 'float', c.tactics.peripheralRangeM],
    ['WTO_AI_TACTICS_ENGINE_AUDIO_M', 'float', c.tactics.engineAudioRangeM],
    ['WTO_AI_TACTICS_SHOT_AUDIO_M', 'float', c.tactics.shotAudioRangeM],
    ['WTO_AI_TACTICS_RADIO_SHARE_M', 'float', c.tactics.radioShareRangeM],
    ['WTO_AI_TACTICS_MEMORY_TTL_SEC', 'float', c.tactics.memoryTtlSec],
    ['WTO_AI_TACTICS_STICKY_SEC', 'float', c.tactics.targetStickinessSec],
    ['WTO_AI_TACTICS_PEEK_COOLDOWN_SEC', 'float', c.tactics.peekCooldownSec],
    ['WTO_AI_EST_WATCH_MIN_SEC', 'float', c.estimation.watchMinSec],
    ['WTO_AI_EST_WATCH_MAX_SEC', 'float', c.estimation.watchMaxSec],
    ['WTO_AI_EST_MIN_SPAN_SEC', 'float', c.estimation.velSampleMinSpanSec],
    ['WTO_AI_EST_STABLE_SPAN_SEC', 'float', c.estimation.velStableSpanSec],
    ['WTO_AI_EST_JUMP_RESET_MPS', 'float', c.estimation.velJumpResetMps],
    ['WTO_AI_EST_BASE_SIGMA_M', 'float', c.estimation.baseAimSigmaM],
    ['WTO_AI_EST_LEAD_ERR_FRAC', 'float', c.estimation.leadErrorFrac],
    ['WTO_AI_EST_MAX_BIAS_M', 'float', c.estimation.maxBiasM],
    ['WTO_AI_FC_MAX_RANGE_M', 'float', c.fireControl.maxEngageRangeM],
    ['WTO_AI_FC_CLOSE_RANGE_M', 'float', c.fireControl.closeRangeM],
    ['WTO_AI_FC_MID_RANGE_M', 'float', c.fireControl.midRangeM],
    ['WTO_AI_FC_LONG_RANGE_M', 'float', c.fireControl.longRangeM],
    ['WTO_AI_FC_MID_SLOW_RATIO', 'float', c.fireControl.midSlowSpeedRatio],
    ['WTO_AI_FC_MID_SLOW_MAX_MPS', 'float', c.fireControl.midSlowMaxMps],
    ['WTO_AI_FC_CLOSE_MAX_MPS', 'float', c.fireControl.closeRangeMaxSpeedKmh / 3.6],
    ['WTO_AI_FC_POINT_BLANK_MAX_MPS', 'float', c.fireControl.pointBlankMaxSpeedKmh / 3.6],
    ['WTO_AI_FC_STOP_SPEED_MAX_MPS', 'float', c.fireControl.stopSpeedMaxMps],
    ['WTO_AI_FC_LONG_WINDOW_SEC', 'float', c.fireControl.longRangeWindowSec],
    ['WTO_AI_FC_BASE_ALIGN_DEG', 'float', c.fireControl.baseAlignDeg],
    ['WTO_AI_FC_CLOSE_HIT_RADIUS_M', 'float', c.fireControl.closeHitRadiusM],
    ['WTO_AI_FC_BARREL_SETTLE_DEG_SEC', 'float', c.fireControl.barrelSettleDegSec],
    ['WTO_AI_FC_CLOSE_SETTLE_HOLD_SEC', 'float', c.fireControl.closeSettleHoldSec],
    ['WTO_AI_FC_SETTLE_HOLD_SEC', 'float', c.fireControl.settleHoldSec],
    ['WTO_AI_FC_UNSTAB_STOP_MPS', 'float', c.fireControl.unstabilizedStopSpeedMps],
    ['WTO_AI_FC_STAB_CREEP_MPS', 'float', c.fireControl.stabilizedCreepSpeedMps],
    ['WTO_AI_FC_FRIENDLY_CORRIDOR_M', 'float', c.fireControl.friendlyCorridorM],
    ['WTO_AI_FC_BALLISTIC_STEP_M', 'float', c.fireControl.ballisticStepMaxM],
    ['WTO_AI_FC_BALLISTIC_SWEEP_R_M', 'float', c.fireControl.ballisticSweepRadiusM],
    ['WTO_AI_FC_MAX_CHECKS_PER_TICK', 'int', c.fireControl.maxPreFireChecksPerTick],
    ['WTO_AI_DIAG_TELEMETRY', 'bool', c.diagnostics.telemetry],
    ['WTO_AI_DIAG_INTERVAL_SEC', 'float', c.diagnostics.telemetryIntervalSec],
  ];
}

function formatDasLiteral(name: string, kind: 'bool' | 'int' | 'float' | 'string', value: boolean | number | string): string {
  if (kind === 'bool') {
    if (typeof value !== 'boolean') throw new Error(`ground AI config ${name} must be boolean`);
    return value ? 'true' : 'false';
  }
  if (kind === 'int') {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new Error(`ground AI config ${name} must be a 32-bit integer`);
    }
    return String(value);
  }
  if (kind === 'float') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`ground AI config ${name} must be finite`);
    const text = String(value);
    return text.includes('.') || text.includes('e') || text.includes('E') ? text : `${text}.0`;
  }
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) {
    throw new Error(`ground AI config ${name} must be a single-line string`);
  }
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}
