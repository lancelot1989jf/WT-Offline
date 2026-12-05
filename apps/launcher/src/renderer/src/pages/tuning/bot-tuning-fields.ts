import type { GroundAiTuningValues, TuningValues } from '@shared/schemas/tuning.ts';

export type FlatBotFieldKey = 'tankBotRespawns' | 'airBotRespawns' | 'botPoolLimitPerType';
export type GroundAiSectionKey = Exclude<keyof GroundAiTuningValues, 'mode'>;

export type BotFieldSpec =
  | {
      readonly id: FlatBotFieldKey;
      readonly kind: 'flatInt';
      readonly min: number;
      readonly max: number;
      readonly unit?: string;
    }
  | {
      readonly id: 'groundAi.mode';
      readonly kind: 'groundAiMode';
    }
  | {
      readonly id: `groundAi.${GroundAiSectionKey}.${string}`;
      readonly section: GroundAiSectionKey;
      readonly field: string;
      readonly kind: 'int' | 'number' | 'bool' | 'driveMode' | 'steerSign';
      readonly min?: number;
      readonly max?: number;
      readonly unit?: string;
    };

export interface BotTuningGroup {
  readonly id: string;
  readonly defaultOpen: boolean;
  readonly customOnly?: boolean;
  readonly fields: readonly BotFieldSpec[];
}

function num(
  section: GroundAiSectionKey,
  field: string,
  min: number,
  max: number,
  unit?: string,
): BotFieldSpec {
  return {
    id: `groundAi.${section}.${field}`,
    section,
    field,
    kind: 'number',
    min,
    max,
    ...(unit ? { unit } : {}),
  };
}

function int(
  section: GroundAiSectionKey,
  field: string,
  min: number,
  max: number,
  unit?: string,
): BotFieldSpec {
  return {
    id: `groundAi.${section}.${field}`,
    section,
    field,
    kind: 'int',
    min,
    max,
    ...(unit ? { unit } : {}),
  };
}

