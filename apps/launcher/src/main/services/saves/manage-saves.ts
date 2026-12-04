import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { app, dialog, utilityProcess, type BrowserWindow } from 'electron';
import { compareVersions, isInSteamLibrary } from '@wto/patcher';
import { AppError } from '@shared/errors.ts';
import type { InstallRecord } from '@shared/schemas/install.ts';
import type { AccountEdits, CurrencyEdits, OfficialImportOptions, OfficialPreview, OnlineDataSource, SaveBackup, SaveDetails, SaveList, SaveRegistration, SaveTransfer, ResearchBranch, ResearchOperation, SaveAvatarChoices, SaveResearch } from '@shared/schemas/saves.ts';
import type { SaveReply, SaveResult, SaveTask } from '../../workers/save-protocol.ts';
import { rememberDialogPath, resolveDialogDefaultPath } from '../../util/dialog-paths.ts';
import { maintenanceInProgress } from '../copies/copy-maintenance.ts';
import { canonicalCopyPath, copyPathContains, listCopies, updateCopyRecord } from '../install/install-record.ts';
import { gameProcessRunning, launchInProgress } from '../launch/launch-controller.ts';
import { readInstalledLab } from '../launch/lab-handoff.ts';
import { localServerReady } from '../launch/local-server.ts';
import { forwardProcessOutput } from '../launch/process-output.ts';
import { archivedBackup, backupList, captureSave, changeSaveFolder, readArchive, restoreDirectory, saveBackup, writeArchive, type SaveArchive } from './save-archive.ts';

let writing = false;

export function saveWriteInProgress(): boolean {
  return writing;
}

async function requireCopy(id: string): Promise<InstallRecord> {
  const copy = (await listCopies()).copies.find((record) => record.id === id);
  if (!copy) throw new AppError('copy_not_found');
  return copy;
}

function location(copy: InstallRecord) {
  return { gameFolder: copy.copyPath, dataFolder: copy.dataPath };
}

export async function getSaveList(copyId: string): Promise<SaveList> {
  const copy = await requireCopy(copyId);
  const saves = await run({ operation: 'list', ...location(copy) }) as SaveList['saves'];
  const current = saves.find(({ userId }) => userId === copy.currentSaveId)?.userId ?? saves[0]?.userId ?? null;
  return { saves, current };
}

export async function getSaveDetails(copyId: string, userId: string): Promise<SaveDetails> {
  const copy = await requireCopy(copyId);
  return await run({ operation: 'details', ...location(copy), userId }) as SaveDetails;
}

export async function selectSave(copyId: string, userId: string): Promise<SaveList> {
  await getSaveDetails(copyId, userId);
  await updateCopyRecord(copyId, (record) => ({ ...record, currentSaveId: userId }));
  return getSaveList(copyId);
}

export async function createSave({ copyId, login, password, nick }: SaveRegistration): Promise<SaveList> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    const { userId } = await run({ operation: 'create', ...location(copy), login, password, nick }) as { userId: string };
    await updateCopyRecord(copyId, (record) => ({ ...record, currentSaveId: userId }));
    return getSaveList(copyId);
  });
}

export async function getSaveAvatarChoices(copyId: string): Promise<SaveAvatarChoices> {
  const copy = await requireCopy(copyId);
  return await run({ operation: 'avatars', ...location(copy) }) as SaveAvatarChoices;
}

export async function getSaveAvatarPreview(copyId: string, avatar: string): Promise<string | null> {
  const copy = await requireCopy(copyId);
  return await run({ operation: 'avatarPreview', ...location(copy), avatar }) as string | null;
}

export async function changeSaveAccount(copyId: string, userId: string, edits: AccountEdits): Promise<SaveDetails> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    const changesProfile = edits.premiumDays !== undefined || edits.avatar !== undefined || edits.level !== undefined;
    const before = changesProfile ? await captureSave(copy, userId) : null;
    try {
      await run({ operation: 'editAccount', ...location(copy), userId, edits });
    } catch (error) {
      const rejectedEdit = error instanceof AppError &&
        ['save_nick_invalid', 'save_avatar_invalid', 'save_level_invalid', 'save_not_found'].includes(error.code);
      if (before && !rejectedEdit) {
        await restoreDirectory(copy, userId, before);
      }
      throw error;
    }
    return getSaveDetails(copyId, userId);
  });
}

