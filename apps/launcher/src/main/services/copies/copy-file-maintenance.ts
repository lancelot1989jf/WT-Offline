import type { BigIntStats } from 'node:fs';
import { copyFile, lstat, mkdir } from 'node:fs/promises';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { compareVersions, GAME_FILES, isHardlinkableResource } from '@wto/patcher';
import { AppError } from '@shared/errors.ts';
import type { Copies, GameFolderInspection, InstallRecord } from '@shared/schemas/install.ts';
import type { MaintenanceProgress } from '@shared/schemas/maintenance.ts';
import { inspectGameFolder } from '../game-folder/inspect-game-folder.ts';
import { sameVolume } from '../game-folder/inspect-target-folder.ts';
import { readClientMarker, writeClientMarker } from '../install/client-marker.ts';
import { copyPlannedFiles, isInSkippedSourceFolder, planCopy, type CopyPlan } from '../install/copy-game.ts';
import {
  fileHash,
  linkVerifiedResource,
  sameInode,
  sameResource,
  statFile,
  statHardlinkResource,
  verifyMatchingResource,
} from '../install/hardlink-files.ts';
import { canonicalCopyPath, copyPathContains, listCopies, updateCopyRecord } from '../install/install-record.ts';
import { checkPatches } from '../install/patch-check.ts';
import { STOCK_BACKUP_FOLDER } from '../install/stock-backup.ts';
import { changeCopyFiles, fileInfo, stagedPath } from './change-copy-files.ts';
import { readSource } from './copy-source.ts';

export type Report = (phase: MaintenanceProgress['phase'], doneBytes?: number, totalBytes?: number) => void;

export function isNewer(source: GameFolderInspection | null, version: string | null): boolean {
  return !!source?.version && !!version && compareVersions(source.version, version) > 0;
}

export async function repair(record: InstallRecord, root: string, applying: () => void): Promise<Copies> {
  return changeCopyFiles(root, async (incoming) => {
    const files = Object.values(GAME_FILES);
    for (const file of files) await stageBackup(record.stockBackupPath, file, join(incoming, file));
    applying();
    return { replace: files, remove: [] };
  }, listCopies);
}

export async function updatePreservesSpaceSaving(
  record: InstallRecord,
  source: GameFolderInspection,
  root: string,
): Promise<boolean> {
  return (record.hardlinkedFiles?.length ?? 0) > 0 && await canShareVolume(source.path, root);
}

export async function updateFromSource(record: InstallRecord, root: string, signal: AbortSignal, report: Report): Promise<Copies> {
  const game = await readSource(record);
  if (!game || !isNewer(game, record.gameVersion)) throw new AppError('maintenance_no_update');

  const dataPath = await canonicalCopyPath(record.dataPath);
  const plan = await planCopy(game.path);
  const inventory = plan.files.map((entry) => entry.relativePath);
  const found = new Set(inventory.map(key));
  const linked = record.hardlinkedFiles ?? [];
  const linkedPaths = new Set(linked.map(key));
  const preserveHardlinks = await updatePreservesSpaceSaving(record, game, root);
  // Older installs may have tracked files in folders that source scans now skip.
  const remove = [...new Set([...(record.sourceFiles ?? []), ...linked])].filter(
    (name) => !found.has(key(name)) && !isInSkippedSourceFolder(name),
  );
  const { copy, linksToStage, hardlinkedFiles } = await planUpdateFiles(
    game.path, root, dataPath, plan, linkedPaths, preserveHardlinks, signal,
  );
  for (const file of remove) await scopedInstallFile(dataPath, root, file);

  signal.throwIfAborted();
  const check = await checkPatches(game.path, record.dataPath);
  signal.throwIfAborted();
  const updated = await changeCopyFiles(root, async (incoming) => {
    report('copying', 0, copy.totalBytes);
    let lastReport = 0;
    await copyPlannedFiles(game.path, incoming, copy, signal, ({ doneBytes }) => {
      if (doneBytes === copy.totalBytes || Date.now() - lastReport >= 250) {
        lastReport = Date.now();
        report('copying', doneBytes, copy.totalBytes);
      }
    });
    const stagedLinks = new Map<string, BigIntStats>();
    for (const [relativePath, sourceStamp] of linksToStage) {
      signal.throwIfAborted();
      const staged = join(incoming, relativePath);
      await mkdir(dirname(staged), { recursive: true });
      const linkedStamp = await linkVerifiedResource(join(game.path, relativePath), staged, sourceStamp);
      stagedLinks.set(staged, linkedStamp);
    }
    const stockFiles = Object.values(GAME_FILES).map((file) => join(STOCK_BACKUP_FOLDER, file));
    for (const file of Object.values(GAME_FILES)) {
      signal.throwIfAborted();
      await stageBackup(game.path, file, join(incoming, STOCK_BACKUP_FOLDER, file));
    }
    await verifySourceFiles(game.path, plan, signal);
    if (stagedLinks.size > 0) await verifyStagedLinks(record, game.version, stagedLinks, signal);
    signal.throwIfAborted();
    report('applying', copy.totalBytes, copy.totalBytes);
    return {
      replace: [...copy.files.map(({ relativePath }) => relativePath), ...linksToStage.keys(), ...stockFiles],
      remove,
    };
  }, () => updateCopyRecord(record.id, (latest) => ({
    ...latest, gameVersion: game.version, unavailablePatches: check.unavailable,
    lastCheckedAt: new Date().toISOString(), sourceFiles: inventory,
    ...(preserveHardlinks ? { hardlinkedFiles } : linked.length ? { hardlinkedFiles: [] } : {}),
  })));
  if (!preserveHardlinks && linked.length > 0) {
    const marker = await readClientMarker(root);
    if (marker?.origin === 'hardlink' || (marker === null && record.method === 'copy')) {
      await writeClientMarker(root, 'copy');
    }
  }
  return updated;
}

