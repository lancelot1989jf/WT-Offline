import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InstallRecord } from '@shared/schemas/install.ts';
import type { MaintenanceInfo, MaintenanceProgress } from '@shared/schemas/maintenance.ts';
import { ProgressBar } from '../../components/ProgressBar.tsx';
import { Sheet } from '../../components/Sheet.tsx';
import { formatBytes } from '../../format.ts';
import { ipcInvoke } from '../../ipc.ts';
import { CopyMaintenanceActions, CopyRemoval, type CopyRemovalOptions } from './CopyMaintenanceControls.tsx';
import type { CopyMaintenanceState, MaintenanceOperation, MaintenanceOptions } from './useCopyMaintenance.ts';

interface CopyMaintenanceProps {
  readonly record: InstallRecord;
  readonly maintenance: CopyMaintenanceState;
  readonly onError: (error: unknown) => void;
}

export function CopyMaintenance({ record, maintenance, onError }: CopyMaintenanceProps) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<MaintenanceInfo | null>(null);
  const [removal, setRemoval] = useState<CopyRemovalOptions | null>(null);

  useEffect(() => {
    setRemoval(null);
  }, [record.id]);

  useEffect(() => {
    let mounted = true;
    setInfo(null);
    ipcInvoke('copies:maintenanceInfo', { id: record.id }).then((value) => {
      if (mounted) setInfo(value);
    }).catch(onError);
    return () => { mounted = false; };
  }, [record.id, record.gameVersion, record.sourcePath, record.steamLibraryConfirmation, maintenance.revision, onError]);

  const run = (operation: MaintenanceOperation, options: MaintenanceOptions = {}): void => {
    if (operation === 'delete') setRemoval(null);
    maintenance.run(record.id, operation, options);
  };

  const chooseUpdateSource = (): void => {
    ipcInvoke('dialog:pickFolder', { title: t('copies.maintenance.chooseSource') }).then(({ path }) => {
      if (path) run('set-source', { sourcePath: path });
    }).catch(onError);
  };

  const active = maintenance.active;
  const busy = active !== null;
  const result = maintenance.lastResult?.copyId === record.id ? maintenance.lastResult.outcome : null;

  return (
    <Sheet title={t('copies.sections.maintain')} aside={record.name}>
      <CopyMaintenanceActions
        record={record}
        info={info}
        busy={busy}
        onRun={run}
        onChooseSource={chooseUpdateSource}
        onConfirmSteam={(steamLocations) => run('confirm-steam', { steamLocations })}
      />
      <CopyRemoval
        record={record}
        info={info}
        busy={busy}
        options={removal}
        onOptionsChange={setRemoval}
        onRemove={(options) => run('delete', options)}
        onOpenFolder={() => { ipcInvoke('app:openFolder', { path: record.copyPath }).catch(onError); }}
      />
      {active && <MaintenanceStatus progress={active} onCancel={maintenance.cancel} />}
      {result && <p className="small" role="status">{t(`copies.maintenance.result.${result}`)}</p>}
    </Sheet>
  );
}

interface MaintenanceStatusProps {
  readonly progress: MaintenanceProgress;
  readonly onCancel: () => void;
}

function MaintenanceStatus({ progress, onCancel }: MaintenanceStatusProps) {
  const { t } = useTranslation();
  return (
    <div className="maintenance-progress" role="status">
      <p>{t(`copies.maintenance.phase.${progress.phase}`)}</p>
      <ProgressBar value={progress.doneBytes} max={progress.totalBytes || null} />
      {progress.totalBytes ? <p className="small">{formatBytes(progress.doneBytes)} / {formatBytes(progress.totalBytes)}</p> : null}
      {(progress.operation === 'update' || progress.operation === 'compact') && progress.phase !== 'applying' && (
        <button type="button" className="button" onClick={onCancel}>
          {t('wizard.cancel')}
        </button>
      )}
    </div>
  );
}
