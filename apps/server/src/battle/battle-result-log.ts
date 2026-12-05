/**
 * The `EULT_SESSION_RESULT` (type 2) user log of a settled battle, in the shape the client's battle
 * log reads (gui.vromfs.bin scripts/userlog/userlogviewdata.nut, getuserlogbattlerewardstable.nut),
 * plus the debriefing table (`wtoDebriefing`, battle-debriefing.ts) the settlement patch shows.
 * The boosters and wager of the battle: body affectedBoosters{ activeBooster{ itemId:t } ... } and
 * container.affectedWagers{ itemId:t } (debriefingFull.nut getDebriefingActiveBoosters /
 * getDebriefingActiveWager, userlogviewdata.nut "used items"); itemId is the items.blk name.
 * Repair (battle-repair.ts): aircrafts{ <vehicle>:r=<hp after the battle> }, autoRepairWasOn:b,
 * container.aircraftsRepaired{ aname<i>:t cost<i>:i } and container.wpExpensesCompensation:i
 * (userlogviewdata.nut "damaged vehicles", "automatic repair", "expenses compensation").
 */
import { emptyBlock, findBlock, setParam, type BlkBlock, type BlkParam } from '@wto/blk';
import { intField, int64Field } from '../profile/blk-fields.ts';
import { appendUserLog, EULT_SESSION_RESULT } from '../profile/profile-trophies-log.ts';
import { serverTimeNow, serverTimeToUnixSeconds } from '../profile/server-time.ts';
import type { DebriefingRow } from './battle-economy.ts';
import type { BattleRewards, Bonuses } from './battle-rewards.ts';
import type { ResearchPointsUnit } from './battle-rp-investment.ts';
import type { AutoRepair, VehicleDamage } from './battle-repair.ts';
import type { BattleSession } from './battle-session-store.ts';

export function hasBattleResultLog(profile: BlkBlock, roomId: bigint): boolean {
  return findBlock(profile, 'userlogs')?.blocks.some((log) =>
    intField(log, 'type') === EULT_SESSION_RESULT && int64Field(log, 'roomId') === roomId) ?? false;
}

export interface EarnedRpItem {
  readonly unit: string;
  readonly modification?: string;
  readonly rp: number;
  readonly excessRp?: number;
}

export interface BattleResultSummary {
  readonly country: string;
  readonly rewards: BattleRewards;
  /** Silver Lions of the battle awards (streaks), logged separately as EULT_NEW_STREAK. */
  readonly unlocksWp: number;
  readonly weaponRefillSl: number;
  readonly usedSpares: Readonly<Record<string, number>>;
  readonly rpItems: readonly EarnedRpItem[];
  readonly researchUnits: readonly ResearchPointsUnit[];
  readonly affectedBoosters: readonly string[];
  readonly affectedWagers: readonly string[];
  readonly damages: readonly VehicleDamage[];
  readonly autoRepair: boolean;
  readonly repairs: readonly AutoRepair[];
  readonly compensation: number;
  readonly debriefing: BlkBlock;
}

const NO_BONUSES: Bonuses = { premAccWp: 0, premAccExp: 0, premModExp: 0, boosterWp: 0, boosterExp: 0 };

/** Container list of each debriefing row's events (getuserlogbattlerewardstable.nut ids). */
const CONTAINER_OF_ROW: Readonly<Record<DebriefingRow, string | undefined>> = {
  AirKills: 'eventKill',
  GroundKills: 'eventKillGround',
  NavalKills: 'eventKillGround',
  HumanKills: 'eventKillHuman',
  FriendlyKills: undefined,
  Assist: 'eventAssist',
  AirSevereDamage: 'eventSevereDamage',
  ShipSevereDamage: 'eventSevereDamage',
  Critical: 'eventCriticalHit',
  Hit: 'eventHit',
  Captures: 'eventCaptureZone',
  Damage: 'eventDamageZone',
  Destruction: 'eventDestroyZone',
  // No user log list carries naval damage awards; they show in the debriefing table only.
  AwardDamage: undefined,
};

