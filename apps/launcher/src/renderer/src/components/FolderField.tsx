import { useTranslation } from 'react-i18next';
import { ipcInvoke } from '../ipc.ts';

interface FolderFieldProps {
  readonly path: string | null;
  /** Title of the folder dialog. */
  readonly dialogTitle: string;
  /** Optional starting directory when no path is chosen yet. */
  readonly defaultPath?: string | null | undefined;
  readonly disabled?: boolean;
  readonly onChosen: (path: string) => void;
  readonly onError: (error: unknown) => void;
}

/** A chosen folder and the button that opens the folder dialog. */
export function FolderField({ path, dialogTitle, defaultPath, disabled = false, onChosen, onError }: FolderFieldProps) {
  const { t } = useTranslation();
  const choose = (): void => {
    const startPath = path ?? defaultPath;
    ipcInvoke('dialog:pickFolder', {
      title: dialogTitle,
      ...(startPath ? { defaultPath: startPath } : {}),
    })
      .then(({ path: chosen }) => {
        if (chosen) onChosen(chosen);
      })
      .catch(onError);
  };
  return (
    <div className="folder-field">
      <span className={path ? 'folder-path' : 'folder-path folder-path-empty'}>{path ?? t('folder.none')}</span>
      <button type="button" className="button" onClick={choose} disabled={disabled}>
        {path ? t('folder.change') : t('folder.choose')}
      </button>
    </div>
  );
}
