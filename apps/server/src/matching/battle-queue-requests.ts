/**
 * Matching-server RPC handlers for hangar battle-rating display and battle queueing:
 * - `wtmm_static.calc_ranks` (scripts/battlerating.nut:179)
 * - `match.enqueue` (scripts/matching/servicenotifications/match.nut:75)
 * - `match.leave_queue` (scripts/queue/queuestate.nut:28)
 * - `match.check_reconnect`
 */
import type { BlkBlock } from '@wto/blk';
import type { BattleMatchmakeContext } from '@wto/mods';
import { MAX_BATTLE_CREW_SLOTS } from '../battle/battle-extra-slots.ts';
import { economyDifficulty, type BattleEconomy } from '../battle/battle-economy.ts';
import type { BattleMatchmaker } from '../battle/battle-matchmaker.ts';
import { maxModeMrank, unitClassOfExpClass, unitClassOfTypeCode, type CraftRankEntry } from '../battle/battle-ranks.ts';
import type { BattleSession, BattleSessionStore } from '../battle/battle-session-store.ts';
import { DAILY_BACKUP, normalizeBackupUnitName, recordDailyBackupSpawn } from '../battle/battle-spares.ts';
import type { GameModes, OfferedGameMode } from '../game-modes/game-modes.ts';
import { INFANTRY_PLAYTEST_MODES } from '../game-modes/infantry-events.ts';
import { crewSlotVehicleOfCountry, crewVehiclesOfCountry } from '../profile/profile-crews.ts';
import { dailySparesLeft } from '../profile/profile-daily-spares.ts';
import { hasInfantryAccess } from '../profile/profile-entitlements.ts';
import { vehicleMrankDelta } from '../profile/profile-hangar.ts';
import { spareCount } from '../profile/profile-vehicle-state.ts';
import type { PlayerProfiles } from '../profile/player-profiles.ts';
import { serverTimeNow } from '../profile/server-time.ts';
import { battleLaunchNotify, type BattleBackupAllowance, type BattleLaunchNotify } from './battle-launch-notify.ts';
import type { MatchingRequestHandler } from './matching-requests.ts';

export interface BattleQueueDependencies {
  readonly gameModes: GameModes;
  readonly profiles: PlayerProfiles;
  readonly matchmaker: BattleMatchmaker;
  readonly sessions: BattleSessionStore;
  readonly economy: BattleEconomy;
  readonly infantryEntitlements?: readonly string[];
  readonly kivuPlaytestUserId?: string;
  readonly notifyLaunch: (userId: string, payload: BattleLaunchNotify) => void;
  readonly onBeforeMatchmake?: (ctx: BattleMatchmakeContext) => void;
}

export function battleQueueRequests(deps: BattleQueueDependencies): Array<[string, MatchingRequestHandler]> {
  const infantryMaps = deps.kivuPlaytestUserId ? INFANTRY_PLAYTEST_MODES.flatMap((name) => {
    const mode = deps.gameModes.byName(name);
    return mode?.declaration.providedInfantry?.fillMissionSlots ? [mode] : [];
  }) : [];
  let infantryStarted = false;
  return [
    ['wtmm_static.calc_ranks', (request) => answerCalcRanks(request.params, deps.gameModes)],
    ['match.enqueue', (request, session) => handleEnqueue(request.params, session, deps)],
    ['wto_battle.list_infantry_playtests', (_request, session) => {
      const userId = session.authenticatedUserId();
      if (!userId || userId !== deps.kivuPlaytestUserId || infantryMaps.length === 0) return { available: false };
      return { available: true, maps: infantryMaps.map(({ declaration }) => ({
        modeId: declaration.gameModeId, locName: declaration.locName,
      })) };
    }],
    ['wto_battle.start_kivu_playtest', ({ params }, session) => {
      const userId = session.authenticatedUserId();
      if (!userId || userId !== deps.kivuPlaytestUserId || infantryStarted || infantryMaps.length === 0)
        return { available: false };
      const requestedMode = params.modeId === undefined
        ? infantryMaps.find(({ declaration }) => declaration.name === INFANTRY_PLAYTEST_MODES[0])
        : infantryMaps.find(({ declaration }) => declaration.gameModeId === params.modeId);
      const rawCountry = params.country;
      const country = typeof rawCountry === 'string' && !rawCountry.startsWith('country_')
        ? `country_${rawCountry}` : rawCountry;
      if (!requestedMode || typeof country !== 'string'
        || !requestedMode.declaration.providedInfantry?.unitsByCountry.has(country)) {
        session.note('rejected: invalid local infantry map or country');
        return { available: true, error: 'BAD_PARAMS' };
      }
      const result = handleEnqueue({
        game_mode_id: requestedMode.declaration.gameModeId, players: { [userId]: { country } },
      }, session, deps, requestedMode);
      if (!result.error) infantryStarted = true;
      return { available: true, ...result };
    }],
    ['match.leave_queue', (_request, session) => {
      const userId = session.authenticatedUserId();
      if (userId) deps.sessions.cancelPendingForUser(userId);
      return {};
    }],
    ['match.check_reconnect', () => ({})],
    ['wto_battle.daily_spare', ({ params }, connection) => {
      const userId = connection.authenticatedUserId();
      if (!userId) return { error: 'AUTH_REQ_ERROR' };
      const { sessionId, slot, unit } = params;
      if (typeof sessionId !== 'string' || typeof slot !== 'number' || typeof unit !== 'string') {
        return { error: 'BAD_PARAMS' };
      }
      const battle = deps.sessions.findForUser(sessionId, userId);
      const normalizedUnit = normalizeBackupUnitName(unit);
      if (!battle || battle.settled || battle.spareSlots?.get(slot) !== normalizedUnit) return { error: 'BAD_PARAMS' };
      deps.profiles.updateWhen(userId, (profile) => recordDailyBackupSpawn(profile, battle, { slot, unit: normalizedUnit, backup: DAILY_BACKUP }));
      return {};
    }],
  ];
}

