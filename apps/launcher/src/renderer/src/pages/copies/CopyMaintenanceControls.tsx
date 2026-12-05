import { useTranslation } from 'react-i18next';
import type { InstallRecord } from '@shared/schemas/install.ts';
import type { MaintenanceInfo, MaintenanceRequest } from '@shared/schemas/maintenance.ts';
import { Notice } from '../../components/Notice.tsx';
import { Row } from '../../components/Row.tsx';

interface CopyMaintenanceControlsProps {
  readonly record: InstallRecord;
  readonly info: MaintenanceInfo | null;
  readonly busy: boolean;
}

interface CopyMaintenanceActionsProps extends CopyMaintenanceControlsProps {
  readonly onRun: (operation: 'update' | 'compact' | 'check' | 'repair') => void;
  readonly onChooseSource: () => void;
  readonly onConfirmSteam: (locations: NonNullable<MaintenanceRequest['steamLocations']>) => void;
}

export function CopyMaintenanceActions({ record, info, busy, onRun, onChooseSource, onConfirmSteam }: CopyMaintenanceActionsProps) {
  const { t, i18n } = useTranslation();
  const steam = info?.steamLocations;
  const updateHint = info?.sourceVersion
    ? t(info.updateAvailable
      ? (record.hardlinkedFiles?.length
        ? (info.updatePreservesSpaceSaving ? 'copies.maintenance.updateKeepsSpaceSaving' : 'copies.maintenance.updateDetaches')
        : 'copies.maintenance.newVersion')
      : 'copies.maintenance.currentVersion', { version: info.sourceVersion })
    : t(record.sourcePath ? (info ? 'copies.maintenance.noSource' : 'copies.maintenance.phase.checking') : 'copies.maintenance.sourceNotSet');
  return (
    <>
      {info?.steamConfirmationRequired && steam && (
        <Notice tone="warning">
          <p>{t('steam.maintenanceWarning')}</p>
          <p className="small">{steam.copyPath}<br />{steam.dataPath}</p>
          <button type="button" className="button" disabled={busy}
            onClick={() => onConfirmSteam({ copyPath: steam.copyPath, dataPath: steam.dataPath })}>
            {t('steam.confirmLocations')}
          </button>
        </Notice>
      )}
      <Row label={t('copies.maintenance.update')} hint={record.sourcePath ? <>{record.sourcePath}<br />{updateHint}</> : updateHint}>
        <button type="button" className="button" disabled={busy} onClick={onChooseSource}>
          {t(record.sourcePath ? 'copies.maintenance.changeSource' : 'copies.maintenance.setSource')}
        </button>
        <button type="button" className={info?.updateAvailable ? 'button button-primary' : 'button'}
          disabled={busy || !info?.updateAvailable} onClick={() => onRun('update')}>
          {t('copies.maintenance.updateAction')}
        </button>
      </Row>
      <Row label={t('copies.maintenance.spaceSaving')} hint={info?.spaceSavingAvailable
        ? t('copies.maintenance.spaceSavingHint') : t('copies.maintenance.spaceSavingUnavailable')}>
        <button type="button" className="button" disabled={busy || !info?.spaceSavingAvailable}
          onClick={() => onRun('compact')}>{t('copies.maintenance.compactAction')}</button>
      </Row>
      <Row label={t('copies.maintenance.check')} hint={record.lastCheckedAt
        ? t('copies.maintenance.lastCheck', { date: new Date(record.lastCheckedAt).toLocaleString(i18n.language) })
        : t('copies.maintenance.checkHint')}>
        <button type="button" className="button" disabled={busy} onClick={() => onRun('check')}>
          {t('copies.maintenance.check')}
        </button>
      </Row>
      <Row label={t('copies.maintenance.repair')} hint={t('copies.maintenance.repairHint')}>
        <button type="button" className="button" disabled={busy} onClick={() => onRun('repair')}>
          {t('copies.maintenance.repairAction')}
        </button>
      </Row>
    </>
  );
}

export interface CopyRemovalOptions {
  readonly deleteFiles: boolean;
  readonly restoreStock: boolean;
  readonly deleteData: boolean;
}

interface CopyRemovalProps extends CopyMaintenanceControlsProps {
  readonly options: CopyRemovalOptions | null;
  readonly onOptionsChange: (options: CopyRemovalOptions | null) => void;
  readonly onRemove: (options: CopyRemovalOptions) => void;
  readonly onOpenFolder: () => void;
}

