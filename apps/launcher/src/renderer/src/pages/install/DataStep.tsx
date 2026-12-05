import { useTranslation } from 'react-i18next';
import type { DataFolderProblem } from '@shared/schemas/install.ts';
import { FolderField } from '../../components/FolderField.tsx';
import { Notice } from '../../components/Notice.tsx';
import { Row } from '../../components/Row.tsx';

interface DataStepProps {
  readonly dataPath: string;
  readonly dataProblem: DataFolderProblem | null;
  readonly decalSource: string | null;
  readonly decalAutoDetected: boolean;
  readonly defaultDecalPath?: string | null | undefined;
  readonly steamDataPath: string | null;
  readonly steamDataConfirmed: boolean;
  readonly onSteamDataConfirmed: (confirmed: boolean) => void;
  readonly onDecalSource: (path: string | null) => void;
  readonly onDataPath: (path: string) => void;
  readonly onError: (error: unknown) => void;
}

/** Step 3: where saves, caches and logs of the offline version are kept. */
export function DataStep({
  dataPath,
  dataProblem,
  decalSource,
  decalAutoDetected,
  defaultDecalPath,
  steamDataPath,
  steamDataConfirmed,
  onSteamDataConfirmed,
  onDataPath,
  onDecalSource,
  onError,
}: DataStepProps) {
  const { t } = useTranslation();
  return (
    <>
      <p className="lead">{t('data.body')}</p>
      <FolderField path={dataPath} dialogTitle={t('data.dialogTitle')} onChosen={onDataPath} onError={onError} />
      {dataProblem && <Notice tone="error">{t(`data.problem.${dataProblem}`)}</Notice>}
      {!dataProblem && steamDataPath && (
        <Notice tone="warning">
          <p>{t('steam.dataWarning')}</p>
          <p className="small">{steamDataPath}</p>
          <label className="check">
            <input type="checkbox" checked={steamDataConfirmed} onChange={(event) => onSteamDataConfirmed(event.target.checked)} />
            {t('steam.confirm')}
          </label>
        </Notice>
      )}
      <Row label={t('decals.source')} hint={t('decals.hint')}>
        <FolderField
          path={decalSource}
          defaultPath={defaultDecalPath}
          dialogTitle={t('decals.choose')}
          onChosen={onDecalSource}
          onError={onError}
        />
        {decalSource && <button type="button" className="button" onClick={() => onDecalSource(null)}>{t('decals.useDefault')}</button>}
      </Row>
      {decalAutoDetected && decalSource && <Notice tone="info">{t('decals.autoDetectedNotice')}</Notice>}
    </>
  );
}