interface UpdateFilePlan {
  readonly copy: CopyPlan;
  readonly linksToStage: ReadonlyMap<string, BigIntStats>;
  readonly hardlinkedFiles: string[];
}

async function planUpdateFiles(
  source: string,
  root: string,
  dataPath: string,
  plan: CopyPlan,
  linked: ReadonlySet<string>,
  preserveHardlinks: boolean,
  signal: AbortSignal,
): Promise<UpdateFilePlan> {
  const changed: CopyPlan['files'][number][] = [];
  const linksToStage = new Map<string, BigIntStats>();
  const hardlinkedFiles: string[] = [];
  for (const file of plan.files) {
    signal.throwIfAborted();
    const target = await scopedInstallFile(dataPath, root, file.relativePath);
    const sourceFile = join(source, file.relativePath);
    const old = await statFile(target);
    if (preserveHardlinks && isHardlinkableResource(file.relativePath, file.bytes)) {
      const sourceStamp = await statHardlinkResource(sourceFile, file.bytes, signal);
      if (!sourceStamp) throw new AppError('maintenance_source_changed');
      if (!old || !sameResource(old, sourceStamp)) linksToStage.set(file.relativePath, sourceStamp);
      hardlinkedFiles.push(file.relativePath);
      continue;
    }
    const sourceStamp = await statFile(sourceFile);
    if (!sourceStamp?.isFile() || sourceStamp.size !== BigInt(file.bytes)) {
      throw new AppError('maintenance_source_changed');
    }
    if (linked.has(key(file.relativePath)) || !old?.isFile() || sameInode(old, sourceStamp) ||
        old.size !== BigInt(file.bytes)) {
      changed.push(file);
    } else if (Math.trunc(Number(old.mtimeMs)) !== Math.trunc(file.modifiedAt)) {
      const [targetHash, sourceHash] = await Promise.all([
        fileHash(target, signal), fileHash(sourceFile, signal),
      ]);
      if (targetHash !== sourceHash) changed.push(file);
    }
  }
  return {
    copy: {
      files: changed,
      folders: [...new Set(changed.map(({ relativePath }) => dirname(relativePath)))],
      totalBytes: changed.reduce((total, file) => total + file.bytes, 0),
    },
    linksToStage,
    hardlinkedFiles,
  };
}

async function verifySourceFiles(source: string, plan: CopyPlan, signal: AbortSignal): Promise<void> {
  for (const file of plan.files) {
    signal.throwIfAborted();
    const info = await fileInfo(join(source, file.relativePath));
    if (!info?.isFile() || info.size !== file.bytes || info.mtimeMs !== file.modifiedAt) {
      throw new AppError('maintenance_source_changed');
    }
  }
}

export async function convertibleCopy(record: InstallRecord, source: GameFolderInspection, root: string): Promise<boolean> {
  return record.method === 'copy' && source.version !== null &&
    source.version === record.gameVersion && await canShareVolume(source.path, root);
}

