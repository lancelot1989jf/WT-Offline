import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { FolderSize, GameFolderInspection, InstallMethod, TargetFolderInspection } from '@shared/schemas/install.ts';
import { FolderField } from '../../components/FolderField.tsx';
import { Notice } from '../../components/Notice.tsx';
import { formatBytes } from '../../format.ts';
import { ipcInvoke } from '../../ipc.ts';

/** Room the copy needs beyond the game itself; the main process checks the same margin. */
const SPARE_BYTES = 1024 ** 3;

type Method = InstallMethod | 'hardlink';

export interface MethodChoice {
  readonly method: Method;
  readonly target: TargetFolderInspection | null;
  readonly steamConfirmed: boolean;
}

interface MethodStepProps {
  readonly source: GameFolderInspection;
  readonly sourceSize: FolderSize | null;
  readonly choice: MethodChoice;
  readonly onChoice: Dispatch<SetStateAction<MethodChoice>>;
  readonly onError: (error: unknown) => void;
}

export function MethodStep({ source, sourceSize, choice, onChoice, onError }: MethodStepProps) {
  const { t } = useTranslation();
  const choose = (method: Method): void => onChoice({ method, target: choice.target, steamConfirmed: false });
  const inspectTarget = (path: string): void => {
    onChoice((current) => ({ ...current, target: null, steamConfirmed: false }));
    ipcInvoke('install:inspectTargetFolder', { path, stockPath: source.path, version: source.version })
      .then((target) => onChoice((current) => ({ ...current, target, steamConfirmed: false })))
      .catch(onError);
  };
  const directFolder = choice.method === 'in-place' || choice.method === 'existing';
  const folder = directFolder ? source : choice.target;
  const steamWarning = folder?.inSteamLibrary
    ? <SteamWarning method={choice.method} path={folder.resolvedPath} confirmed={choice.steamConfirmed}
        onConfirmed={(steamConfirmed) => onChoice({ ...choice, steamConfirmed })} />
    : null;
  const targetPicker = (
    <>
      <FolderField path={choice.target?.path ?? null} dialogTitle={t('method.targetTitle')} onChosen={inspectTarget} onError={onError} />
      <p className="small">{t('method.targetSubfolderHint')}</p>
      {choice.target && <TargetVerdict target={choice.target} sourceSize={sourceSize} method={choice.method} />}
      {steamWarning}
    </>
  );
  const savingAvailable = !source.needsStockSource && (sourceSize?.linkableBytes ?? 0) > 0;
  const preferExisting = source.hasOfflineBackup || source.needsStockSource;
  const existingChoice = (
    <Choice
      selected={choice.method === 'existing'}
      title={t('method.existing')}
      body={t(
        source.needsStockSource
          ? 'method.existingBodyWithStockSource'
          : source.hasOfflineBackup
            ? 'method.existingBodyWithBackup'
            : 'method.existingBody',
      )}
      onSelect={() => choose('existing')}
    >
      {steamWarning}
    </Choice>
  );
  return (
    <>
      {preferExisting && existingChoice}
      <Choice
        selected={choice.method === 'copy'}
        disabled={source.needsStockSource}
        title={t('method.copy')}
        body={sourceSize ? t('method.copyBody', { size: formatBytes(sourceSize.bytes) }) : t('method.copyBodyPending')}
        onSelect={() => choose('copy')}
      >
        {targetPicker}
      </Choice>
      <Choice
        selected={choice.method === 'hardlink'}
        disabled={!savingAvailable}
        title={t('method.spaceSaving')}
        body={sourceSize
          ? savingAvailable
            ? t('method.spaceSavingBody', { size: formatBytes(bytesToCopy(sourceSize, 'hardlink')) })
            : t('method.spaceSavingUnavailable')
          : t('method.spaceSavingPending')}
        onSelect={() => choose('hardlink')}
      >
        {sourceSize && savingAvailable && (
          <p className="small">
            {t('method.spaceSavingBreakdown', {
              copy: formatBytes(bytesToCopy(sourceSize, 'hardlink')),
              shared: formatBytes(sourceSize.linkableBytes ?? 0),
            })}
          </p>
        )}
        {targetPicker}
      </Choice>
      <Choice
        selected={choice.method === 'in-place'}
        title={t('method.inPlace')}
        body={t('method.inPlaceBody')}
        onSelect={() => choose('in-place')}
      >
        {steamWarning}
      </Choice>
      {!preferExisting && existingChoice}
    </>
  );
}

