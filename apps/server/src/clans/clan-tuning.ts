/** Typed content of tuning/clans.jsonc. */
import { TuningError, type TuningReader } from '../tuning/tuning-reader.ts';
import { roleCodeFromString, type ClanStats } from './clan-types.ts';

/** The clan statistics a preset clan starts with; the per-mode ratings (dr_era5_*) come from each clan's rating. */
export type PresetClanStats = Omit<ClanStats, 'dr_era5_arc' | 'dr_era5_hist' | 'dr_era5_sim'>;

const STAT_KEYS: readonly (keyof PresetClanStats)[] = [
  'akills_arc', 'akills_hist', 'akills_sim', 'gkills_arc', 'gkills_hist', 'gkills_sim',
  'deaths_arc', 'deaths_hist', 'deaths_sim', 'ftime_arc', 'ftime_hist', 'ftime_sim',
];

export interface ModeTriple {
  readonly arc: number;
  readonly hist: number;
  readonly sim: number;
}

export interface PresetMember {
  readonly uid: string;
  readonly nick: string;
  readonly role: number;
  readonly title: string;
  readonly icon: string;
  readonly unit: string;
  readonly activity: number;
}

export interface PresetFillerMembers {
  readonly activityMin: number;
  readonly activityMax: number;
  readonly uidBase: number;
  readonly uidStride: number;
  readonly callsigns: readonly string[];
  readonly titles: readonly string[];
  readonly icons: readonly string[];
  readonly units: readonly string[];
}

export interface PresetClan {
  readonly id: string;
  readonly tag: string;
  readonly name: string;
  readonly type: 'normal' | 'battalion';
  readonly slogan: string;
  readonly desc: string;
  readonly announcement: string;
  readonly region: string;
  readonly autoAccept: boolean;
  readonly createdAfterDays: number;
  readonly targetMemberCount: number;
  readonly rating: ModeTriple;
  readonly members: readonly PresetMember[];
}

export interface ClanTuning {
  readonly activity: {
    readonly maxPerPeriod: number;
    readonly squadronRpPerFullPeriod: number;
    readonly rewardPeriodDays: number;
    readonly historyDepthDays: number;
    readonly rpPerActivityPoint: number;
    readonly startingActivity: number;
    readonly startingPeriods: number;
  };
  readonly memberLimits: { readonly normal: number; readonly battalionInitial: number };
  readonly leaderboard: { readonly activityMultiplier: number; readonly maxActivity: number };
  readonly firstNewClanId: number;
  readonly playerRating: { readonly founder: ModeTriple; readonly joiner: ModeTriple };
  readonly presetClans: {
    readonly createdDaysAgo: number;
    readonly memberJoinSpacingMinutes: number;
    readonly npcHistoryPeriods: number;
    readonly fillerMembers: PresetFillerMembers;
    readonly stats: PresetClanStats;
    readonly memberRating: { readonly step: ModeTriple; readonly floor: ModeTriple };
    readonly clans: readonly PresetClan[];
  };
}