export const BOT_TUNING_GROUPS: readonly BotTuningGroup[] = [
  {
    id: 'general',
    defaultOpen: true,
    fields: [
      { id: 'groundAi.mode', kind: 'groundAiMode' },
      { id: 'tankBotRespawns', kind: 'flatInt', min: 1, max: 10 },
      { id: 'airBotRespawns', kind: 'flatInt', min: 1, max: 10 },
      { id: 'botPoolLimitPerType', kind: 'flatInt', min: 4, max: 200 },
    ],
  },
  {
    id: 'lineupWeights',
    defaultOpen: true,
    customOnly: true,
    fields: [
      num('lineupWeights', 'mediumTank', 0.01, 10),
      num('lineupWeights', 'heavyTank', 0.01, 10),
      num('lineupWeights', 'tankDestroyer', 0.01, 10),
      num('lineupWeights', 'lightTank', 0.01, 10),
      num('lineupWeights', 'spaa', 0.01, 10),
      num('lineupWeights', 'other', 0.01, 10),
    ],
  },
  {
    id: 'loadout',
    defaultOpen: true,
    customOnly: true,
    fields: [
      int('loadout', 'lowReadyRackThreshold', 1, 60),
      int('loadout', 'topUpAmmoCount', 4, 80),
      int('loadout', 'primaryAmmoPct', 50, 100, '%'),
      int('loadout', 'secondaryMinRounds', 0, 20),
      int('loadout', 'penetrationCompareDistM', 100, 2000, 'm'),
    ],
  },
  {
    id: 'commander',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('commander', 'rebalanceSec', 1, 30, 's'),
      num('commander', 'roleHoldSec', 0, 120, 's'),
      int('commander', 'bttlAssaultPct', 0, 100, '%'),
      int('commander', 'bttlFlankPct', 0, 100, '%'),
      int('commander', 'bttlOverwatchPct', 0, 100, '%'),
      int('commander', 'conqAssaultPct', 0, 100, '%'),
      int('commander', 'conqFlankPct', 0, 100, '%'),
      int('commander', 'conqHoldDefendPct', 0, 100, '%'),
      int('commander', 'conqHoldOverwatchPct', 0, 100, '%'),
      int('commander', 'domAssaultPct', 0, 100, '%'),
      int('commander', 'domMaxDefendersPerCap', 0, 4),
      num('commander', 'overwatchStandOffM', 25, 350, 'm'),
      num('commander', 'flankStandOffM', 25, 300, 'm'),
      num('commander', 'spaaFollowOffsetM', 40, 500, 'm'),
      num('commander', 'flankMaxLengthRatio', 1.05, 3),
      num('commander', 'flankMinSeparationM', 15, 200, 'm'),
      num('commander', 'rallyProgressFrac', 0.1, 0.75),
      num('commander', 'rallyWaitSec', 3, 60, 's'),
      num('commander', 'rallyMinFrac', 0.25, 1),
      num('commander', 'rallyRadiusM', 15, 140, 'm'),
      num('commander', 'recallSafeHoldSec', 3, 60, 's'),
    ],
  },
  {
    id: 'macro',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('macro', 'openingSplitSec', 0, 180, 's'),
      int('macro', 'capMaxInsiders', 1, 8),
      int('macro', 'recaptureMinBots', 1, 8),
      int('macro', 'recaptureMaxBots', 1, 12),
      num('macro', 'capStickyBonusM', 0, 800, 'm'),
      num('macro', 'deathZoneRadiusM', 10, 250, 'm'),
      num('macro', 'deathZoneTtlSec', 5, 300, 's'),
      int('macro', 'deathZoneMinKills', 1, 16),
      num('macro', 'spaaRearOffsetM', 40, 600, 'm'),
      num('macro', 'spaaRelocateSec', 5, 180, 's'),
      num('macro', 'enemySpawnAvoidM', 60, 600, 'm'),
    ],
  },
  {
    id: 'stateMachine',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('stateMachine', 'preaimAngleDeg', 1, 30, '°'),
      num('stateMachine', 'movingShotWaitSec', 0.25, 5, 's'),
      num('stateMachine', 'shortHaltMaxSec', 0.5, 12, 's'),
      num('stateMachine', 'shortHaltCooldownSec', 0.5, 20, 's'),
      num('stateMachine', 'turnLaunchSpeedMps', 0.5, 6, 'm/s'),
      num('stateMachine', 'coverMinDistM', 2, 30, 'm'),
      num('stateMachine', 'coverMaxDistM', 6, 80, 'm'),
      num('stateMachine', 'coverRetreatBudgetSec', 1.5, 20, 's'),
      num('stateMachine', 'reloadAdvanceAngleDeg', 0, 45, '°'),
      num('stateMachine', 'hullAngleTriggerDeg', 15, 75, '°'),
      num('stateMachine', 'hullAngleTargetDeg', 0, 35, '°'),
      num('stateMachine', 'maxTotalHaltSec', 3, 40, 's'),
      int('stateMachine', 'stalemateMissShots', 1, 8),
      int('stateMachine', 'stalemateNoShotHalts', 1, 6),
      num('stateMachine', 'repositionMinMoveM', 5, 80, 'm'),
      num('stateMachine', 'repositionStepM', 15, 120, 'm'),
      num('stateMachine', 'repairSafeEnemyDistM', 30, 400, 'm'),
    ],
  },
  {
    id: 'perception',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('perception', 'foliageTransparency', 0.001, 1),
      num('perception', 'nearSpotRangeM', 20, 250, 'm'),
      num('perception', 'firingSpotRangeM', 150, 1500, 'm'),
      num('perception', 'fastSpotSec', 0.05, 1.5, 's'),
      num('perception', 'normalSpotSec', 0.1, 3, 's'),
      num('perception', 'farSpotSec', 0.3, 6, 's'),
      num('perception', 'decayPerSec', 0.2, 10),
      num('perception', 'frontConeHalfDeg', 10, 90, '°'),
      num('perception', 'peripheralCloseM', 30, 250, 'm'),
    ],
  },
  {
    id: 'tactics',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('tactics', 'visionRangeM', 200, 3500, 'm'),
      num('tactics', 'visionFovDeg', 40, 180, '°'),
      num('tactics', 'peripheralRangeM', 30, 800, 'm'),
      num('tactics', 'engineAudioRangeM', 10, 250, 'm'),
      num('tactics', 'shotAudioRangeM', 50, 1200, 'm'),
      num('tactics', 'radioShareRangeM', 50, 1500, 'm'),
      num('tactics', 'memoryTtlSec', 1, 45, 's'),
      num('tactics', 'targetStickinessSec', 0.5, 20, 's'),
      num('tactics', 'peekCooldownSec', 1, 30, 's'),
    ],
  },
  {
    id: 'estimation',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('estimation', 'watchMinSec', 0.5, 10, 's'),
      num('estimation', 'watchMaxSec', 1, 15, 's'),
      num('estimation', 'velSampleMinSpanSec', 0.05, 2, 's'),
      num('estimation', 'velStableSpanSec', 0.2, 6, 's'),
      num('estimation', 'velJumpResetMps', 1, 20, 'm/s'),
      num('estimation', 'baseAimSigmaM', 0, 2, 'm'),
      num('estimation', 'leadErrorFrac', 0, 1),
      num('estimation', 'maxBiasM', 0, 6, 'm'),
    ],
  },
  {
    id: 'fireControl',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('fireControl', 'maxEngageRangeM', 150, 3000, 'm'),
      num('fireControl', 'closeRangeM', 30, 250, 'm'),
      num('fireControl', 'midRangeM', 100, 600, 'm'),
      num('fireControl', 'longRangeM', 300, 1500, 'm'),
      num('fireControl', 'midSlowSpeedRatio', 0.1, 1),
      num('fireControl', 'midSlowMaxMps', 1, 15, 'm/s'),
      num('fireControl', 'closeRangeMaxSpeedKmh', 3.6, 100, 'km/h'),
      num('fireControl', 'pointBlankMaxSpeedKmh', 3.6, 100, 'km/h'),
      num('fireControl', 'stopSpeedMaxMps', 0.1, 2, 'm/s'),
      num('fireControl', 'longRangeWindowSec', 1, 15, 's'),
      num('fireControl', 'baseAlignDeg', 0.1, 3, '°'),
      num('fireControl', 'closeHitRadiusM', 0.25, 2.2, 'm'),
      num('fireControl', 'barrelSettleDegSec', 0.2, 12, '°/s'),
      num('fireControl', 'closeSettleHoldSec', 0.02, 0.5, 's'),
      num('fireControl', 'settleHoldSec', 0.05, 1.5, 's'),
      num('fireControl', 'unstabilizedStopSpeedMps', 0.1, 3, 'm/s'),
      num('fireControl', 'stabilizedCreepSpeedMps', 1.5, 15, 'm/s'),
      num('fireControl', 'friendlyCorridorM', 1, 10, 'm'),
      num('fireControl', 'ballisticStepMaxM', 5, 80, 'm'),
      num('fireControl', 'ballisticSweepRadiusM', 0.02, 0.5, 'm'),
      int('fireControl', 'maxPreFireChecksPerTick', 1, 16),
    ],
  },
  {
    id: 'navigation',
    defaultOpen: false,
    customOnly: true,
    fields: [
      { id: 'groundAi.navigation.driveMode', section: 'navigation', field: 'driveMode', kind: 'driveMode' },
      int('navigation', 'maxPhysBots', 0, 64),
      { id: 'groundAi.navigation.steerSign', section: 'navigation', field: 'steerSign', kind: 'steerSign' },
      num('navigation', 'deadEchoSec', 0.3, 10, 's'),
      num('navigation', 'controlTimeoutSec', 0.3, 10, 's'),
      num('navigation', 'cornerBrakeAccel', 0.5, 8),
      num('navigation', 'movingFireSpeedRampMps', 0.2, 5, 'm/s'),
      num('navigation', 'pivotAngleDeg', 25, 150, '°'),
      num('navigation', 'stuckWindowSec', 1, 15, 's'),
      num('navigation', 'stuckMinMoveM', 0.5, 10, 'm'),
      num('navigation', 'unstickReverseSec', 0.8, 10, 's'),
      num('navigation', 'tacticalReverseDistM', 10, 90, 'm'),
      num('navigation', 'tacticalReverseMaxSec', 2, 25, 's'),
    ],
  },
  {
    id: 'crowd',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('crowd', 'personalSpaceM', 6, 40, 'm'),
      num('crowd', 'clusterRadiusM', 12, 80, 'm'),
      int('crowd', 'clusterMaxAllies', 1, 10),
      num('crowd', 'disperseStepM', 8, 65, 'm'),
      num('crowd', 'disperseHoldSec', 1, 15, 's'),
    ],
  },
  {
    id: 'terrain',
    defaultOpen: false,
    customOnly: true,
    fields: [
      num('terrain', 'maxClimbSlopeDeg', 10, 42, '°'),
      num('terrain', 'maxDropSlopeDeg', 8, 40, '°'),
      num('terrain', 'maxWaterDepthM', 0.2, 2.5, 'm'),
      num('terrain', 'collisionMarginM', 0.05, 2, 'm'),
      num('terrain', 'crestLookaheadM', 8, 80, 'm'),
      num('terrain', 'ridgeMaxDwellSec', 2, 60, 's'),
      int('terrain', 'ridgeMaxShots', 1, 10),
    ],
  },
  {
    id: 'runtime',
    defaultOpen: false,
    customOnly: true,
    fields: [
      int('cadence', 'maxBots', 1, 64),
      num('cadence', 'macroTickSec', 0.1, 5, 's'),
      num('cadence', 'tacticsTickSec', 0.05, 2, 's'),
      num('cadence', 'navTickSec', 0.05, 2, 's'),
      { id: 'groundAi.diagnostics.telemetry', section: 'diagnostics', field: 'telemetry', kind: 'bool' },
      num('diagnostics', 'telemetryIntervalSec', 0.5, 60, 's'),
    ],
  },
];

export const ALL_BOT_FIELDS: readonly BotFieldSpec[] = BOT_TUNING_GROUPS.flatMap((group) => group.fields);

export function readBotFieldValue(values: TuningValues, spec: BotFieldSpec): string | number | boolean {
  if (spec.kind === 'flatInt') return values[spec.id];
  if (spec.kind === 'groundAiMode') return values.groundAi.mode;
  const section = values.groundAi[spec.section] as Record<string, string | number | boolean>;
  return section[spec.field]!;
}