export async function setSaveCurrencies(copyId: string, userId: string, values: CurrencyEdits): Promise<SaveDetails> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    await run({ operation: 'edit', ...location(copy), userId, values });
    return getSaveDetails(copyId, userId);
  });
}

export async function pickSaveArchive(window: BrowserWindow | null): Promise<{ path: string | null }> {
  const defaultPath = await resolveDialogDefaultPath('save-archive');
  const options = {
    properties: ['openFile' as const],
    filters: [{ name: 'ZIP', extensions: ['zip'] }],
    ...(defaultPath ? { defaultPath } : {}),
  };
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  const chosen = result.canceled ? null : (result.filePaths[0] ?? null);
  if (chosen) await rememberDialogPath('save-archive', chosen);
  return { path: chosen };
}

export async function exportSave(copyId: string, userId: string, window: BrowserWindow | null): Promise<{ path: string | null }> {
  const copy = await requireCopy(copyId);
  await getSaveDetails(copyId, userId);
  const defaultDir = await resolveDialogDefaultPath('save-archive');
  const fileName = `WTOffline-save-${userId}.zip`;
  const options = {
    defaultPath: defaultDir ? join(defaultDir, fileName) : fileName,
    filters: [{ name: 'ZIP', extensions: ['zip'] }],
  };
  const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { path: null };
  try {
    await writeArchive(result.filePath, await captureSave(copy, userId));
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('[saves] could not export the save:', error);
    throw new AppError('save_operation_failed');
  }
  await rememberDialogPath('save-archive', result.filePath);
  return { path: result.filePath };
}

export async function transferSave({ source, copyId, login, password, nick }: SaveTransfer): Promise<SaveList> {
  return write(async () => {
    const target = await requireCopy(copyId);
    let archive: SaveArchive;
    if (source.kind === 'file') {
      archive = await readArchive(source.path);
    } else {
      const parent = await requireCopy(source.copyId);
      await getSaveDetails(parent.id, source.userId);
      archive = await captureSave(parent, source.userId);
    }
    await validateProfile(archive, target);
    const { userId } = await run({ operation: 'create', ...location(target), login, password, nick }) as { userId: string };
    try {
      await restoreDirectory(target, userId, archive);
    } catch (error) {
      await run({ operation: 'remove', ...location(target), userId }).catch((failure) =>
        console.error('[saves] could not remove the unfinished registration:', failure));
      throw error;
    }
    await updateCopyRecord(copyId, (record) => ({ ...record, currentSaveId: userId }));
    return getSaveList(copyId);
  });
}

export async function removeSave(copyId: string, userId: string): Promise<SaveList> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    await getSaveDetails(copyId, userId);
    await changeSaveFolder(copy, userId, () => run({ operation: 'remove', ...location(copy), userId }));
    if (copy.currentSaveId === userId) {
      await updateCopyRecord(copyId, (record) => {
        if (record.currentSaveId !== userId) return record;
        const { currentSaveId: _removed, ...rest } = record;
        return rest;
      });
    }
    return getSaveList(copyId);
  });
}

export async function listSaveBackups(copyId: string, userId: string): Promise<SaveBackup[]> {
  const copy = await requireCopy(copyId);
  return backupList(copy, userId);
}

export async function takeSaveBackup(copyId: string, userId: string): Promise<SaveBackup[]> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    await getSaveDetails(copyId, userId);
    await saveBackup(copy, userId, 'manual');
    return backupList(copy, userId);
  });
}

export async function restoreSaveBackup(copyId: string, userId: string, name: string): Promise<SaveDetails> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    await getSaveDetails(copyId, userId);
    const archive = await archivedBackup(copy, userId, name);
    await validateProfile(archive, copy);
    await saveBackup(copy, userId, 'restore');
    await restoreDirectory(copy, userId, archive);
    return getSaveDetails(copyId, userId);
  });
}

const ONLINE_DATA_FILES = ['global.blk', 'machine.blk', 'storage.blk'] as const;
const ONLINE_DATA_MAX_BYTES = 32 * 1024 * 1024;