export function mergeEarnedRpItems(items: readonly EarnedRpItem[]): EarnedRpItem[] {
  const byKey = new Map<string, EarnedRpItem>();
  for (const item of items) {
    if (item.rp <= 0 && (item.excessRp ?? 0) <= 0) continue;
    const key = `${item.unit}\0${item.modification ?? ''}`;
    const existing = byKey.get(key);
    if (existing) {
      const mergedExcess = (existing.excessRp ?? 0) + (item.excessRp ?? 0);
      byKey.set(key, {
        unit: existing.unit,
        ...(existing.modification ? { modification: existing.modification } : {}),
        rp: existing.rp + item.rp,
        ...(mergedExcess > 0 ? { excessRp: mergedExcess } : {}),
      });
    } else {
      byKey.set(key, item);
    }
  }
  return [...byKey.values()];
}

export function appendBattleResultLog(profile: BlkBlock, session: BattleSession, summary: BattleResultSummary): void {
  const { rewards } = summary;
  const friendlyFirePenalty = rewards.events
    .filter((settled) => settled.priced.row === 'FriendlyKills')
    .reduce((sum, settled) => sum + settled.priced.wp, 0);
  const bodyParams: BlkParam[] = [
    { name: 'win', value: { type: 'bool', value: rewards.win } },
    { name: 'mission', value: { type: 'string', value: session.missionName } },
    ...(session.missionLocName ? [{ name: 'locName', value: { type: 'string' as const, value: session.missionLocName } }] : []),
    { name: 'country', value: { type: 'string', value: summary.country } },
    { name: 'eventId', value: { type: 'string', value: session.modeName } },
    { name: 'wpEarned', value: { type: 'int', value: rewards.wpTotal + summary.unlocksWp } },
    { name: 'xpEarned', value: { type: 'int', value: rewards.expTotal } },
    { name: 'activity', value: { type: 'real', value: rewards.activity } },
    { name: 'autoRepairWasOn', value: { type: 'bool', value: summary.autoRepair } },
    ...(friendlyFirePenalty !== 0 ? [{ name: 'friendlyFirePenalty', value: { type: 'int' as const, value: friendlyFirePenalty } }] : []),
    { name: 'wtoSessionId', value: { type: 'string', value: session.sessionId } },
  ];
  const bodyBlocks: BlkBlock[] = [buildContainerBlock(summary), summary.debriefing];
  if (summary.affectedBoosters.length > 0) {
    bodyBlocks.push({ name: 'affectedBoosters', params: [], blocks: summary.affectedBoosters.map((itemId) => itemIdBlock('activeBooster', itemId)) });
  }
  const aircrafts = emptyBlock('aircrafts');
  const hpAfter = new Map(summary.damages.map((damage) => [damage.vehicle, damage.hp]));
  for (const vehicle of rewards.vehicles) setParam(aircrafts, vehicle.vehicle, { type: 'real', value: hpAfter.get(vehicle.vehicle) ?? 1.0 });
  if (aircrafts.params.length > 0) bodyBlocks.push(aircrafts);
  const spare = buildSpareBlock(summary.usedSpares);
  if (spare) bodyBlocks.push(spare);
  const rpEarned = buildRpEarnedBlock(summary.rpItems);
  if (rpEarned) bodyBlocks.push(rpEarned);

  appendUserLog(profile, {
    type: EULT_SESSION_RESULT,
    timeSec: serverTimeToUnixSeconds(serverTimeNow()),
    roomId: session.roomId,
    bodyParams,
    bodyBlocks,
  });
}

