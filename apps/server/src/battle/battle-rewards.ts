/**
 * Settles a battle report into rewards, row by row as the debriefing shows them (pure: reads no
 * profile, writes nothing).
 *
 * - Combat events: priced by battle-economy.ts against the vehicle the player was in.
 * - BattleTime: Silver Lions = battleTimeAward x active minutes x activity (offline: the game
 *   files do not say what battleTimeAward measures; the client labels the sibling timedAward
 *   "per minute"); Research Points = active seconds x expForVictoryVersusPerSec (win) or
 *   expForPlayingVersusPerSec x expMul x activity (rank.blk; the per-second rates match the
 *   official numbers).
 * - TimedAward: timedAward (Silver Lions per minute, client label "max_timed_reward") x active minutes.
 * - Mission: winK or defeatK (warpoints.blk) x the vehicle's other Silver Lions; a battle the player
 *   left before it ended counts as a defeat.
 * - Activity: time spent in a vehicle / time in the battle (offline: the online formula is not published).
 * - Premium account: + (wpMultiplier - 1) Silver Lions and + (xpMultiplier - 1) Research Points on
 *   every row; premium vehicle or talisman: + (goldPlaneExpMul - 1) Research Points (the same terms
 *   as the client's vehicle card, scripts/airinfo.nut).
 * - Boosters: + the stacked booster percent of each row's base reward (battle-boosters.ts): per
 *   event for combat events, averaged over the vehicle's lives for time rows, and for the mission
 *   reward the share its other rows were boosted with.
 * - Skill bonus: rank.blk ExpSkillBonus of the mode's economic name, by kills of players (or naval
 *   damage), as a percentage of the Research Points without bonuses.
 * - Free Research Points: total Research Points / denominateFreeExp (rank.blk; how the server uses
 *   it is inferred from the name, not verified).
 */
import type { EconomyDifficulty } from '../game-data/datasets/battle-economy.ts';
import { NO_BOOSTER, type BoosterPercent, type BoosterRates } from './battle-boosters.ts';
import { BattleEconomy, ExpEvent, type DebriefingRow, type PricedEvent } from './battle-economy.ts';
import type { BattleReport, ReportedCombatEvent } from './battle-report.ts';

export type RewardRow = DebriefingRow | 'BattleTime' | 'TimedAward' | 'Mission' | 'Unlocks' | 'ExpensesCompensation';

export interface RowRewards {
  count: number;
  noBonusWp: number;
  noBonusExp: number;
  premAccWp: number;
  premAccExp: number;
  premModExp: number;
  boosterWp: number;
  boosterExp: number;
}

export function emptyRowRewards(): RowRewards {
  return { count: 0, noBonusWp: 0, noBonusExp: 0, premAccWp: 0, premAccExp: 0, premModExp: 0, boosterWp: 0, boosterExp: 0 };
}

export interface VehicleRewards {
  readonly vehicle: string;
  /** Seconds the player spent in this vehicle. */
  readonly sessionTime: number;
  readonly rows: ReadonlyMap<RewardRow, RowRewards>;
  readonly skillBonusExp: number;
  readonly wpTotal: number;
  readonly expTotal: number;
}

export interface Bonuses {
  readonly premAccWp: number;
  readonly premAccExp: number;
  readonly premModExp: number;
  readonly boosterWp: number;
  readonly boosterExp: number;
}

export interface SettledEvent {
  readonly event: ReportedCombatEvent;
  readonly priced: PricedEvent;
  readonly bonuses: Bonuses;
}

export interface BattleRewards {
  readonly win: boolean;
  readonly activity: number;
  readonly sessionTime: number;
  readonly battleTime: number;
  readonly vehicles: readonly VehicleRewards[];
  readonly events: readonly SettledEvent[];
  readonly skillBonusLevel: number;
  readonly wpTotal: number;
  readonly expTotal: number;
  readonly expFree: number;
}

export interface RewardContext {
  readonly difficulty: EconomyDifficulty;
  readonly modeName: string;
  /** The mode's economic name, which selects rank.blk ExpSkillBonus. */
  readonly economicName: string;
  readonly premiumAccount: boolean;
  /** Premium vehicle (costGold or premPackAir) or talisman installed. */
  readonly hasTalisman: (vehicle: string) => boolean;
  /** The player's active boosters in this battle. */
  readonly boosters: BoosterRates;
  /** Supplied practice units keep debriefing counts with zero economic rewards. */
  readonly practice?: boolean;
}