function onlineSavesRoot(): string {
  return join(app.getPath('documents'), 'My Games', 'WarThunder', 'Saves');
}

async function offlineClientCacheFolders(userId: string): Promise<string[]> {
  if (!/^\d+$/.test(userId)) return [];
  const root = await canonicalCopyPath(join(app.getPath('documents'), 'My Games', 'WTOffline', 'Saves'));
  const candidates = [join(root, userId, 'production'), join(root, 'last', 'production')];
  const folders: string[] = [];
  for (const candidate of candidates) {
    const resolved = await canonicalCopyPath(candidate);
    if (copyPathContains(root, resolved)) folders.push(resolved);
  }
  return folders;
}

/** Read-only discovery of local online client settings under Documents/My Games/WarThunder/Saves. */
export async function discoverOnlineData(): Promise<OnlineDataSource[]> {
  const root = onlineSavesRoot();
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found: Array<OnlineDataSource & { readonly mtimeMs: number }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    const production = join(root, entry.name, 'production');
    const files: Array<(typeof ONLINE_DATA_FILES)[number]> = [];
    let latestMtime = 0;

    for (const fileName of ONLINE_DATA_FILES) {
      const stats = await lstat(join(production, fileName)).catch(() => null);
      if (!stats || !stats.isFile() || stats.size === 0 || stats.size > ONLINE_DATA_MAX_BYTES) continue;
      files.push(fileName);
      if (stats.mtimeMs > latestMtime) latestMtime = stats.mtimeMs;
    }

    if (files.length > 0) {
      found.push({
        accountId: entry.name,
        folder: production,
        files,
        updatedAt: new Date(latestMtime).toISOString(),
        mtimeMs: latestMtime,
      });
    }
  }

  return found
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.accountId.localeCompare(b.accountId))
    .map(({ mtimeMs: _ignored, ...item }) => item);
}

/**
 * Copy the player's selected online settings files into the offline copy's own staging folder
 * without writing to or modifying the online directory.
 */
export async function copyOnlineData(copyId: string, userId: string, accountId: string): Promise<string[]> {
  if (!/^\d+$/.test(accountId) || !/^\d+$/.test(userId)) throw new AppError('save_official_invalid');
  const copy = await requireCopy(copyId);
  await getSaveDetails(copyId, userId);

  const onlineRoot = await canonicalCopyPath(onlineSavesRoot());
  const sourceDir = await canonicalCopyPath(join(onlineRoot, accountId, 'production'));
  if (!copyPathContains(onlineRoot, sourceDir)) throw new AppError('save_official_location');

  const dataRoot = await canonicalCopyPath(copy.dataPath);
  const stageDir = await canonicalCopyPath(join(dataRoot, 'imported-online-data', userId, accountId));
  if (!copyPathContains(dataRoot, stageDir)) throw new AppError('save_operation_failed');

  const existingFiles: Array<(typeof ONLINE_DATA_FILES)[number]> = [];
  for (const fileName of ONLINE_DATA_FILES) {
    const sourcePath = join(sourceDir, fileName);
    const stats = await lstat(sourcePath).catch(() => null);
    if (!stats || !stats.isFile() || stats.size === 0 || stats.size > ONLINE_DATA_MAX_BYTES) continue;
    existingFiles.push(fileName);
  }
  if (existingFiles.length === 0) throw new AppError('save_official_invalid');

  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  const copied: string[] = [];
  for (const fileName of existingFiles) {
    const targetPath = join(stageDir, fileName);
    await copyFile(join(sourceDir, fileName), targetPath);
    copied.push(targetPath);
  }
  return copied;
}

export async function pickOfficialBackups(window: BrowserWindow | null): Promise<string[]> {
  const defaultPath = await resolveDialogDefaultPath('official-backups');
  const options = {
    properties: ['openFile' as const, 'multiSelections' as const],
    filters: [{ name: 'BLK', extensions: ['blk'] }],
    ...(defaultPath ? { defaultPath } : {}),
  };
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return [];
  if (result.filePaths[0]) await rememberDialogPath('official-backups', result.filePaths[0]);
  return result.filePaths;
}