function buildContainerBlock(summary: BattleResultSummary): BlkBlock {
  const container = emptyBlock('container');
  const { rewards } = summary;
  if (summary.weaponRefillSl > 0) setParam(container, 'wpCostWeaponRefill', { type: 'int', value: summary.weaponRefillSl });

  const lists = new Map<string, BlkBlock[]>();
  const push = (id: string, event: BlkBlock): void => {
    const list = lists.get(id);
    if (list) list.push(event);
    else lists.set(id, [event]);
  };
  for (const { event, priced, bonuses } of rewards.events) {
    const id = CONTAINER_OF_ROW[priced.row];
    if (!id) continue;
    const block = emptyBlock('event');
    setParam(block, 'offenderUnit', { type: 'string', value: event.unit });
    if (event.victim) setParam(block, 'victimUnit', { type: 'string', value: event.victim });
    if (priced.row === 'NavalKills' || priced.row === 'ShipSevereDamage') {
      setParam(block, 'victimUnitFileName', { type: 'string', value: 'ships/' });
    }
    writeAmounts(block, priced.wp, priced.exp, bonuses);
    push(id, block);
  }

  let missionWp = 0;
  for (const vehicle of rewards.vehicles) {
    if (vehicle.sessionTime > 0) {
      const block = emptyBlock('event');
      setParam(block, 'unit', { type: 'string', value: vehicle.vehicle });
      setParam(block, 'lifetime', { type: 'int', value: Math.round(vehicle.sessionTime) });
      writeAmounts(block, 0, 0, NO_BONUSES);
      push('unitSessionAward', block);
    }
    const time = vehicle.rows.get('BattleTime');
    if (time) {
      const block = emptyBlock('event');
      setParam(block, 'offenderUnit', { type: 'string', value: vehicle.vehicle });
      writeAmounts(block, time.noBonusWp, time.noBonusExp, time);
      push('eventBattletime', block);
    }
    const timed = vehicle.rows.get('TimedAward');
    if (timed) {
      const block = emptyBlock('event');
      setParam(block, 'offenderUnit', { type: 'string', value: vehicle.vehicle });
      writeAmounts(block, timed.noBonusWp, 0, timed);
      push('eventTimedAward', block);
    }
    const mission = vehicle.rows.get('Mission');
    if (mission) missionWp += mission.noBonusWp + mission.premAccWp + mission.boosterWp;
  }
  for (const [id, events] of lists) container.blocks.push({ name: id, params: [], blocks: events });
  if (missionWp > 0) setParam(container, 'wpMissionEndAward', { type: 'int', value: missionWp });

  const skillUnits = rewards.vehicles.filter((vehicle) => vehicle.skillBonusExp > 0).map((vehicle) => {
    const unit = emptyBlock('unit');
    setParam(unit, 'unit', { type: 'string', value: vehicle.vehicle });
    setParam(unit, 'bonusLevel', { type: 'int', value: rewards.skillBonusLevel });
    setParam(unit, 'exp', { type: 'int', value: vehicle.skillBonusExp });
    return unit;
  });
  if (skillUnits.length > 0) container.blocks.push({ name: 'expSkillBonus', params: [], blocks: skillUnits });
  if (summary.researchUnits.length > 0) {
    container.blocks.push({ name: 'researchPoints', params: [], blocks: summary.researchUnits.map(researchPointsUnitBlock) });
  }
  if (summary.repairs.length > 0) {
    const repaired = emptyBlock('aircraftsRepaired');
    summary.repairs.forEach((repair, index) => {
      setParam(repaired, `aname${index}`, { type: 'string', value: repair.vehicle });
      setParam(repaired, `cost${index}`, { type: 'int', value: repair.cost });
    });
    container.blocks.push(repaired);
  }
  if (summary.compensation > 0) setParam(container, 'wpExpensesCompensation', { type: 'int', value: summary.compensation });
  if (summary.affectedWagers.length > 0) {
    const wagers = emptyBlock('affectedWagers');
    for (const itemId of summary.affectedWagers) wagers.params.push({ name: 'itemId', value: { type: 'string', value: itemId } });
    container.blocks.push(wagers);
  }
  return container;
}