function answerCalcRanks(params: Readonly<Record<string, unknown>>, gameModes: GameModes): Record<string, unknown> {
  const mode = typeof params.gameModeId === 'number' ? gameModes.byId(params.gameModeId) : undefined;
  const players = Array.isArray(params.players) ? params.players : [];
  const answer: Record<string, Array<{ mrank: number }>> = {};
  for (const rawPlayer of players) {
    if (!isRecord(rawPlayer) || typeof rawPlayer.name !== 'string' || !rawPlayer.name) continue;
    const crafts = parsePlayerCrafts(rawPlayer.crafts);
    const slot = typeof rawPlayer.slot === 'number' && Number.isInteger(rawPlayer.slot) ? rawPlayer.slot : -1;
    const singleSlotCraft = mode?.declaration.multiSlot === false && slot >= 0 && slot < crafts.length
      ? crafts[slot]
      : undefined;
    const scopedCrafts = singleSlotCraft && singleSlotCraft.unitClass === mode?.declaration.requiredClass
      ? [singleSlotCraft]
      : crafts;
    const mrank = mode?.declaration.providedInfantry?.minMrank ?? (mode
      ? maxModeMrank(scopedCrafts, mode.declaration.requiredClass, mode.declaration.allowedClasses)
      : scopedCrafts.reduce((max, craft) => Math.max(max, craft.mrank), 0));
    answer[rawPlayer.name] = [{ mrank }];
  }
  return answer;
}

function handleEnqueue(
  params: Readonly<Record<string, unknown>>,
  session: { authenticatedUserId(): string | undefined; note(text: string): void },
  deps: BattleQueueDependencies,
  kivuPlaytest?: OfferedGameMode,
): Record<string, unknown> {
  const userId = session.authenticatedUserId();
  if (!userId) {
    session.note('rejected: matching session is not authenticated');
    return { error: 'AUTH_REQ_ERROR' };
  }
  const requestedModes = resolveQueuedModes(params, deps.gameModes);
  if (requestedModes.length === 0) {
    session.note('rejected: unknown game mode');
    return { error: 'UNKNOWN_GAME_MODE' };
  }
  const playerEntry = extractPlayerEntry(params, userId);
  if (!playerEntry) {
    session.note('rejected: missing player country in match.enqueue');
    return { error: 'BAD_PARAMS' };
  }
  const profile = deps.profiles.profileOf(userId);
  const modes = requestedModes.some(({ declaration }) => declaration.providedInfantry)
    && !hasInfantryAccess(profile, deps.infantryEntitlements ?? [])
    ? requestedModes.filter((mode) => !mode.declaration.providedInfantry || mode === kivuPlaytest)
    : requestedModes;
  if (modes.length === 0) {
    session.note('rejected: missing active infantry entitlement');
    return { error: 'AUTH_REQ_ERROR' };
  }
  const slotVehicles = crewVehiclesOfCountry(profile, playerEntry.country);
  const idInCountry = playerEntry.selectedSlot;
  const selectedSlotVehicle = idInCountry === undefined ? undefined : crewSlotVehicleOfCountry(profile, playerEntry.country, idInCountry);
  deps.onBeforeMatchmake?.({
    userId,
    eventName: modes[0]!.declaration.name,
    request: params as Record<string, unknown>,
  });
  const outcome = deps.matchmaker.enqueue({
    userId,
    mode: modes[0]!,
    modes,
    country: playerEntry.country,
    slotVehicles,
    mrankDeltas: new Map(slotVehicles.map((vehicle) => [vehicle, vehicleMrankDelta(profile, vehicle)])),
    ...(idInCountry !== undefined && selectedSlotVehicle ? { selectedSlot: { idInCountry, unitName: selectedSlotVehicle } } : {}),
    bannedMissions: playerEntry.bannedMissions,
    dislikedMissions: playerEntry.dislikedMissions,
  });
  if (!outcome.ok) {
    session.note(`rejected: ${outcome.error}`);
    return { error: outcome.error };
  }
  const { launch } = outcome;
  session.note(`mode=${launch.modeName}, mission=${launch.missionName}, mrank=${launch.minMrank}..${launch.maxMrank}`);
  const playerVehicles = new Set([
    ...(launch.selectedSlot ? [launch.selectedSlot.unitName] : slotVehicles),
    ...launch.extraBattleSlots.map((slot) => slot.unitName),
  ]);
  setImmediate(() => {
    if (!deps.sessions.isPending(userId, launch.sessionId)) return;
    deps.sessions.clearPending(userId, launch.sessionId);
    const battle = deps.sessions.findForUser(launch.sessionId, userId);
    if (!battle) return;
    const awards = deps.economy.bannerParams(battle.providedUnit ? [] : playerVehicles,
      economyDifficulty(battle.difficulty), battle.modeName);
    const backups = launch.allowSpares ? configureBattleBackups(battle, profile) : undefined;
    deps.notifyLaunch(userId, battleLaunchNotify(launch, awards, deps.economy.missionScores(battle.modeName), backups,
      kivuPlaytest?.declaration.gameModeId === launch.modeId));
  });
  return {};
}

