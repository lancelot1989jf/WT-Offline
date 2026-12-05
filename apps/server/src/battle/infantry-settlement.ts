import type { BlkBlock } from '@wto/blk';
import { NO_BOOSTER } from './battle-boosters.ts';
import { debriefingTable } from './battle-debriefing.ts';
import { economyDifficulty, type BattleEconomy } from './battle-economy.ts';
import type { BattleReport } from './battle-report.ts';
import { appendBattleResultLog } from './battle-result-log.ts';
import { computeBattleRewards } from './battle-rewards.ts';
import type { BattleSession } from './battle-session-store.ts';

/** Keep the stock debriefing for an infantry practice event without changing progression. */
export function settleInfantryBattle(profile: BlkBlock, report: BattleReport, session: BattleSession,
                                     economy: BattleEconomy, units: ReadonlySet<string>): void {
  const rewards = computeBattleRewards({
    ...report,
    lives: report.lives.filter((life) => units.has(life.unit)),
    events: report.events.filter((event) => units.has(event.unit)),
  }, economy, {
    difficulty: economyDifficulty(session.difficulty),
    modeName: session.modeName,
    economicName: session.economicName,
    premiumAccount: false,
    hasTalisman: () => false,
    boosters: { forEvent: () => NO_BOOSTER, overSpans: () => NO_BOOSTER },
    practice: true,
  });
  const debriefing = debriefingTable('wtoDebriefing', rewards, { units: [], branches: [], rpItems: [] },
    { count: 0, wp: 0, exp: 0 }, 0);
  appendBattleResultLog(profile, session, {
    country: session.country, rewards, debriefing,
    unlocksWp: 0, weaponRefillSl: 0, usedSpares: {}, rpItems: [], researchUnits: [],
    affectedBoosters: [], affectedWagers: [], damages: [], autoRepair: false, repairs: [], compensation: 0,
  });
}