export function computeBattleRewards(report: BattleReport, economy: BattleEconomy, ctx: RewardContext): BattleRewards {
  const win = report.outcome === 'win';
  const sessionTime = Math.max(0, report.sessionEnd - report.sessionStart);
  const timeByVehicle = new Map<string, number>();
  for (const life of report.lives) {
    if (!economy.vehicle(life.unit)) continue;
    timeByVehicle.set(life.unit, (timeByVehicle.get(life.unit) ?? 0) + (life.end - life.start));
  }
  const battleTime = [...timeByVehicle.values()].reduce((sum, seconds) => sum + seconds, 0);
  const activity = sessionTime > 0 ? Math.min(1, battleTime / sessionTime) : 0;

  const { data, multipliers } = economy;
  const bonusesOf = (vehicle: string, wp: number, exp: number, booster: BoosterPercent): Bonuses => ({
    premAccWp: ctx.premiumAccount ? Math.max(0, Math.round(wp * (data.premiumSilverLionsMul - 1))) : 0,
    premAccExp: ctx.premiumAccount ? Math.round(exp * (data.premiumResearchMul - 1)) : 0,
    premModExp: ctx.hasTalisman(vehicle) ? Math.round(exp * (data.talismanResearchMul - 1)) : 0,
    boosterWp: Math.max(0, Math.round(wp * booster.wp / 100)),
    boosterExp: Math.max(0, Math.round(exp * booster.rp / 100)),
  });
  const rowsByVehicle = new Map<string, Map<RewardRow, RowRewards>>();
  const add = (vehicle: string, row: RewardRow, count: number, wp: number, exp: number, booster: BoosterPercent): Bonuses => {
    let rows = rowsByVehicle.get(vehicle);
    if (!rows) rowsByVehicle.set(vehicle, rows = new Map());
    let amounts = rows.get(row);
    if (!amounts) rows.set(row, amounts = emptyRowRewards());
    const bonuses = bonusesOf(vehicle, wp, exp, booster);
    amounts.count += count;
    amounts.noBonusWp += wp;
    amounts.noBonusExp += exp;
    amounts.premAccWp += bonuses.premAccWp;
    amounts.premAccExp += bonuses.premAccExp;
    amounts.premModExp += bonuses.premModExp;
    amounts.boosterWp += bonuses.boosterWp;
    amounts.boosterExp += bonuses.boosterExp;
    return bonuses;
  };
  for (const vehicle of timeByVehicle.keys()) rowsByVehicle.set(vehicle, new Map());

  const events: SettledEvent[] = [];
  for (const event of report.events) {
    const award = economy.price(event.unit, ctx.difficulty, ctx.modeName, event);
    if (!award) continue;
    const priced = ctx.practice ? { ...award, wp: 0, exp: 0 } : award;
    events.push({ event, priced, bonuses: add(event.unit, priced.row, priced.count, priced.wp, priced.exp, ctx.boosters.forEvent(event)) });
  }

  for (const [vehicle, seconds] of timeByVehicle) {
    if (ctx.practice) continue;
    const veh = economy.vehicle(vehicle)!;
    const minutes = seconds / 60;
    const booster = ctx.boosters.overSpans(report.lives.filter((life) => life.unit === vehicle));
    const timeWp = Math.round(veh.battleTimeAward[ctx.difficulty] * minutes * activity * multipliers.silverLions);
    const timeRp = Math.round(seconds * (win ? data.researchPerSecondWin : data.researchPerSecondPlaying)
      * veh.expMul * activity * multipliers.researchPoints);
    if (timeWp > 0 || timeRp > 0) add(vehicle, 'BattleTime', Math.round(seconds), timeWp, timeRp, booster);
    const timedWp = Math.round(veh.timedAward[ctx.difficulty] * minutes * multipliers.silverLions);
    if (timedWp > 0) add(vehicle, 'TimedAward', 1, timedWp, 0, booster);
  }
  for (const [vehicle, rows] of rowsByVehicle) {
    const earned = [...rows.values()].reduce((sum, amounts) => sum + Math.max(0, amounts.noBonusWp), 0);
    const boosted = [...rows.values()].reduce((sum, amounts) => sum + amounts.boosterWp, 0);
    const missionWp = Math.round(earned * (win ? data.winK : data.defeatK));
    const missionBooster = earned > 0 ? { wp: boosted / earned * 100, rp: 0 } : NO_BOOSTER;
    if (missionWp > 0) add(vehicle, 'Mission', 1, missionWp, 0, missionBooster);
  }

  const { level: skillBonusLevel, percent: skillBonusPercent } = ctx.practice ? { level: 0, percent: 0 }
    : skillBonus(report.events, economy, ctx.economicName);
  const vehicles: VehicleRewards[] = [];
  for (const [vehicle, rows] of rowsByVehicle) {
    let wpTotal = 0;
    let baseExp = 0;
    let expTotal = 0;
    for (const amounts of rows.values()) {
      wpTotal += amounts.noBonusWp + amounts.premAccWp + amounts.boosterWp;
      baseExp += amounts.noBonusExp;
      expTotal += amounts.noBonusExp + amounts.premAccExp + amounts.premModExp + amounts.boosterExp;
    }
    const skillBonusExp = Math.round(baseExp * skillBonusPercent / 100);
    expTotal += skillBonusExp;
    vehicles.push({ vehicle, sessionTime: timeByVehicle.get(vehicle) ?? 0, rows, skillBonusExp, wpTotal, expTotal });
  }

  const wpTotal = vehicles.reduce((sum, v) => sum + v.wpTotal, 0);
  const expTotal = vehicles.reduce((sum, v) => sum + v.expTotal, 0);
  return {
    win,
    activity,
    sessionTime,
    battleTime,
    vehicles,
    events,
    skillBonusLevel,
    wpTotal,
    expTotal,
    expFree: data.freeResearchDivisor > 0 ? Math.round(expTotal / data.freeResearchDivisor) : 0,
  };
}

function skillBonus(
  events: readonly ReportedCombatEvent[],
  economy: BattleEconomy,
  economicName: string,
): { level: number; percent: number } {
  const levels = economy.data.skillBonus[economicName] ?? [];
  let level = 0;
  let percent = 0;
  for (const rule of levels) {
    const value = rule.metric === 'damage'
      ? events.reduce((sum, e) => sum + (e.code === ExpEvent.UNIT_DAMAGE && !e.friendly ? e.damage : 0), 0)
      : events.filter((e) => isKill(e.code) && e.victimIsPlayer && !e.friendly).length;
    if (value >= rule.threshold) {
      level = rule.level;
      percent = rule.bonusPercent;
    }
  }
  return { level, percent };
}

function isKill(code: number): boolean {
  return code === ExpEvent.KILL || code === ExpEvent.KILL_GROUND || code === ExpEvent.KILL_HUMAN;
}