interface ChoiceProps {
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly title: string;
  readonly body: string;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}

function Choice({ selected, disabled, title, body, onSelect, children }: ChoiceProps) {
  return (
    <div className={selected ? 'choice choice-selected' : 'choice'} aria-disabled={disabled}
      onClick={selected || disabled ? undefined : onSelect}>
      <input type="radio" name="method" checked={selected} disabled={disabled} onChange={onSelect} aria-label={title} />
      <span className="choice-title">{title}</span>
      <div className="choice-body">{body}</div>
      {selected && <div className="choice-detail">{children}</div>}
    </div>
  );
}

function bytesToCopy(size: FolderSize, method: Method): number {
  return size.bytes - (method === 'hardlink' ? (size.linkableBytes ?? 0) : 0);
}

function TargetVerdict({ target, sourceSize, method }: {
  readonly target: TargetFolderInspection;
  readonly sourceSize: FolderSize | null;
  readonly method: Method;
}) {
  const { t } = useTranslation();
  if (target.problem) return <Notice tone="error">{t(`method.problem.${target.problem}`)}</Notice>;
  if (method === 'hardlink' && !target.sameDriveAsStock) return <Notice tone="error">{t('method.sameVolumeRequired')}</Notice>;
  if (target.freeBytes === null || !sourceSize) return null;
  const needed = bytesToCopy(sourceSize, method) + SPARE_BYTES;
  return target.freeBytes < needed
    ? <Notice tone="error">{t('method.noRoom', { needed: formatBytes(needed), free: formatBytes(target.freeBytes) })}</Notice>
    : <Notice tone="info">{t('method.room', { free: formatBytes(target.freeBytes) })}</Notice>;
}

function SteamWarning({ method, path, confirmed, onConfirmed }: { readonly method: Method; readonly path: string; readonly confirmed: boolean; readonly onConfirmed: (confirmed: boolean) => void }) {
  const { t } = useTranslation();
  const isDirect = method === 'in-place' || method === 'existing';
  return (
    <Notice tone="warning">
      <p>{t(isDirect ? 'steam.inPlaceWarning' : 'steam.copyWarning')}</p>
      <p className="small">{path}</p>
      <label className="check">
        <input type="checkbox" checked={confirmed} onChange={(event) => onConfirmed(event.target.checked)} />
        {t('steam.confirm')}
      </label>
    </Notice>
  );
}

function steamLibraryInvolved(source: GameFolderInspection, choice: MethodChoice): boolean {
  return choice.method === 'in-place' || choice.method === 'existing' ? source.inSteamLibrary : (choice.target?.inSteamLibrary ?? false);
}

/** Whether the wizard may go past step 2. */
export function methodUsable(source: GameFolderInspection, sourceSize: FolderSize | null, choice: MethodChoice): boolean {
  if (steamLibraryInvolved(source, choice) && !choice.steamConfirmed) return false;
  if (choice.method === 'in-place' || choice.method === 'existing') return true;
  const target = choice.target;
  if (!target || target.problem || !sourceSize) return false;
  if (choice.method === 'hardlink' && (!target.sameDriveAsStock || !sourceSize.linkableBytes)) return false;
  return target.freeBytes === null || target.freeBytes >= bytesToCopy(sourceSize, choice.method) + SPARE_BYTES;
}