export async function previewSelectedBackups(
  copyId: string, userId: string, paths: readonly string[],
): Promise<OfficialPreview> {
  const copy = await requireCopy(copyId);
  await getSaveDetails(copyId, userId);
  const selected = await verifyBackupLocations(copy, paths);
  return await run({ operation: 'previewOfficial', ...location(copy), paths: selected }) as OfficialPreview;
}

export async function importSelectedBackups(
  copyId: string, userId: string, paths: readonly string[], options: OfficialImportOptions,
): Promise<OfficialPreview> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    await getSaveDetails(copyId, userId);
    const selected = await verifyBackupLocations(copy, paths);
    const cacheFolders = await offlineClientCacheFolders(userId);
    const before = await captureSave(copy, userId);
    await saveBackup(copy, userId, 'import');
    try {
      return await run({
        operation: 'importOfficial',
        ...location(copy),
        userId,
        paths: selected,
        options,
        ...(cacheFolders.length > 0 ? { offlineClientCacheFolders: cacheFolders } : {}),
      }) as OfficialPreview;
    } catch (error) {
      await restoreDirectory(copy, userId, before);
      throw error;
    }
  });
}

async function verifyBackupLocations(copy: InstallRecord, paths: readonly string[]): Promise<string[]> {
  const documents = await canonicalCopyPath(join(app.getPath('documents'), 'My Games', 'WarThunder'));
  const stock = copy.sourcePath && await canonicalCopyPath(copy.sourcePath);
  return Promise.all(paths.map(async (path) => {
    if (!isAbsolute(path)) throw new AppError('save_official_location');
    const selected = await canonicalCopyPath(path);
    if (isInSteamLibrary(selected) || copyPathContains(documents, selected) || (stock && copyPathContains(stock, selected))) {
      throw new AppError('save_official_location');
    }
    return selected;
  }));
}

export async function getSaveResearch(copyId: string, userId: string, branch: ResearchBranch | undefined): Promise<SaveResearch> {
  const copy = await requireCopy(copyId);
  return await run({ operation: 'readResearch', ...location(copy), userId, ...(branch ? { branch } : {}) }) as SaveResearch;
}

export async function changeSaveResearch(copyId: string, userId: string, branch: ResearchBranch, action: ResearchOperation): Promise<SaveResearch> {
  return write(async () => {
    const copy = await requireCopy(copyId);
    return await run({ operation: 'editResearch', ...location(copy), userId, branch, action }) as SaveResearch;
  });
}

async function validateProfile(archive: SaveArchive, copy: InstallRecord): Promise<void> {
  const profile = archive.files['profile.blk'];
  if (!profile) return;
  const filter = archive.gameVersion === null || copy.gameVersion === null ||
    compareVersions(archive.gameVersion, copy.gameVersion) > 0;
  archive.files['profile.blk'] = await run({ operation: 'filter', ...location(copy), profile, filter }) as Uint8Array;
}

async function write<T>(operation: () => Promise<T>): Promise<T> {
  if (writing || launchInProgress() || maintenanceInProgress()) throw new AppError('save_read_only');
  writing = true;
  try {
    if (await gameProcessRunning(AbortSignal.timeout(4000)) || await labServerRunning()) {
      throw new AppError('save_read_only');
    }
    return await operation();
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('[saves] could not write the save:', error);
    throw new AppError('save_operation_failed');
  } finally {
    writing = false;
  }
}

async function labServerRunning(): Promise<boolean> {
  const lab = await readInstalledLab().catch(() => null);
  if (!lab) return false;
  return localServerReady(lab.port);
}

async function run(task: SaveTask): Promise<SaveResult> {
  const child = utilityProcess.fork(join(import.meta.dirname, 'save-worker.js'), [], { serviceName: 'WTOffline save management', stdio: 'pipe' });
  forwardProcessOutput(child.stdout, 'saves', 'info');
  forwardProcessOutput(child.stderr, 'saves', 'error');
  try {
    return await new Promise<SaveResult>((resolve, reject) => {
      child.once('exit', () => reject(new AppError('save_operation_failed')));
      child.once('message', (reply: SaveReply) => {
        if (reply.ok) resolve(reply.result);
        else reject(new AppError(reply.error));
      });
      child.postMessage(task);
    });
  } finally {
    child.removeAllListeners('exit');
    child.kill();
  }
}
