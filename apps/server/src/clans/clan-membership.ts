/**
 * Squadron membership, candidate moderation, role changes, blacklist, and event-log helpers.
 */
import type { ClanTuning } from './clan-tuning.ts';
import type { Account } from '../accounts/account-store.ts';
import { ACCEPTED, refused, type RuleOutcome } from '../research/rule-outcome.ts';
import { buildDefaultPeriods } from './clan-seeds.ts';
import {
  ClanRole,
  isAssignableClanRole,
  roleNameOf,
  type ClanLogEntry,
  type ClanRecord,
} from './clan-types.ts';

export interface MembershipRequestQuery {
  readonly clanId?: string | undefined;
  readonly clanName?: string | undefined;
  readonly clanTag?: string | undefined;
  readonly cancel?: boolean | undefined;
  readonly comment?: string | undefined;
}

export function hasClanManageRight(clan: ClanRecord, userId: string): boolean {
  const role = clan.members.find((m) => m.uid === userId)?.role;
  return role === ClanRole.LEADER || role === ClanRole.DEPUTY || role === ClanRole.CLANADMIN;
}

export function hasClanOfficerRight(clan: ClanRecord, userId: string): boolean {
  const role = clan.members.find((m) => m.uid === userId)?.role;
  return role === ClanRole.LEADER || role === ClanRole.DEPUTY || role === ClanRole.OFFICER || role === ClanRole.CLANADMIN;
}

export function appendClanLog(clan: ClanRecord, entry: Omit<ClanLogEntry, 'id'>): void {
  const nextId = clan.logs.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  clan.logs.push({ id: nextId, ...entry });
}

export function clearCandidateEverywhere(clans: readonly ClanRecord[], userId: string): void {
  for (const clan of clans) {
    clan.candidates = clan.candidates.filter((c) => c.uid !== userId);
  }
}

export function addMemberToClan(
  clan: ClanRecord,
  uid: string,
  nick: string,
  role: number,
  initiatorUid: string,
  initiatorNick: string,
  nowSec: number,
  tuning: ClanTuning,
): void {
  if (clan.members.some((m) => m.uid === uid)) return;
  const periods = buildDefaultPeriods(Math.floor(nowSec / 86400), tuning);
  const curActivity = Math.min(tuning.activity.maxPerPeriod, tuning.activity.startingActivity);
  const periodActivitySum = periods.reduce((s, p) => s + p.activity, 0);
  clan.members.push({
    uid,
    nick,
    role,
    joinDateSec: nowSec,
    curActivity,
    totalActivity: periods.length > 0 ? periodActivitySum : curActivity,
    earnedSquadronExp: periods.reduce((s, p) => s + p.exp, 0),
    ratingArc: tuning.playerRating.joiner.arc,
    ratingHist: tuning.playerRating.joiner.hist,
    ratingSim: tuning.playerRating.joiner.sim,
    periods,
  });
  appendClanLog(clan, {
    ev: 'add',
    timeSec: nowSec,
    uId: initiatorUid,
    uN: initiatorNick,
    uid,
    nick,
    role: roleNameOf(role),
  });
}

export function requestOrCancelMembershipInState(
  clans: readonly ClanRecord[],
  targetClan: ClanRecord | undefined,
  alreadyInClan: boolean,
  account: Account,
  query: MembershipRequestQuery,
  nowSec: number,
  tuning: ClanTuning,
): { readonly outcome: RuleOutcome; readonly mutated: boolean } {
  if (query.cancel || (!query.clanId && !query.clanName && !query.clanTag) || query.clanId === '-1') {
    clearCandidateEverywhere(clans, account.userId);
    return { outcome: ACCEPTED, mutated: true };
  }
  if (alreadyInClan) return { outcome: refused('NOT_AVAILABLE'), mutated: false };
  if (!targetClan || targetClan.status === 'closed' || targetClan.members.length >= targetClan.mlimit) {
    return { outcome: refused('NOT_AVAILABLE'), mutated: false };
  }
  if (targetClan.blacklist.some((b) => b.uid === account.userId)) {
    return { outcome: refused('NOT_AVAILABLE'), mutated: false };
  }

  clearCandidateEverywhere(clans, account.userId);
  if (targetClan.autoaccept) {
    addMemberToClan(targetClan, account.userId, account.nick, ClanRole.REGULAR, account.userId, account.nick, nowSec, tuning);
  } else {
    targetClan.candidates.push({
      uid: account.userId,
      nick: account.nick,
      comment: query.comment ?? '',
      dateSec: nowSec,
    });
  }
  return { outcome: ACCEPTED, mutated: true };
}

export function leaveClanInState(
  clans: ClanRecord[],
  clan: ClanRecord | undefined,
  account: Account,
  nowSec: number,
): { readonly outcome: RuleOutcome; readonly nextClans: ClanRecord[] } {
  if (!clan) return { outcome: refused('NOT_AVAILABLE'), nextClans: clans };
  clan.members = clan.members.filter((m) => m.uid !== account.userId);
  if (clan.members.length === 0) {
    return { outcome: ACCEPTED, nextClans: clans.filter((c) => c.id !== clan.id) };
  }
  if (!clan.members.some((m) => m.role === ClanRole.LEADER)) {
    clan.members[0] = { ...clan.members[0]!, role: ClanRole.LEADER };
  }
  appendClanLog(clan, {
    ev: 'rem',
    timeSec: nowSec,
    uId: account.userId,
    uN: account.nick,
    uid: account.userId,
    nick: account.nick,
  });
  return { outcome: ACCEPTED, nextClans: clans };
}

