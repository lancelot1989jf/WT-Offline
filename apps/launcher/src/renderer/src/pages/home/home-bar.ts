import type { TFunction } from 'i18next';
import type { InstallRecord } from '@shared/schemas/install.ts';
import { INFANTRY_PLAYTEST_GAME_VERSION } from '@shared/infantry-playtest.ts';
import { formatExitCode, type LaunchState } from '@shared/schemas/launch.ts';
import type { BarModel } from '../../shell/bar-model.ts';
import { missingFeatures } from '../copies/missing-features.ts';

interface LaunchActions {
  readonly start: () => void;
  readonly startInfantry: () => void;
  readonly stop: () => void;
  readonly checkVersion: () => void;
  readonly relocate: () => void;
}

/** The installation and launch actions shown outside the wizard. */
export function homeBar(
  record: InstallRecord | null,
  state: LaunchState,
  t: TFunction,
  onInstall: () => void,
  actions: LaunchActions,
): BarModel {
  const launch = { label: t('bar.launch'), onClick: actions.start };
  const infantryLaunch = record?.gameVersion === INFANTRY_PLAYTEST_GAME_VERSION && !record.folderMissing
    ? { secondary: { label: t('bar.launchInfantry'), onClick: actions.startInfantry } }
    : {};
  const retry = { label: t('launch.retry'), onClick: state.infantry ? actions.startInfantry : actions.start };
  const starting = { label: t('launch.starting'), disabled: true };
  const progress = { value: state.filesWritten ?? 0, max: state.filesTotal || null };
  const { gameExit } = state;
  const exitCodeLabel = gameExit
    ? (gameExit.code !== null ? formatExitCode(gameExit.code) : (gameExit.signal ?? t('launch.exitCodeUnknown')))
    : undefined;
  const exitDetail = gameExit && gameExit.code !== 0
    ? t('launch.exitDetail', { code: exitCodeLabel, path: gameExit.logFolder })
    : undefined;
  switch (state.phase) {
    case 'checking':
    case 'building':
      return {
        tone: 'busy',
        title: state.phase === 'checking' ? t('launch.checking') : t('launch.building'),
        detail: state.file,
        progress,
        primary: starting,
        secondary: { label: t('launch.cancel'), onClick: actions.stop },
      };
    case 'starting-server':
    case 'starting-game':
    case 'stopping':
      return {
        tone: 'busy',
        title: t(`launch.${state.phase}`),
        progress: { value: 0, max: null },
        primary: starting,
        ...(state.phase === 'stopping' ? {} : { secondary: { label: t('launch.cancel'), onClick: actions.stop } }),
      };
    case 'running':
      return {
        tone: 'ok',
        title: t('launch.running'),
        detail: state.infantry ? t('launch.infantryRunningDetail') : t('launch.runningDetail', { port: state.port }),
        primary: { label: t('launch.running'), disabled: true },
        secondary: { label: t('launch.stop'), onClick: actions.stop },
      };
    case 'server-running':
      return {
        tone: exitDetail ? 'warn' : 'ok',
        title: t('launch.gameExitedServerRunning'),
        detail: exitDetail ?? t('launch.runningDetail', { port: state.port }),
        primary: launch,
        secondary: { label: t('launch.stopServer'), onClick: actions.stop },
      };
    case 'game-exited':
      return {
        tone: exitDetail ? 'warn' : 'ok', title: t('launch.game-exited'), detail: exitDetail,
        primary: launch, ...infantryLaunch,
      };
    case 'port-busy':
      return { tone: 'bad', title: t('launch.port-busy', { port: state.port }), primary: retry };
    case 'server-exited':
      return { tone: 'bad', title: t('launch.server-exited'), primary: retry };
    case 'version-changed':
      return {
        tone: 'warn',
        title: t('launch.version-changed'),
        detail: t('launch.versionDetail', { version: state.actualVersion ?? t('source.versionUnknown') }),
        primary: { label: t('launch.check'), onClick: actions.checkVersion },
      };
    case 'failed': {
      const key = `errors.${state.error ?? 'launch_failed'}` as const;
      return {
        tone: 'bad', title: state.errorParams ? t(key, state.errorParams) : t(key),
        primary: retry, ...(state.infantry ? { secondary: launch } : {}),
      };
    }
    case 'ready':
      break;
  }

  if (!record) {
    return {
      tone: 'idle',
      title: t('bar.notInstalled'),
      detail: t('bar.notInstalledDetail'),
      primary: { label: t('bar.install'), onClick: onInstall },
    };
  }
  if (record.folderMissing) {
    return {
      tone: 'bad',
      title: t('bar.missingFolder'),
      detail: record.copyPath,
      primary: { label: t('copies.relocate'), onClick: actions.relocate },
    };
  }
  const missing = missingFeatures(record).length;
  return {
    tone: missing ? 'warn' : 'ok',
    title: missing ? t('bar.readyMissing', { count: missing }) : t('bar.ready'),
    detail: t('bar.readyDetail', { version: record.gameVersion ?? t('source.versionUnknown') }),
    primary: launch,
    ...infantryLaunch,
  };
}