function clientOriginNoteKey(info: MaintenanceInfo): string {
  if (info.clientOrigin === 'copy') return 'copies.maintenance.originCopy';
  if (info.clientOrigin === 'hardlink') return 'copies.maintenance.originHardlink';
  if (info.clientOrigin === 'in-place') return 'copies.maintenance.originInPlace';
  return info.hasHardlinkedResources
    ? 'copies.maintenance.originUnknownHardlinked'
    : 'copies.maintenance.originUnknown';
}

export function CopyRemoval({ record, info, busy, options, onOptionsChange, onRemove, onOpenFolder }: CopyRemovalProps) {
  const { t } = useTranslation();
  const steam = info?.steamLocations;
  const copyInSteam = steam?.copyInSteam === true;
  const dataInSteam = steam?.dataInSteam === true;
  const canDeleteFiles = info?.canDeleteFiles === true;
  const isHardlinkCopy = info?.clientOrigin === 'hardlink';
  const canRestoreAndRemove = info !== null && !canDeleteFiles && info.canRestoreAndRemove;
  const canDeleteData = info !== null && !copyInSteam && !dataInSteam;
  const willDeleteFiles = canDeleteFiles && options?.deleteFiles === true;
  const willRestoreStock = canRestoreAndRemove && options?.restoreStock === true;
  const willDeleteData = canDeleteData && options?.deleteData === true;
  const action = t(
    willDeleteFiles || willDeleteData
      ? 'copies.maintenance.confirmDelete'
      : willRestoreStock
        ? 'copies.maintenance.confirmRestore'
        : 'copies.maintenance.confirmRemove',
  );
  const rowHint = copyInSteam
    ? t('copies.maintenance.removeSteamHint')
    : canDeleteFiles
      ? t('copies.maintenance.removeCopyHint')
      : canRestoreAndRemove
        ? t('copies.maintenance.removeRestoreHint')
        : t('copies.maintenance.removeUnlinkHint');
  const confirmNotice = copyInSteam
    ? t('copies.maintenance.removeSteamNotice', { path: steam?.copyPath ?? record.copyPath })
    : canDeleteFiles
      ? t('copies.maintenance.removeCopyNotice', { path: record.copyPath })
      : t('copies.maintenance.removeListOnlyNotice', { path: record.copyPath });

  return (
    <>
      <Row label={t('copies.maintenance.remove')} hint={rowHint}>
        <button type="button" className="button" disabled={busy}
          onClick={() => onOptionsChange({ deleteFiles: false, restoreStock: false, deleteData: false })}>
          {t('copies.maintenance.removeAction')}
        </button>
      </Row>
      {options && (
        <section className="maintenance-confirm" role="group" aria-label={action}>
          <p>{confirmNotice}</p>
          {info && <p className="small">{t(clientOriginNoteKey(info))}</p>}
          {canDeleteFiles && (
            <>
              <label className="check">
                <input type="checkbox" checked={options.deleteFiles} disabled={busy}
                  onChange={(event) => onOptionsChange({ ...options, deleteFiles: event.target.checked, restoreStock: false })} />
                {t('copies.maintenance.deleteFiles', { path: record.copyPath })}
              </label>
              {isHardlinkCopy && <p className="small">{t('copies.maintenance.deleteHardlinkHint')}</p>}
            </>
          )}
          {willDeleteFiles && (
            <Notice tone="warning">
              <p>{t(isHardlinkCopy ? 'copies.maintenance.deleteHardlinkWarning' : 'copies.maintenance.deleteFilesWarning', { path: record.copyPath })}</p>
            </Notice>
          )}
          {canRestoreAndRemove && (
            <>
              <label className="check">
                <input type="checkbox" checked={options.restoreStock} disabled={busy}
                  onChange={(event) => onOptionsChange({ ...options, restoreStock: event.target.checked, deleteFiles: false })} />
                {t('copies.maintenance.restoreStock')}
              </label>
              <p className="small">{t('copies.maintenance.restoreStockHint')}</p>
            </>
          )}
          {canDeleteData && (
            <label className="check">
              <input type="checkbox" checked={options.deleteData} disabled={busy}
                onChange={(event) => onOptionsChange({ ...options, deleteData: event.target.checked })} />
              {t('copies.maintenance.deleteData', { path: record.dataPath })}
            </label>
          )}
          <div className="copy-list-actions">
            {!canDeleteFiles && (
              <button type="button" className="button" disabled={busy || record.folderMissing === true} onClick={onOpenFolder}>
                {t('copies.maintenance.openFolder')}
              </button>
            )}
            <button type="button" className="button" disabled={busy} onClick={() => onOptionsChange(null)}>{t('wizard.cancel')}</button>
            <button type="button" className="button button-primary" disabled={busy}
              onClick={() => onRemove({ deleteFiles: willDeleteFiles, restoreStock: willRestoreStock, deleteData: willDeleteData })}>
              {action}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
