import { once } from 'node:events';
import { isAbsolute, join, relative } from 'node:path';
import { GAME_FILES, isInSteamLibrary } from '@wto/patcher';
import { AppError } from '@shared/errors.ts';
import { parseLaunchArguments } from '@shared/launch-arguments.ts';
import type { InstallRecord } from '@shared/schemas/install.ts';
import type { GameExit } from '@shared/schemas/launch.ts';
import type { Settings } from '@shared/schemas/settings.ts';
import { requireUnredirectedData } from '../install/data-location.ts';
import { PLAYER_DATA_FOLDERS } from '../install/copy-game.ts';
import { canonicalCopyPath, copyPathContains, steamLibraryNeedsConfirmation } from '../install/install-record.ts';
import { requireStockBackupLocation, stockBackupPath } from '../install/stock-backup.ts';
import { runGameProcess } from './game-process.ts';
import { startLocalServer } from './local-server.ts';

export async function ordinaryLaunchPaths(record: InstallRecord) {
  const paths = [record.copyPath, record.stockBackupPath, record.dataPath] as const;
  if (paths.some((path) => !isAbsolute(path))) throw new AppError('launch_location');
  const [copyPath, stockPath, dataPath] = await Promise.all([
    canonicalCopyPath(record.copyPath), canonicalCopyPath(record.stockBackupPath), canonicalCopyPath(record.dataPath),
  ]);
  const source = record.sourcePath === null ? null : await canonicalCopyPath(record.sourcePath);
  if (relative(stockBackupPath(copyPath), stockPath) !== '' ||
      copyPathContains(stockPath, dataPath) ||
      (source !== null && [copyPath, dataPath].some((path) => copyPathContains(source, path)))) {
    throw new AppError('launch_location');
  }
  await Promise.all([requireUnredirectedGamePaths(copyPath), requireStockBackupLocation(copyPath), requireUnredirectedData(dataPath)]);
  if (steamLibraryNeedsConfirmation(record, copyPath, dataPath)) throw new AppError('launch_steam_confirmation_required');
  return { copyPath, stockPath, dataPath, steamLibraryConfirmed: isInSteamLibrary(record.copyPath) || isInSteamLibrary(copyPath) };
}

/** The game and build write to these copy-relative locations. */
async function requireUnredirectedGamePaths(copyPath: string): Promise<void> {
  const paths = ['config.blk', join('cache', 'content'), ...PLAYER_DATA_FOLDERS, ...Object.values(GAME_FILES)];
  const checks = await Promise.all(paths.map(async (name) => {
    const intended = join(copyPath, name);
    return relative(intended, await canonicalCopyPath(intended)) === '';
  }));
  if (checks.includes(false)) throw new AppError('launch_location');
}

type OrdinaryPhase = 'starting-server' | 'starting-game' | 'running' | 'server-running';

export async function runOrdinaryLaunch(
  copyPath: string, dataPath: string, port: number, settings: Settings, signal: AbortSignal,
  publish: (phase: OrdinaryPhase, gameExit?: GameExit) => void,
  mods?: { readonly modsDir: string; readonly enabledModIds: readonly string[]; readonly kivuPlaytestUserId?: string | undefined },
): Promise<GameExit> {
  const args = parseLaunchArguments(settings.launchArguments);
  if (!args) throw new AppError('launch_game_failed');
  publish('starting-server');
  const server = await startLocalServer(
    {
      gameFolder: copyPath,
      dataFolder: dataPath,
      port,
      loggingEnabled: settings.loggingEnabled,
      ...(mods && mods.enabledModIds.length > 0 ? { modsDir: mods.modsDir, enabledModIds: mods.enabledModIds } : {}),
      ...(mods?.kivuPlaytestUserId === undefined ? {} : { kivuPlaytestUserId: mods.kivuPlaytestUserId }),
    },
    signal,
  );
  const stop = new AbortController();
  const runSignal = AbortSignal.any([signal, stop.signal]);
  const serverExited = server.exited.then(() => { throw new AppError('launch_server_exited'); });
  publish('starting-game');
  const game = runGameProcess(copyPath, args, runSignal, () => publish('running'));
  try {
    const gameExit = await Promise.race([game, serverExited]);
    if (!runSignal.aborted && !settings.closeServerOnGameExit) {
      publish('server-running', gameExit);
      if (!runSignal.aborted) await Promise.race([once(runSignal, 'abort'), serverExited]);
    }
    return gameExit;
  } finally {
    stop.abort();
    await game.catch(() => undefined);
    await server.close();
  }
}
