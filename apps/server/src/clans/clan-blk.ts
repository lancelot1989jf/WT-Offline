/**
 * DataBlock serializers for squadron (clan) char actions:
 * - `cln_clan_get`                  full clan info (`clanInfoTable.nut` + `0xeb9f60`)
 * - `cln_clan_get_leaderboard` /
 *   `cln_clan_find_by_prefix`       leaderboard / search rows (`clansModalHandler.nut`)
 * - `cln_clans_list_get_short_info` short info blocks (`clanInfo.nut`)
 * - `cln_clan_get_log`              paginated clan event log (`clanRequests.nut`)
 */
import type { BlkBlock, BlkParam } from '@wto/blk';
import type { ClanTuning } from './clan-tuning.ts';
import {
  totalPeriodActivityOf,
  type ClanLogEntry,
  type ClanMemberRecord,
  type ClanRecord,
  type ClanStats,
} from './clan-types.ts';

const CLAN_STAT_KEYS: ReadonlyArray<keyof ClanStats> = [
  'dr_era5_arc', 'dr_era5_hist', 'dr_era5_sim',
  'akills_arc', 'akills_hist', 'akills_sim',
  'gkills_arc', 'gkills_hist', 'gkills_sim',
  'deaths_arc', 'deaths_hist', 'deaths_sim',
  'ftime_arc', 'ftime_hist', 'ftime_sim',
];

const OPTIONAL_LOG_STRING_KEYS: ReadonlyArray<keyof Omit<ClanLogEntry, 'id' | 'ev' | 'timeSec' | 'uId' | 'uN'>> = [
  'uid', 'nick', 'role', 'old', 'new', 'name', 'type', 'tag', 'desc', 'slogan', 'region', 'announcement', 'status', 'comments',
];

export function toClanInfoBlk(clan: ClanRecord, tuning: ClanTuning, nowSec = Math.floor(Date.now() / 1000)): BlkBlock {
  const todayDay = Math.floor(nowSec / 86400);
  const { maxPerPeriod, squadronRpPerFullPeriod, rewardPeriodDays, historyDepthDays } = tuning.activity;
  // `clanInfoTable.nut:269` passes `nextRewardDayId` straight to `time.buildDateTimeStr`
  // (`clanAverageActivityModal.nut:60-62`), which expects a Unix timestamp in seconds.
  // `clan_get_clan_info` (`aces.exe` 0x1787130) returns the raw DataBlock, and Squirrel
  // `sqDataBlock` (`0x460da35`) pushes `TYPE_INT64` as a 64-bit integer.
  const anchorDay = clan.lastRewardDay ?? todayDay;
  const candidateNextDay = anchorDay + rewardPeriodDays;
  const nextRewardDay = candidateNextDay > todayDay ? candidateNextDay : todayDay + rewardPeriodDays;
  const nextRewardSec = nextRewardDay * 86400;
  return {
    name: '',
    params: [
      str('_id', clan.id),
      str('name', clan.name),
      str('tag', clan.tag),
      str('lastPaidTag', clan.lastPaidTag),
      str('slogan', clan.slogan),
      str('desc', clan.desc),
      str('region', clan.region),
      str('announcement', clan.announcement),
      int('cdate', clan.cdateSec),
      str('status', clan.status),
      int('mlimit', clan.mlimit),
      str('changed_by_nick', clan.changedByNick),
      str('changed_by_uid', clan.changedByUid),
      int('changed_time', clan.changedTimeSec),
      int('mspent', clan.mspent),
      int('region_last_updated', clan.regionLastUpdatedSec),
      str('type', clan.type),
      bool('autoaccept', clan.autoaccept),
      int('maxActivityPerPeriod', maxPerPeriod),
      int('maxClanActivity', squadronRpPerFullPeriod),
      int('rewardPeriodDays', rewardPeriodDays),
      bool('expRewardEnabled', true),
      int('historyDepth', historyDepthDays),
      int64('nextRewardDayId', BigInt(nextRewardSec)),
    ],
    blocks: [
      buildAstatBlock(clan, tuning),
      buildMembershipReqBlock(clan),
      ...clan.members.map(memberToBlk),
      buildMemberRatingsBlock(clan),
      { name: 'activity', params: [], blocks: clan.members.map((m) => buildMemberActivityBlock(m, todayDay)) },
      ...clan.candidates.map((c) => ({
        name: 'candidates',
        params: [str('uid', c.uid), str('nick', c.nick), str('comment', c.comment), int('date', c.dateSec)],
        blocks: [],
      })),
      ...clan.blacklist.map((b) => ({
        name: 'blacklist',
        params: [
          str('uid', b.uid), str('nick', b.nick),
          str('initiator_uid', b.initiatorUid), str('initiator_nick', b.initiatorNick),
          str('comments', b.comments), int('date', b.dateSec),
        ],
        blocks: [],
      })),
      ...clan.bestRewards.map((r) => ({
        name: 'clanBestRewards',
        params: [str('seasonName', r.seasonName), str('title', r.title)],
        blocks: [],
      })),
    ],
  };
}

