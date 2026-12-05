/**
 * What the local matching server answers, by request name.
 *
 * mlogin.login: the client's sign-in to the matching server (built at aces.exe 2.61.0.37
 * 0x44e8160: auth_jwt_enc, login (sealed session key, session-crypto/session-key.ts),
 * user_id, name, protocol, caps, version, platform). Its result handler (0x44f1850) treats
 * error 0 as success, marks the client signed in and passes "data" to the online layer.
 * The session key is needed because the client encrypts everything after this request.
 */
import type { AccountStore } from '../accounts/account-store.ts';
import type { GameModes } from '../game-modes/game-modes.ts';
import { verifiedUserIdFromJwt } from '../login/session-credentials.ts';
import { battleLiveRequests, type BattleLiveDependencies } from './battle-live-requests.ts';
import { battleQueueRequests, type BattleQueueDependencies } from './battle-queue-requests.ts';
import { fetchClustersList } from './cluster-list.ts';
import { gameModeRequests } from './game-modes-requests.ts';
import { fetchGameSettings } from './game-settings.ts';
import type { MatchingRequest } from './matching-message.ts';
import { decryptMatchingJwt, unwrapSessionKey } from './session-crypto/session-key.ts';

/** What a request handler may do to its connection besides answering. */
export interface MatchingSessionControl {
  /** Encrypt this connection from the answer to the current request on. */
  useSessionKey(key: Buffer): void;
  /** Bind this matching connection to a verified local account. */
  authenticateUser(userId: string): void;
  /** The local account bound during `mlogin.login`, or undefined when unauthenticated. */
  authenticatedUserId(): string | undefined;
  /** Add a line to the traffic log entry of the current request. */
  note(text: string): void;
}

export type MatchingRequestHandler = (request: MatchingRequest, session: MatchingSessionControl) => Record<string, unknown>;

export type MatchingRequestTable = ReadonlyMap<string, MatchingRequestHandler>;

export interface MatchingRules {
  readonly gameModes: GameModes;
  readonly accounts?: AccountStore;
  readonly requireLocalLogin?: boolean;
  readonly battle?: BattleQueueDependencies;
  readonly battleLive?: BattleLiveDependencies;
}

export function matchingRequests({ gameModes, accounts, battle, battleLive, requireLocalLogin = false }: MatchingRules): MatchingRequestTable {
  return new Map<string, MatchingRequestHandler>([
    ['mlogin.login', (request, session) => signIn(request, session, accounts, requireLocalLogin)],
    ['wtmm_static.fetch_clusters_list', fetchClustersList],
    ['wtmm_static.fetch_game_settings', fetchGameSettings],
    ['mrooms.leave_room', () => ({})],
    ...gameModeRequests(gameModes),
    ...(battle ? battleQueueRequests(battle) : []),
    ...(battleLive ? battleLiveRequests(battleLive) : []),
  ]);
}

function signIn(request: MatchingRequest, session: MatchingSessionControl, accounts: AccountStore | undefined,
                requireLocalLogin: boolean): Record<string, unknown> {
  const { login, auth_jwt_enc: authJwtEnc, user_id: rawUserId } = request.params;
  let jwt: string | undefined;
  if (typeof login === 'string') {
    const { sessionKey, fields } = unwrapSessionKey(login);
    jwt = typeof authJwtEnc === 'string' ? decryptMatchingJwt(sessionKey, authJwtEnc) : undefined;
    session.note(`session key unwrapped (sealed fields: ${fields.join(', ')}); auth_jwt_enc ${jwt ? 'decrypts with it' : 'does NOT decrypt with it'}`);
    session.useSessionKey(sessionKey);
  } else {
    session.note('no sealed login field: the connection stays unencrypted');
  }

  const userIdText = typeof rawUserId === 'number' && Number.isSafeInteger(rawUserId)
    ? String(rawUserId)
    : typeof rawUserId === 'string' ? rawUserId.trim() : '';
  const account = userIdText && accounts ? accounts.byUserId(userIdText) : undefined;
  if (requireLocalLogin && (!account || !jwt || verifiedUserIdFromJwt(jwt) !== account.userId)) {
    session.note('local playtest login could not be verified');
    return { error: 'AUTH_REQ_ERROR' };
  }
  if (account) {
    session.authenticateUser(account.userId);
    session.note(`authenticated user ${account.userId} (${account.nick})`);
  }
  return {};
}