export function readClanTuning(file: TuningReader): ClanTuning {
  const activity = file.object('activity');
  const maxPerPeriod = activity.int('maxPerPeriod', { min: 1 });
  const limits = file.object('memberLimits');
  const leaderboard = file.object('leaderboard');
  const preset = file.object('presetClans');
  const stats = preset.object('stats');
  const rating = preset.object('memberRating');
  return {
    activity: {
      maxPerPeriod,
      squadronRpPerFullPeriod: activity.int('squadronRpPerFullPeriod', { min: 0 }),
      rewardPeriodDays: activity.int('rewardPeriodDays', { min: 1 }),
      historyDepthDays: activity.int('historyDepthDays', { min: 1 }),
      rpPerActivityPoint: activity.int('rpPerActivityPoint', { min: 1 }),
      startingActivity: activity.int('startingActivity', { min: 0, max: maxPerPeriod }),
      startingPeriods: activity.int('startingPeriods', { min: 0 }),
    },
    memberLimits: { normal: limits.int('normal', { min: 1 }), battalionInitial: limits.int('battalionInitial', { min: 1 }) },
    leaderboard: { activityMultiplier: leaderboard.number('activityMultiplier', { min: 0 }), maxActivity: leaderboard.int('maxActivity', { min: 0 }) },
    firstNewClanId: file.int('firstNewClanId', { min: 1 }),
    playerRating: { founder: triple(file.object('playerRating').object('founder')), joiner: triple(file.object('playerRating').object('joiner')) },
    presetClans: {
      createdDaysAgo: preset.int('createdDaysAgo', { min: 0 }),
      memberJoinSpacingMinutes: preset.int('memberJoinSpacingMinutes', { min: 0 }),
      npcHistoryPeriods: preset.int('npcHistoryPeriods', { min: 0 }),
      fillerMembers: readFillerMembers(preset.object('fillerMembers'), maxPerPeriod),
      stats: Object.fromEntries(STAT_KEYS.map((key) => [key, stats.int(key, { min: 0 })])) as unknown as PresetClanStats,
      memberRating: { step: triple(rating.object('step')), floor: triple(rating.object('floor')) },
      clans: preset.list('clans', readPresetClan),
    },
  };
}

function readFillerMembers(entry: TuningReader, maxPerPeriod: number): PresetFillerMembers {
  const activityMin = entry.int('activityMin', { min: 0, max: maxPerPeriod });
  const activityMax = entry.int('activityMax', { min: activityMin, max: maxPerPeriod });
  const callsigns = entry.stringList('callsigns');
  const titles = entry.stringList('titles');
  const icons = entry.stringList('icons');
  const units = entry.stringList('units');
  if (callsigns.length === 0 || titles.length === 0 || icons.length === 0 || units.length === 0) {
    throw new TuningError('tuning file clans.jsonc: presetClans.fillerMembers callsigns, titles, icons, and units must be non-empty');
  }
  return {
    activityMin,
    activityMax,
    uidBase: entry.int('uidBase', { min: 1 }),
    uidStride: entry.int('uidStride', { min: 1 }),
    callsigns,
    titles,
    icons,
    units,
  };
}

function readPresetClan(entry: TuningReader): PresetClan {
  const type = entry.string('type');
  if (type !== 'normal' && type !== 'battalion') throw new TuningError(`tuning file clans.jsonc: clan type must be normal or battalion (found "${type}")`);
  const members = entry.list('members', readPresetMember);
  if (members.length === 0) throw new TuningError(`tuning file clans.jsonc: preset clan ${entry.string('id')} needs at least one member (the first is its leader)`);
  const rawTarget = entry.has('targetMemberCount') ? entry.int('targetMemberCount', { min: 1 }) : members.length;
  return {
    id: entry.string('id'),
    tag: entry.string('tag'),
    name: entry.string('name'),
    type,
    slogan: entry.string('slogan'),
    desc: entry.string('desc'),
    announcement: entry.string('announcement'),
    region: entry.string('region'),
    autoAccept: entry.bool('autoAccept'),
    createdAfterDays: entry.int('createdAfterDays', { min: 0 }),
    targetMemberCount: Math.max(members.length, rawTarget),
    rating: triple(entry.object('rating')),
    members,
  };
}

function readPresetMember(member: TuningReader): PresetMember {
  const roleName = member.string('role');
  const role = roleCodeFromString(roleName);
  if (role === undefined) throw new TuningError(`tuning file clans.jsonc: unknown member role "${roleName}"`);
  return {
    uid: member.string('uid'),
    nick: member.string('nick'),
    role,
    title: member.string('title'),
    icon: member.string('icon'),
    unit: member.string('unit'),
    activity: member.int('activity', { min: 0 }),
  };
}

function triple(entry: TuningReader): ModeTriple {
  return { arc: entry.int('arc'), hist: entry.int('hist'), sim: entry.int('sim') };
}
