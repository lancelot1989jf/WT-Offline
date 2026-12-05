import { useEffect, useState } from 'react';
import type { DataFolderProblem, FolderSize, GameFolderInspection, InstallProgress, InstallRequest, PatchCheck } from '@shared/schemas/install.ts';
import { ipcInvoke, ipcOn } from '../../ipc.ts';
import { useErrorMessage } from '../../useErrorMessage.ts';
import { checkUsable } from './CheckStep.tsx';
import { methodUsable, type MethodChoice } from './MethodStep.tsx';
import { sourceUsable } from './SourceStep.tsx';

export const WIZARD_STEPS = ['mode', 'source', 'method', 'data', 'check', 'installing'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export type WizardMode = 'new' | 'existing';

const NO_CHOICE: MethodChoice = { method: 'copy', target: null, steamConfirmed: false };

interface WizardOptions {
  readonly onInstalled: () => void;
}

/**
 * The install wizard's state and actions. The window shows it in three places: the step list in
 * the side panel, the current step in the main area, and back / next in the bottom bar. The work
 * is done by the main process over IPC.
 */
export function useInstallWizard({ onInstalled }: WizardOptions) {
  const { message, report, clear } = useErrorMessage();
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<WizardMode>('new');
  const [step, setStep] = useState<WizardStep>('mode');
  const [source, setSource] = useState<GameFolderInspection | null>(null);
  const [stockSource, setStockSource] = useState<GameFolderInspection | null>(null);
  const [sourceSize, setSourceSize] = useState<FolderSize | null>(null);
  const [choice, setChoice] = useState<MethodChoice>(NO_CHOICE);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [dataPath, setDataPath] = useState('');
  const [dataInspection, setDataInspection] = useState<{
    key: string;
    path: string;
    inSteam: boolean;
    problem: DataFolderProblem | null;
    confirmed: boolean;
  } | null>(null);
  const [decalSource, setDecalSourceState] = useState<string | null>(null);
  const [decalAutoDetected, setDecalAutoDetected] = useState(false);
  const [decalManuallyEdited, setDecalManuallyEdited] = useState(false);
  const [check, setCheck] = useState<PatchCheck | null>(null);
  const [missingAccepted, setMissingAccepted] = useState(false);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // The size of the installation decides whether a target drive has room; measure it once per source.
  useEffect(() => {
    setSourceSize(null);
    if (!source || source.missingFiles.length > 0) return;
    let current = true;
    ipcInvoke('install:measureFolder', { path: source.path, version: source.version })
      .then((size) => current && setSourceSize(size))
      .catch((error: unknown) => current && report(error));
    return () => {
      current = false;
    };
  }, [source, report]);

  const plannedCopyPath = choice.method === 'in-place' || choice.method === 'existing'
    ? (source?.path ?? null)
    : (choice.target?.path ?? null);
  const plannedSourcePath = choice.method === 'copy' || choice.method === 'hardlink'
    ? (source?.path ?? null)
    : null;
  const plannedStockSourcePath = source?.needsStockSource ? (stockSource?.path ?? null) : null;
  const decalProbePath = stockSource?.path ?? source?.path ?? null;
  const dataInspectionKey = JSON.stringify([dataPath, plannedCopyPath, plannedSourcePath, plannedStockSourcePath]);

  // Read-only probe of the player-selected source folder for a usable decal cache.
  useEffect(() => {
    if (!active || !decalProbePath || decalManuallyEdited) return;
    let current = true;
    ipcInvoke('decals:detectSource', { path: decalProbePath })
      .then(({ path }) => {
        if (!current) return;
        if (path) {
          setDecalSourceState(path);
          setDecalAutoDetected(true);
        } else {
          setDecalSourceState(null);
          setDecalAutoDetected(false);
        }
      })
      .catch(() => {
        if (!current) return;
        setDecalSourceState(null);
        setDecalAutoDetected(false);
      });
    return () => {
      current = false;
    };
  }, [active, decalProbePath, decalManuallyEdited]);

  useEffect(() => {
    if (!active || !dataPath) return;
    let current = true;
    ipcInvoke('install:inspectDataFolder', {
      path: dataPath,
      ...(plannedCopyPath ? { copyPath: plannedCopyPath } : {}),
      ...(plannedSourcePath ? { sourcePath: plannedSourcePath } : {}),
      ...(plannedStockSourcePath ? { stockSourcePath: plannedStockSourcePath } : {}),
    })
      .then(({ path, inSteam, problem }) => {
        if (!current) return;
        setDataInspection((previous) => previous?.key === dataInspectionKey && previous.path === path &&
          previous.inSteam === inSteam && previous.problem === problem
          ? previous
          : { key: dataInspectionKey, path, inSteam, problem, confirmed: false });
      })
      .catch((error: unknown) => current && report(error));
    return () => { current = false; };
  }, [active, dataPath, plannedCopyPath, plannedSourcePath, plannedStockSourcePath, dataInspectionKey, report]);

  const dataChecked = dataInspection?.key === dataInspectionKey ? dataInspection : null;
  const dataProblem = dataChecked?.problem ?? null;
  const dataReady = dataChecked !== null && dataProblem === null && (!dataChecked.inSteam || dataChecked.confirmed);
  const setSteamDataConfirmed = (confirmed: boolean): void => {
    setDataInspection((inspection) => inspection ? { ...inspection, confirmed } : null);
  };

  // The check runs every time the step is entered: the choices before it may have changed.
  useEffect(() => {
    if (!active || step !== 'check' || !sourceUsable(source, stockSource)) return;
    let current = true;
    setCheck(null);
    setMissingAccepted(false);
    ipcInvoke('install:checkPatches', {
      gamePath: source.path,
      dataPath,
      ...(source.needsStockSource && stockSource ? { stockSourcePath: stockSource.path } : {}),
    })
      .then((result) => current && setCheck(result))
      .catch((error: unknown) => {
        if (!current) return;
        report(error);
        setStep('data');
      });
    return () => {
      current = false;
    };
  }, [active, step, source, stockSource, dataPath, report]);

  useEffect(() => ipcOn('event:install-progress', setProgress), []);

  const resetDecals = (): void => {
    setDecalSourceState(null);
    setDecalAutoDetected(false);
    setDecalManuallyEdited(false);
  };

  const start = (): void => {
    clear();
    setMode('new');
    setStep('mode');
    setSource(null);
    setStockSource(null);
    setChoice(NO_CHOICE);
    setName('');
    setDraftId(null);
    setDataPath('');
    setDataInspection(null);
    resetDecals();
    setActive(true);
    ipcInvoke('install:prepareCopy').then(({ id, dataPath: folder }) => {
      setDraftId(id);
      setDataPath(folder);
    }).catch(report);
  };

  const chooseMode = (nextMode: WizardMode): void => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setSource(null);
    setStockSource(null);
    setChoice(nextMode === 'existing' ? { method: 'existing', target: null, steamConfirmed: false } : NO_CHOICE);
    setName('');
    resetDecals();
  };

  const chooseSource = (found: GameFolderInspection | null): void => {
    setSource(found);
    setStockSource(null);
    resetDecals();
    const isExisting = mode === 'existing' || found?.hasOfflineBackup || found?.needsStockSource;
    const defaultMethod = isExisting ? 'existing' : 'copy';
    setChoice({ method: defaultMethod, target: null, steamConfirmed: false });
    if (!found) {
      setName('');
      return;
    }
    const folderName = found.path.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
    const genericName = /^(war thunder|wtoffline)$/i.test(folderName);
    if (!isExisting || genericName || !folderName) {
      setName(found.version ? `WTOffline ${found.version}` : 'WTOffline');
    } else {
      setName(folderName);
    }
  };

  const chooseStockSource = (found: GameFolderInspection | null): void => {
    setStockSource(found);
    resetDecals();
  };

  const setDecalSource = (path: string | null): void => {
    setDecalSourceState(path);
    setDecalAutoDetected(false);
    setDecalManuallyEdited(true);
  };

  const install = (): void => {
    if (!sourceUsable(source, stockSource) || !draftId || !dataReady) return;
    const directFolder = choice.method === 'in-place' || choice.method === 'existing';
    const copyFolder = directFolder ? source : choice.target;
    const stockExtra = source.needsStockSource && stockSource ? { stockSourcePath: stockSource.path } : {};
    const choices = {
      id: draftId, name, dataPath,
      ...(choice.steamConfirmed && copyFolder ? { confirmedSteamCopyPath: copyFolder.resolvedPath } : {}),
      ...(dataChecked.confirmed ? { confirmedSteamDataPath: dataChecked.path } : {}),
      missingFeaturesAccepted: missingAccepted,
      ...(decalSource ? { decalSourcePath: decalSource } : {}),
    };
    const request: InstallRequest = choice.method === 'in-place'
      ? { method: 'in-place', gamePath: source.path, ...stockExtra, ...choices }
      : choice.method === 'existing'
        ? { method: 'existing', gamePath: source.path, ...stockExtra, ...choices }
        : { method: 'copy', useHardLinks: choice.method === 'hardlink', sourcePath: source.path, copyPath: choice.target!.path, ...choices };
    clear();
    setProgress(null);
    setCancelling(false);
    setStep('installing');
    ipcInvoke('install:start', request)
      .then(() => {
        setActive(false);
        onInstalled();
      })
      .catch((error: unknown) => {
        report(error);
        setStep('check');
      });
  };

  const canGoOn = ((): boolean => {
    switch (step) {
      case 'mode': return draftId !== null;
      case 'source': return draftId !== null && sourceUsable(source, stockSource);
      case 'method': return name.trim().length > 0 && sourceUsable(source, stockSource) && methodUsable(source, sourceSize, choice);
      case 'data': return dataReady;
      case 'check': return dataReady && checkUsable(check, missingAccepted);
      case 'installing': return false;
    }
  })();

  const index = WIZARD_STEPS.indexOf(step);

  const back = (): void => {
    clear();
    if (index === 0) setActive(false);
    else setStep(WIZARD_STEPS[index - 1]!);
  };

  const next = (): void => {
    if (!canGoOn) return;
    clear();
    if (step === 'check') install();
    else setStep(WIZARD_STEPS[index + 1]!);
  };

  const cancel = (): void => {
    setCancelling(true);
    ipcInvoke('install:cancel').catch(report);
  };

  return {
    active, mode, step, index, source, stockSource, sourceSize, choice, name, dataPath, dataProblem, decalSource, decalAutoDetected, decalProbePath, check, missingAccepted, progress, cancelling, message, canGoOn,
    steamDataPath: dataChecked?.inSteam ? dataChecked.path : null, steamDataConfirmed: dataChecked?.confirmed ?? false,
    start, back, next, cancel, report, chooseMode, chooseSource, setStockSource: chooseStockSource, setChoice, setName, setDataPath, setSteamDataConfirmed, setDecalSource, setMissingAccepted,
  };
}

export type InstallWizard = ReturnType<typeof useInstallWizard>;
