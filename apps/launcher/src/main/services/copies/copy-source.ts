import { isAbsolute, join } from 'node:path';
import { AppError } from '@shared/errors.ts';
import type { Copies, GameFolderInspection, InstallRecord } from '@shared/schemas/install.ts';
import { inspectGameFolder } from '../game-folder/inspect-game-folder.ts';
import { canonicalCopyPath, copyPathContains, updateCopyRecord } from '../install/install-record.ts';
import { fileInfo } from './change-copy-files.ts';

export async function readSource(record: InstallRecord): Promise<GameFolderInspection | null> {
  if (!record.sourcePath) return null;
  try {
    return await inspectSource(record, record.sourcePath);
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

export async function setCopySource(record: InstallRecord, path: string | undefined): Promise<Copies> {
  const source = await inspectSource(record, path);
  return updateCopyRecord(record.id, (latest) => {
    if (latest.copyPath !== record.copyPath || latest.dataPath !== record.dataPath) {
      throw new AppError('maintenance_location');
    }
    return { ...latest, sourcePath: source.resolvedPath };
  });
}

async function inspectSource(record: InstallRecord, path: string | undefined): Promise<GameFolderInspection> {
  if (!path || !isAbsolute(path)) throw new AppError('maintenance_source_invalid');
  const [game, copyPath, dataPath] = await Promise.all([
    inspectGameFolder(path), canonicalCopyPath(record.copyPath), canonicalCopyPath(record.dataPath),
  ]);
  const source = game.resolvedPath;
  const overlapsCopy = copyPathContains(source, copyPath) || copyPathContains(copyPath, source);
  if (overlapsCopy || copyPathContains(source, dataPath)) {
    throw new AppError('maintenance_source_overlap');
  }
  if (game.missingFiles.length || !game.version || game.hasOfflineBackup || game.needsStockSource) {
    throw new AppError('maintenance_source_invalid');
  }

  // Verify that the directory has game resources beyond the four files used for patching.
  const [content, languages, missions] = await Promise.all([
    fileInfo(join(source, 'content')),
    fileInfo(join(source, 'lang.vromfs.bin')),
    fileInfo(join(source, 'mis.vromfs.bin')),
  ]);
  if (!content?.isDirectory() || !languages?.isFile() || !missions?.isFile()) {
    throw new AppError('maintenance_source_invalid');
  }
  return { ...game, path: source };
}