function itemIdBlock(name: string, itemId: string): BlkBlock {
  const block = emptyBlock(name);
  setParam(block, 'itemId', { type: 'string', value: itemId });
  return block;
}

/**
 * One `container.researchPoints.unit` entry, the RP breakdown the stock debriefing tooltips show
 * (debriefingFull.nut ModsTotal / NewNationBonus / UnitTotal; the client sums the parts itself).
 */
function researchPointsUnitBlock(unit: ResearchPointsUnit): BlkBlock {
  const block = emptyBlock('unit');
  const int = (name: string, value: number): void => setParam(block, name, { type: 'int', value });
  setParam(block, 'unit', { type: 'string', value: unit.unit });
  int('noBonusExpTotal', unit.noBonusExpTotal);
  int('premAccExpTotal', unit.premAccExpTotal);
  int('premModExpTotal', unit.premModExpTotal);
  int('boosterExpTotal', unit.boosterExpTotal);
  int('expSkillBonus', unit.expSkillBonus);
  if (unit.invModuleName) setParam(block, 'invModuleName', { type: 'string', value: unit.invModuleName });
  int('invModuleExp', unit.invModuleExp);
  if (unit.newNationBonusExp > 0) {
    int('newNationBonusPercent', unit.newNationBonusPercent);
    int('newNationBonusExp', unit.newNationBonusExp);
  }
  if (unit.childBonusExp > 0) {
    int('childBonusPercent', unit.childBonusPercent);
    int('childBonusExp', unit.childBonusExp);
  }
  if (unit.rankDiffPenaltyExp > 0) {
    int('rankDiffPenaltyPercent', unit.rankDiffPenaltyPercent);
    int('rankDiffPenaltyExp', unit.rankDiffPenaltyExp);
  }
  if (unit.invUnitName) setParam(block, 'invUnitName', { type: 'string', value: unit.invUnitName });
  int('invUnitExp', unit.invUnitExp);
  return block;
}

function writeAmounts(block: BlkBlock, wp: number, exp: number, bonuses: Bonuses): void {
  setParam(block, 'wpNoBonus', { type: 'int', value: wp });
  setParam(block, 'expNoBonus', { type: 'int', value: exp });
  if (bonuses.premAccWp) setParam(block, 'wpPremAcc', { type: 'int', value: bonuses.premAccWp });
  if (bonuses.premAccExp) setParam(block, 'expPremAcc', { type: 'int', value: bonuses.premAccExp });
  if (bonuses.premModExp) setParam(block, 'expPremMod', { type: 'int', value: bonuses.premModExp });
  if (bonuses.boosterWp) setParam(block, 'wpBooster', { type: 'int', value: bonuses.boosterWp });
  if (bonuses.boosterExp) setParam(block, 'expBooster', { type: 'int', value: bonuses.boosterExp });
}

function buildSpareBlock(usedSpares: Readonly<Record<string, number>>): BlkBlock | undefined {
  const entries = Object.entries(usedSpares).filter(([unit, count]) => unit.length > 0 && count > 0);
  if (entries.length === 0) return undefined;
  const blk = emptyBlock('spare');
  for (const [unit, count] of entries) setParam(blk, unit, { type: 'int', value: Math.trunc(count) });
  return blk;
}

function buildRpEarnedBlock(items: readonly EarnedRpItem[]): BlkBlock | undefined {
  if (items.length === 0) return undefined;
  const rpEarned = emptyBlock('rpEarned');
  items.forEach((item, index) => {
    setParam(rpEarned, `aname${index}`, { type: 'string', value: item.unit });
    if (item.modification) setParam(rpEarned, `mname${index}`, { type: 'string', value: item.modification });
    setParam(rpEarned, `mrp${index}`, { type: 'int', value: item.rp });
    if (item.excessRp && item.excessRp > 0) setParam(rpEarned, `merp${index}`, { type: 'int', value: item.excessRp });
  });
  return rpEarned;
}