export async function compactCopy(record: InstallRecord, root: string, signal: AbortSignal, report: Report): Promise<Copies> {
  const source = await readSource(record);
  if (!source || !await convertibleCopy(record, source, root) ||
      (await inspectGameFolder(root)).version !== source.version) {
    throw new AppError('hardlink_unavailable');
  }

  const plan = await planCopy(source.path);
  const candidates = plan.files.filter(({ relativePath, bytes }) => isHardlinkableResource(relativePath, bytes));
  const total = candidates.reduce((bytes, file) => bytes + file.bytes, 0);
  const dataPath = await canonicalCopyPath(record.dataPath);
  const linked = new Map((record.hardlinkedFiles ?? []).map((path) => [key(path), path]));
  const updated = await changeCopyFiles(root, async (incoming) => {
    const replacements: string[] = [];
    const unchanged = new Map<string, BigIntStats>();
    let checked = 0;
    let matches = 0;
    let lastReport = 0;
    report('checking', 0, total);
    for (const { relativePath, bytes } of candidates) {
      const target = await scopedInstallFile(dataPath, root, relativePath);
      const original = join(source.path, relativePath);
      const match = await verifyMatchingResource(target, original, bytes, signal);
      if (match.status === 'already-linked') {
        linked.set(key(relativePath), relativePath);
        matches += 1;
      } else if (match.status === 'matched') {
        const staged = join(incoming, relativePath);
        await mkdir(dirname(staged), { recursive: true });
        const stagedStamp = await linkVerifiedResource(original, staged, match.sourceStamp);
        unchanged.set(target, match.copyStamp);
        unchanged.set(staged, stagedStamp);
        replacements.push(relativePath);
        linked.set(key(relativePath), relativePath);
        matches += 1;
      }
      checked += bytes;
      if (checked === total || Date.now() - lastReport >= 250) {
        lastReport = Date.now();
        report('checking', checked, total);
      }
    }
    if (!matches) throw new AppError('hardlink_no_match');

    await verifyStagedLinks(record, source.version, unchanged, signal);
    signal.throwIfAborted();
    report('applying', total, total);
    return { replace: replacements, remove: [] };
  }, () => updateCopyRecord(record.id, (latest) => ({ ...latest, hardlinkedFiles: [...linked.values()] })));
  await writeClientMarker(root, 'hardlink');
  return updated;
}

async function canShareVolume(sourcePath: string, root: string): Promise<boolean> {
  return await sameVolume(sourcePath, root) && await sameVolume(sourcePath, dirname(root));
}

async function verifyStagedLinks(
  record: InstallRecord, version: string | null, unchanged: ReadonlyMap<string, BigIntStats>, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if ((await readSource(record))?.version !== version) throw new AppError('hardlink_file_changed');
  for (const [path, stamp] of unchanged) {
    signal.throwIfAborted();
    if (!sameResource(stamp, await lstat(path, { bigint: true }))) throw new AppError('hardlink_file_changed');
  }
}

function key(path: string): string {
  const name = normalize(path);
  return process.platform === 'win32' ? name.toLowerCase() : name;
}

const OFFLINE_DATA_ENTRIES = new Set(['accounts.json', 'saves', 'tuning', 'logs', 'asset-pack', 'decals', 'cache']);

function failLocation(reason: string, details: Record<string, unknown>): never {
  console.warn('[copies] maintenance_location:', reason, details);
  throw new AppError('maintenance_location');
}

async function scopedInstallFile(dataPath: string, root: string, name: string): Promise<string> {
  const target = await stagedPath(root, name);
  if (copyPathContains(join(root, dirname(STOCK_BACKUP_FOLDER)), target)) {
    failLocation('target_inside_wtoffline', { root, target, name });
  }
  // Protect the data folder when it is nested inside the client folder. If an older installation
  // placed dataPath at an ancestor of the client folder, files inside the client folder do not
  // overlap data files stored at the ancestor root.
  if (copyPathContains(root, dataPath)) {
    if (relative(root, dataPath) !== '') {
      if (copyPathContains(dataPath, target)) {
        failLocation('target_inside_nested_data_folder', { root, dataPath, target, name });
      }
    } else {
      const topSegment = normalize(name).split(sep)[0]?.toLowerCase() ?? '';
      if (OFFLINE_DATA_ENTRIES.has(topSegment)) {
        failLocation('target_collides_with_data_entry', { root, dataPath, target, name });
      }
    }
  }
  return target;
}

async function stageBackup(folder: string, file: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const source = join(folder, file);
  if (!(await fileInfo(source))?.isFile()) {
    failLocation('stock_backup_source_missing', { folder, file, source });
  }
  await copyFile(source, target);
}