export function toClanLeaderboardRowBlk(clan: ClanRecord, pos: number, tuning: ClanTuning): BlkBlock {
  const periodAct = totalPeriodActivityOf(clan, tuning);
  return {
    name: 'clan',
    params: [
      str('_id', clan.id),
      str('name', clan.name),
      str('tag', clan.tag),
      str('slogan', clan.slogan),
      str('desc', clan.desc),
      str('region', clan.region),
      str('type', clan.type),
      str('status', clan.status),
      bool('autoaccept', clan.autoaccept),
      int('mlimit', clan.mlimit),
      int('members_cnt', clan.members.length),
      int('pos', pos),
      int('activity', periodAct),
      int('clan_activity_by_periods', periodAct),
      ...statParams(clan.stats),
    ],
    blocks: [buildAstatBlock(clan, tuning), buildMembershipReqBlock(clan)],
  };
}

export function toClanShortInfoBlk(clan: ClanRecord, tuning: ClanTuning): BlkBlock {
  return {
    name: clan.id,
    params: [
      str('_id', clan.id),
      str('name', clan.name),
      str('tag', clan.tag),
      str('type', clan.type),
      str('slogan', clan.slogan),
      str('region', clan.region),
      str('status', clan.status),
      int('mlimit', clan.mlimit),
      int('members_cnt', clan.members.length),
    ],
    blocks: [buildAstatBlock(clan, tuning)],
  };
}

export function toClanLogBlk(
  clan: ClanRecord,
  count: number,
  eventsFilter?: string,
  lastMark?: string,
): BlkBlock {
  const allowedEvents = eventsFilter
    ? new Set(eventsFilter.split(';').map((s) => s.trim()).filter(Boolean))
    : undefined;
  const maxId = lastMark && /^\d+$/.test(lastMark) ? Number(lastMark) : Number.MAX_SAFE_INTEGER;

  const sorted = [...clan.logs]
    .filter((entry) => entry.id < maxId && (!allowedEvents || allowedEvents.has(entry.ev)))
    .sort((a, b) => b.id - a.id);

  const page = sorted.slice(0, Math.max(1, count));
  const nextMark = sorted.length > page.length ? String(page[page.length - 1]!.id) : '';
  return {
    name: '',
    params: nextMark ? [str('lastMark', nextMark)] : [],
    blocks: page.map(logEntryToBlk),
  };
}

function memberToBlk(m: ClanMemberRecord): BlkBlock {
  return {
    name: 'members',
    params: [str('uid', m.uid), str('nick', m.nick), int('role', m.role), int('date', m.joinDateSec)],
    blocks: [],
  };
}

function buildMemberRatingsBlock(clan: ClanRecord): BlkBlock {
  return {
    name: 'member_ratings',
    params: [],
    blocks: clan.members.map((m) => ({
      name: m.uid,
      params: [int('dr_era5_arc', m.ratingArc), int('dr_era5_hist', m.ratingHist), int('dr_era5_sim', m.ratingSim)],
      blocks: [],
    })),
  };
}

function buildMembershipReqBlock(clan: ClanRecord): BlkBlock {
  return clan.membershipReqBlk
    ? { ...structuredClone(clan.membershipReqBlk), name: 'membership_req' }
    : { name: 'membership_req', params: [], blocks: [] };
}

function logEntryToBlk(entry: ClanLogEntry): BlkBlock {
  const params: BlkParam[] = [
    str('ev', entry.ev),
    int('time', entry.timeSec),
    str('uId', entry.uId),
    str('uN', entry.uN),
  ];
  for (const key of OPTIONAL_LOG_STRING_KEYS) {
    const val = entry[key];
    if (val !== undefined) params.push(str(key, val));
  }
  return { name: 'log', params, blocks: [] };
}

function buildAstatBlock(clan: ClanRecord, tuning: ClanTuning): BlkBlock {
  const periodAct = totalPeriodActivityOf(clan, tuning);
  return {
    name: 'astat',
    params: [
      int('activity', periodAct),
      int('clan_activity_by_periods', periodAct),
      ...statParams(clan.stats),
    ],
    blocks: [],
  };
}

function statParams(stats: ClanStats): BlkParam[] {
  return CLAN_STAT_KEYS.map((key) => int(key, stats[key]));
}

function buildMemberActivityBlock(member: ClanMemberRecord, todayDay: number): BlkBlock {
  const periods = member.periods.length > 0
    ? member.periods
    : (member.curActivity > 0 ? [{ day: todayDay, activity: member.curActivity, exp: 0 }] : []);

  return {
    name: member.uid,
    params: [
      int('cur', member.curActivity),
      int('total', member.totalActivity),
      int('activity', member.curActivity),
      int('exp', member.earnedSquadronExp),
    ],
    blocks: [
      { name: 'history', params: periods.map((p) => int(String(p.day), p.activity)), blocks: [] },
      {
        name: 'expActivity',
        params: [],
        blocks: periods.map((p) => ({
          name: String(p.day),
          params: [int('activity', p.activity), int('exp', p.exp), int('expRewardBase', p.exp), int('expBoost', 0)],
          blocks: [],
        })),
      },
    ],
  };
}

function str(name: string, value: string): BlkParam {
  return { name, value: { type: 'string', value } };
}

function int(name: string, value: number): BlkParam {
  return { name, value: { type: 'int', value: Math.trunc(value) } };
}

function int64(name: string, value: bigint): BlkParam {
  return { name, value: { type: 'int64', value } };
}

function bool(name: string, value: boolean): BlkParam {
  return { name, value: { type: 'bool', value } };
}
