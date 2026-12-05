/**
 * Squadron (clan) battle season schedule matching `char.vromfs.bin` `config/clan_rewards.blk`
 * (`seasons{}`): six bi-monthly UTC seasons per year starting on the 1st of Jan, Mar, May,
 * Jul, Sep, and Nov at 00:00:00 UTC.
 *
 * Wire contract verified in stock `aces.exe` (2.61.0.58):
 * - `GameSaveData::onAsyncEconTransComplete` (`0xebc33c..0xebc7b4`) reads four top-level
 *   profile parameters on every profile-returning char transaction:
 *   - `clanDuelNextReward:i64` (`0xebc731..0xebc745`, `DataBlock::getInt64`) -> `rewardDay`
 *   - `clanSeasonStart:i64`    (`0xebc755..0xebc769`, `DataBlock::getInt64`) -> `startDay`
 *   - `clanSeasonOrdinal:i`    (`0xebc778..0xebc78c`, `DataBlock::getInt`)   -> `ordinalNumber`
 *   - `clanSeasonInYear:i`     (`0xebc79a..0xebc7ae`, `DataBlock::getInt`)   -> `numberInYear`
 * - `clan_get_current_season_info` (`0x178aff0..0x178b227`) exposes those four fields verbatim.
 * - `gui.vromfs.bin` `scripts/clans/clanseasons.nut:45-54` formats the title using
 *   `unixtime_to_utc_timetbl(info.startDay).year` and `info.numberInYear + 1`
 *   (`CLAN_SEASON_NUM_IN_YEAR_SHIFT = 1`, yielding Roman numerals `I`..`VI`), and formats the
 *   end time with `time.buildDateTimeStr(info.rewardDay, false, false)`.
 */

export interface ClanSeasonInfo {
  /** UTC 00:00:00 start of the active season as Unix seconds. */
  readonly startDaySec: number;
  /** UTC 00:00:00 end/reward timestamp of the active season (start of next season) as Unix seconds. */
  readonly rewardDaySec: number;
  /** Zero-based season index within the UTC year (`0..5`, displayed as `I..VI`). */
  readonly numberInYear: number;
  /** Monotonic positive ordinal season number across years. */
  readonly ordinalNumber: number;
}

/** Season start month/day pairs from `char.vromfs.bin` `config/clan_rewards.blk` `seasons{}`. */
export const CLAN_SEASON_STARTS: ReadonlyArray<{ readonly month: number; readonly day: number }> = [
  { month: 1, day: 1 },
  { month: 3, day: 1 },
  { month: 5, day: 1 },
  { month: 7, day: 1 },
  { month: 9, day: 1 },
  { month: 11, day: 1 },
];

const SEASON_ORDINAL_BASE_YEAR = 2016;

/** Compute the active squadron battle season for a given Unix timestamp in seconds. */
export function currentClanSeason(nowSec = Math.floor(Date.now() / 1000)): ClanSeasonInfo {
  const now = new Date(Math.trunc(nowSec) * 1000);
  const year = now.getUTCFullYear();
  const seasonCount = CLAN_SEASON_STARTS.length;

  let activeIndex = 0;
  let startSec = Date.UTC(year, CLAN_SEASON_STARTS[0]!.month - 1, CLAN_SEASON_STARTS[0]!.day) / 1000;

  for (let i = seasonCount - 1; i >= 0; i--) {
    const entry = CLAN_SEASON_STARTS[i]!;
    const candidateSec = Date.UTC(year, entry.month - 1, entry.day) / 1000;
    if (nowSec >= candidateSec) {
      activeIndex = i;
      startSec = candidateSec;
      break;
    }
  }

  const nextIndex = (activeIndex + 1) % seasonCount;
  const nextYear = activeIndex + 1 >= seasonCount ? year + 1 : year;
  const nextEntry = CLAN_SEASON_STARTS[nextIndex]!;
  const rewardSec = Date.UTC(nextYear, nextEntry.month - 1, nextEntry.day) / 1000;

  const ordinalNumber = Math.max(1, (year - SEASON_ORDINAL_BASE_YEAR) * seasonCount + activeIndex + 1);

  return {
    startDaySec: startSec,
    rewardDaySec: rewardSec,
    numberInYear: activeIndex,
    ordinalNumber,
  };
}