function configureBattleBackups(battle: BattleSession, profile: BlkBlock): BattleBackupAllowance {
  const slots = new Map<number, string>();
  for (let slot = 0; slot < MAX_BATTLE_CREW_SLOTS; slot++) {
    const unit = crewSlotVehicleOfCountry(profile, battle.country, slot);
    if (unit) slots.set(slot, unit);
  }
  battle.spareSlots = slots;
  return {
    daily: dailySparesLeft(profile, battle.startedAtSec),
    vehicles: Object.fromEntries([...slots.values()].map((unit) => [unit, spareCount(profile, unit)])),
  };
}

function parsePlayerCrafts(rawCrafts: unknown): CraftRankEntry[] {
  if (!Array.isArray(rawCrafts)) return [];
  return rawCrafts.flatMap((craft): CraftRankEntry[] => {
    if (!isRecord(craft) || typeof craft.mrank !== 'number' || !Number.isFinite(craft.mrank)) return [];
    const fromExp = typeof craft.craftType === 'string' ? unitClassOfExpClass(craft.craftType) : undefined;
    const fromCode = typeof craft.unitTypeCode === 'number' ? unitClassOfTypeCode(craft.unitTypeCode) : undefined;
    return [{ unitClass: fromExp ?? fromCode, mrank: Math.max(0, Math.trunc(craft.mrank)) }];
  });
}

/**
 * Resolve every candidate `OfferedGameMode` allowed by `match.enqueue` (`scripts/queue/queue/queueevent.nut:191-207`):
 * - `game_mode_id`: explicit single mode ID;
 * - `game_modes_list`: filtered IDs after applying `onlyTags` / `excludedTags`;
 * - `mode`: sent when `onlyTags` and `excludedTags` are both empty (classic mode plus every
 *   sub-mode of that `economicName` is enabled; server-side BR/craft guards still apply).
 */
function resolveQueuedModes(params: Readonly<Record<string, unknown>>, gameModes: GameModes): OfferedGameMode[] {
  if (typeof params.game_mode_id === 'number') {
    const found = gameModes.byId(params.game_mode_id);
    return found ? [found] : [];
  }
  if (Array.isArray(params.game_modes_list)) {
    return params.game_modes_list.flatMap((id) => (typeof id === 'number' ? gameModes.byId(id) ?? [] : []));
  }
  if (typeof params.mode === 'string' && params.mode) {
    const primary = gameModes.byName(params.mode);
    if (!primary) return [];
    const family = gameModes.byEconomicName(primary.declaration.economicName);
    return family.length > 0 ? [...family] : [primary];
  }
  return [];
}

function extractPlayerEntry(
  params: Readonly<Record<string, unknown>>,
  userId: string,
): {
  readonly country: string;
  readonly selectedSlot?: number;
  readonly bannedMissions: Set<string>;
  readonly dislikedMissions: Set<string>;
} | undefined {
  const players = isRecord(params.players) ? params.players : undefined;
  const entry = players && isRecord(players[userId]) ? players[userId] : undefined;
  const rawCountry = typeof entry?.country === 'string' ? entry.country.trim() : '';
  if (!rawCountry) return undefined;
  const country = rawCountry.startsWith('country_') ? rawCountry : `country_${rawCountry}`;
  const slots = isRecord(entry?.slots) ? entry.slots : undefined;
  const rawSlot = slots?.[country] ?? slots?.[rawCountry];
  const selectedSlot = typeof rawSlot === 'number' && Number.isInteger(rawSlot) && rawSlot >= 0 && rawSlot < MAX_BATTLE_CREW_SLOTS
    ? rawSlot : undefined;
  return {
    country,
    ...(selectedSlot !== undefined ? { selectedSlot } : {}),
    bannedMissions: toStringSet(entry?.bannedMissions),
    dislikedMissions: toStringSet(entry?.dislikedMissions),
  };
}

function toStringSet(raw: unknown): Set<string> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter((item): item is string => typeof item === 'string' && item.length > 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