export function acceptCandidateOnClan(
  allClans: readonly ClanRecord[],
  clan: ClanRecord | undefined,
  initiator: Account,
  targetUid: string,
  targetNick: string,
  role: number,
  nowSec: number,
  tuning: ClanTuning,
): boolean {
  if (!clan || !hasClanOfficerRight(clan, initiator.userId) || clan.members.length >= clan.mlimit) return false;
  const cand = clan.candidates.find((c) => c.uid === targetUid);
  if (!cand) return false;
  if (allClans.some((c) => c.members.some((m) => m.uid === targetUid))) return false;
  const assignedRole = isAssignableClanRole(clan.type, role) ? role : ClanRole.REGULAR;
  clearCandidateEverywhere(allClans, targetUid);
  addMemberToClan(clan, targetUid, cand.nick || targetNick, assignedRole, initiator.userId, initiator.nick, nowSec, tuning);
  return true;
}

export function rejectCandidateOnClan(
  clan: ClanRecord | undefined,
  initiator: Account,
  targetUid: string,
  comments: string,
  nowSec: number,
): boolean {
  if (!clan || !hasClanOfficerRight(clan, initiator.userId)) return false;
  const cand = clan.candidates.find((c) => c.uid === targetUid);
  if (!cand) return false;
  clan.candidates = clan.candidates.filter((c) => c.uid !== targetUid);
  appendClanLog(clan, {
    ev: 'reject_candidate',
    timeSec: nowSec,
    uId: initiator.userId,
    uN: initiator.nick,
    uid: cand.uid,
    nick: cand.nick,
    comments,
  });
  return true;
}

export function dismissMemberOnClan(
  clan: ClanRecord | undefined,
  initiator: Account,
  targetUid: string,
  comments: string,
  nowSec: number,
): boolean {
  if (!clan || !hasClanOfficerRight(clan, initiator.userId) || targetUid === initiator.userId) return false;
  const member = clan.members.find((m) => m.uid === targetUid);
  if (!member || member.role === ClanRole.LEADER) return false;
  clan.members = clan.members.filter((m) => m.uid !== targetUid);
  appendClanLog(clan, {
    ev: 'rem',
    timeSec: nowSec,
    uId: initiator.userId,
    uN: initiator.nick,
    uid: member.uid,
    nick: member.nick,
    comments,
  });
  return true;
}

export function changeMemberRoleOnClan(
  clan: ClanRecord | undefined,
  initiator: Account,
  targetUid: string,
  newRole: number,
  nowSec: number,
): boolean {
  if (!clan || !hasClanManageRight(clan, initiator.userId) || targetUid === initiator.userId) return false;
  const initiatorIdx = clan.members.findIndex((m) => m.uid === initiator.userId);
  const targetIdx = clan.members.findIndex((m) => m.uid === targetUid);
  if (initiatorIdx < 0 || targetIdx < 0) return false;

  const initiatorMember = clan.members[initiatorIdx]!;
  const prev = clan.members[targetIdx]!;

  if (newRole === ClanRole.LEADER) {
    if (initiatorMember.role !== ClanRole.LEADER) return false;
    const demotedRole = clan.type === 'battalion' ? ClanRole.OFFICER : ClanRole.DEPUTY;
    clan.members[initiatorIdx] = { ...initiatorMember, role: demotedRole };
    clan.members[targetIdx] = { ...prev, role: ClanRole.LEADER };
  } else {
    if (prev.role === ClanRole.LEADER || !isAssignableClanRole(clan.type, newRole)) return false;
    clan.members[targetIdx] = { ...prev, role: newRole };
  }

  appendClanLog(clan, {
    ev: 'role',
    timeSec: nowSec,
    uId: initiator.userId,
    uN: initiator.nick,
    uid: prev.uid,
    nick: prev.nick,
    old: roleNameOf(prev.role),
    new: roleNameOf(newRole),
  });
  return true;
}

export function editBlacklistOnClan(
  clan: ClanRecord | undefined,
  initiator: Account,
  targetUid: string,
  targetNick: string,
  add: boolean,
  comments: string,
  nowSec: number,
): boolean {
  if (!clan || !hasClanOfficerRight(clan, initiator.userId)) return false;
  if (add) {
    clan.candidates = clan.candidates.filter((c) => c.uid !== targetUid);
    const resolvedNick = targetNick || `Pilot_${targetUid}`;
    if (!clan.blacklist.some((b) => b.uid === targetUid)) {
      clan.blacklist.push({
        uid: targetUid,
        nick: resolvedNick,
        initiatorUid: initiator.userId,
        initiatorNick: initiator.nick,
        comments,
        dateSec: nowSec,
      });
    }
    appendClanLog(clan, {
      ev: 'add_to_blacklist',
      timeSec: nowSec,
      uId: initiator.userId,
      uN: initiator.nick,
      uid: targetUid,
      nick: resolvedNick,
      comments,
    });
  } else {
    const existing = clan.blacklist.find((b) => b.uid === targetUid);
    clan.blacklist = clan.blacklist.filter((b) => b.uid !== targetUid);
    appendClanLog(clan, {
      ev: 'remove_from_blacklist',
      timeSec: nowSec,
      uId: initiator.userId,
      uN: initiator.nick,
      uid: targetUid,
      nick: existing?.nick ?? targetNick,
      comments,
    });
  }
  return true;
}
