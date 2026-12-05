/**
 * Typed reader for `tuning/battle-economy.jsonc`: the mission score of each combat event and the
 * offline choices the game files do not carry (see the file for the source of every value).
 */
import { TuningError, type TuningReader } from '../tuning/tuning-reader.ts';

export const VICTIM_GROUPS = ['ground', 'air', 'naval', 'human'] as const;
export type VictimGroup = (typeof VICTIM_GROUPS)[number];

export const SCORED_EVENTS = ['kill', 'assist', 'severeDamage', 'criticalHit', 'hit'] as const;
export type ScoredEvent = (typeof SCORED_EVENTS)[number];

export interface BattleEconomyTuning {
  /** Destroyed-unit expClass -> victim group; classes not listed are "ground". */
  readonly victimGroups: ReadonlyMap<string, VictimGroup>;
  readonly eventScores: Readonly<Record<VictimGroup, Readonly<Record<ScoredEvent, number>>>>;
  readonly captureZoneScore: Readonly<Record<VictimGroup, number>>;
  readonly navalDamageScorePerPoint: number;
  readonly bombingZone: { readonly damageScore: number; readonly destructionScore: number };
  readonly referenceScore: Readonly<Record<VictimGroup, number>>;
  readonly friendlyKillPenaltyMul: number;
}

export function readBattleEconomyTuning(reader: TuningReader): BattleEconomyTuning {
  const groups = reader.object('victimGroups');
  const victimGroups = new Map<string, VictimGroup>();
  for (const group of groups.keys()) {
    if (!isVictimGroup(group) || group === 'ground') {
      throw new TuningError(`tuning file battle-economy.jsonc: victimGroups.${group} is not one of air, naval, human`);
    }
    for (const expClass of groups.stringList(group)) victimGroups.set(expClass, group);
  }
  const scores = reader.object('eventScores');
  const bombingZone = reader.object('bombingZone');
  const perGroup = (key: string, min: number): Record<VictimGroup, number> => {
    const table = reader.object(key);
    return Object.fromEntries(VICTIM_GROUPS.map((group) => [group, table.number(group, { min, max: 100000 })])) as Record<VictimGroup, number>;
  };
  return {
    victimGroups,
    eventScores: Object.fromEntries(VICTIM_GROUPS.map((group) => {
      const table = scores.object(group);
      return [group, Object.fromEntries(SCORED_EVENTS.map((event) => [event, table.number(event, { min: 0, max: 100000 })]))];
    })) as Record<VictimGroup, Record<ScoredEvent, number>>,
    captureZoneScore: perGroup('captureZoneScore', 0),
    navalDamageScorePerPoint: reader.number('navalDamageScorePerPoint', { min: 0, max: 100 }),
    bombingZone: {
      damageScore: bombingZone.int('damageScore', { min: 0, max: 100000 }),
      destructionScore: bombingZone.int('destructionScore', { min: 0, max: 100000 }),
    },
    referenceScore: perGroup('referenceScore', 1),
    friendlyKillPenaltyMul: reader.number('friendlyKillPenaltyMul', { min: 0, max: 100 }),
  };
}

function isVictimGroup(value: string): value is VictimGroup {
  return (VICTIM_GROUPS as readonly string[]).includes(value);
}
