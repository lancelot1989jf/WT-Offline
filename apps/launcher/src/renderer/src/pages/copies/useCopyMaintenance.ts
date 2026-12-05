import { useCallback, useEffect, useState } from 'react';
import type { IpcInput } from '@shared/ipc/contract.ts';
import type { MaintenanceProgress, MaintenanceRequest } from '@shared/schemas/maintenance.ts';
import { AppIpcError, ipcInvoke, ipcOn } from '../../ipc.ts';

export type MaintenanceOperation = MaintenanceRequest['operation'];
export type MaintenanceOptions = Pick<
  IpcInput<'copies:maintain'>,
  'deleteFiles' | 'restoreStock' | 'deleteData' | 'steamLocations' | 'sourcePath'
>;

export interface MaintenanceOutcome {
  readonly copyId: string;
  readonly outcome: MaintenanceOperation | 'cancelled';
}

/** Tracks copy maintenance across tab switches so progress and busy state survive unmounting the maintenance page. */
export function useCopyMaintenance(onError: (error: unknown) => void) {
  const [active, setActive] = useState<MaintenanceProgress | null>(null);
  const [lastResult, setLastResult] = useState<MaintenanceOutcome | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let mounted = true;
    let receivedEvent = false;
    const dispose = ipcOn('event:copy-maintenance', (event) => {
      receivedEvent = true;
      setActive(event);
      if (event === null) setRevision((value) => value + 1);
    });
    ipcInvoke('copies:maintenanceState').then((state) => {
      if (mounted && !receivedEvent) setActive(state);
    }).catch(onError);
    return () => { mounted = false; dispose(); };
  }, [onError]);

  const run = useCallback((id: string, operation: MaintenanceOperation, options: MaintenanceOptions = {}): void => {
    setLastResult(null);
    setActive({ id, operation, phase: 'checking', doneBytes: 0, totalBytes: 0 });
    ipcInvoke('copies:maintain', { id, operation, ...options })
      .then(() => {
        setLastResult({ copyId: id, outcome: operation });
      })
      .catch((error: unknown) => {
        if (error instanceof AppIpcError && error.code === 'maintenance_cancelled') {
          setLastResult({ copyId: id, outcome: 'cancelled' });
        } else {
          onError(error);
        }
      })
      .finally(() => {
        setActive((current) => (current?.id === id && current.operation === operation ? null : current));
      });
  }, [onError]);

  const cancel = useCallback((): void => {
    ipcInvoke('copies:cancelMaintenance').catch(onError);
  }, [onError]);

  return { active, lastResult, revision, run, cancel };
}

export type CopyMaintenanceState = ReturnType<typeof useCopyMaintenance>;
