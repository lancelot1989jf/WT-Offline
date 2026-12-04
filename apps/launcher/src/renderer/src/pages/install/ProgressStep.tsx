import { useTranslation } from 'react-i18next';
import { INSTALL_PHASES, type InstallProgress } from '@shared/schemas/install.ts';
import { ProgressBar } from '../../components/ProgressBar.tsx';
import { formatBytes } from '../../format.ts';

/**
 * Step 5: the installation running, phase by phase. Resource verification and copying can be
 * cancelled from the bottom bar.
 */
export function ProgressStep({ progress, useHardLinks, importDecals }: {
  readonly progress: InstallProgress | null;
  readonly useHardLinks: boolean;
  readonly importDecals: boolean;
}) {
  const { t } = useTranslation();
  const phase = progress?.phase ?? 'checking';
  const phases = INSTALL_PHASES.filter((name) =>
    (useHardLinks || name !== 'verifying') && (importDecals || name !== 'importing-decals'));
  const current = phases.indexOf(phase);
  const tracking = (phase === 'copying' || phase === 'verifying') && progress !== null;
  const caption = phase === 'verifying' ? 'progress.verified' : useHardLinks ? 'progress.prepared' : 'progress.copied';
  const hardlinkStats = phase === 'copying'
    && useHardLinks
    && progress !== null
    && progress.copiedBytes !== undefined
    && progress.copyTotalBytes !== undefined
    && progress.linkedBytes !== undefined
    && progress.linkTotalBytes !== undefined
    && progress.linkedFiles !== undefined
    && progress.linkTotalFiles !== undefined
    && progress.linkTotalFiles > 0
    ? {
        copiedBytes: progress.copiedBytes,
        copyTotalBytes: progress.copyTotalBytes,
        linkedBytes: progress.linkedBytes,
        linkTotalBytes: progress.linkTotalBytes,
        linkedFiles: progress.linkedFiles,
        linkTotalFiles: progress.linkTotalFiles,
        copiedFiles: Math.max(0, progress.doneFiles - progress.linkedFiles),
        copyTotalFiles: Math.max(0, progress.totalFiles - progress.linkTotalFiles),
      }
    : null;
  return (
    <>
      {phases.map((name, position) => {
        const state = position < current ? 'done' : position === current ? 'current' : 'pending';
        return (
          <div key={name} className={`phase phase-${state}`}>
            <span className="phase-mark" aria-hidden="true">{state === 'done' ? '✓' : state === 'current' ? '›' : '·'}</span>
            {t(`progress.phase.${name}`)}
          </div>
        );
      })}
      <ProgressBar value={tracking ? progress.doneBytes : 0} max={tracking ? progress.totalBytes : null} large />
      {tracking && (
        hardlinkStats ? (
          <>
            <div className="progress-caption">
              {t('progress.copiedActual', {
                copied: formatBytes(hardlinkStats.copiedBytes),
                copyTotal: formatBytes(hardlinkStats.copyTotalBytes),
                copiedFiles: hardlinkStats.copiedFiles.toLocaleString(),
                copyTotalFiles: hardlinkStats.copyTotalFiles.toLocaleString(),
              })}
            </div>
            <div className="progress-caption">
              {t('progress.linkedShared', {
                linked: formatBytes(hardlinkStats.linkedBytes),
                linkTotal: formatBytes(hardlinkStats.linkTotalBytes),
                linkedFiles: hardlinkStats.linkedFiles.toLocaleString(),
                linkTotalFiles: hardlinkStats.linkTotalFiles.toLocaleString(),
              })}
            </div>
          </>
        ) : (
          <div className="progress-caption">
            {t(caption, {
              done: formatBytes(progress.doneBytes),
              total: formatBytes(progress.totalBytes),
              doneFiles: progress.doneFiles.toLocaleString(),
              totalFiles: progress.totalFiles.toLocaleString(),
            })}
          </div>
        )
      )}
    </>
  );
}
