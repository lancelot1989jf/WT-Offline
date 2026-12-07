/**
 * Deploy and cleanly roll back external mod assets (3D model addons, optional companion files,
 * on-demand stock pack backups, and `config.blk` patches) in the game copy.
 *
 * Cross-drive zero-copy strategy (Option A):
 * 1. Dedicated folders (`content/pkg_user/<modId>` and exclusive subdirectories under `client/files`,
 *    such as `UserSkins/<skin>`) use NTFS Directory Junctions — works across drives, needs no admin
 *    privileges, uses 0 extra bytes, and mounts/unmounts in ~1 ms.
 * 2. Shared flat files (such as `sound/mod/*.bank`) try file symlink (works across drives when
 *    Windows Developer Mode is on) -> NTFS hardlink (same drive) -> size/mtime cached copy.
 * 3. Player-owned native files (e.g. manually installed UserSkins/UserSights) are never overwritten;
 *    conflicts are reported and skipped.
 * 4. Hard-linked stock files are unlinked before replacing so online client files are never mutated.
 */
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { formatBlkText, parseBlkText } from '@wto/blk';
import {
  applyBlkPatch,
  applyBlkTextPatch,
  parseBlkPatchDocument,
  type DiscoveredMod,
  type ModdableClientPack,
} from '@wto/mods';
import { GAME_PACK_FILE, hasGroundAiLoader } from '../ground-ai/game-pack.ts';
import { addonMountFolderForMod } from './addon-register.ts';

export const MODS_STATE_FILE = join('wtoffline', 'mods-state.json');
export const CORE_BUILD_PACKS: ReadonlySet<ModdableClientPack> = new Set([
  'char.vromfs.bin',
  'aces.vromfs.bin',
  'gui.vromfs.bin',
]);

export type DeployEntryKind = 'junction' | 'symlink' | 'hardlink' | 'copy';

export interface DeployedModEntry {
  readonly modId: string;
  /** Copy-relative path with forward slashes. */
  readonly targetRelPath: string;
  readonly sourcePath: string;
  readonly kind: DeployEntryKind;
  readonly size?: number;
  readonly mtimeMs?: number;
}

export interface ModsDeployState {
  readonly format: 1;
  readonly entries: readonly DeployedModEntry[];
  /** Optional stock packs backed up on demand under `wtoffline/stock/`. */
  readonly optionalPacksModified: readonly ModdableClientPack[];
  readonly configBlkModified: boolean;
  readonly fingerprint?: string;
}

export interface ModDeployWarning {
  readonly modId: string;
  readonly targetRelPath: string;
  readonly reason: string;
}

export interface ModExternalDeployResult {
  readonly deployed: readonly DeployedModEntry[];
  readonly warnings: readonly ModDeployWarning[];
  readonly restoredOptionalPacks: readonly ModdableClientPack[];
  readonly configBlkPatched: boolean;
}

export function readModsDeployState(copyFolder: string): ModsDeployState {
  const path = join(copyFolder, MODS_STATE_FILE);
  if (!existsSync(path)) {
    return { format: 1, entries: [], optionalPacksModified: [], configBlkModified: false };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ModsDeployState>;
    return {
      format: 1,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      optionalPacksModified: Array.isArray(parsed.optionalPacksModified) ? parsed.optionalPacksModified : [],
      configBlkModified: parsed.configBlkModified === true,
      ...(typeof parsed.fingerprint === 'string' ? { fingerprint: parsed.fingerprint } : {}),
    };
  } catch {
    return { format: 1, entries: [], optionalPacksModified: [], configBlkModified: false };
  }
}

export function writeModsDeployState(copyFolder: string, state: ModsDeployState): void {
  const path = join(copyFolder, MODS_STATE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2), 'utf8');
}

/**
 * Ensure stock copies exist under `<stockBackupFolder>` for any optional .vromfs.bin pack
 * touched by enabled mods, then read and return their stock bytes for overlay building.
 */
export function prepareOptionalStockPacks(
  copyFolder: string,
  stockBackupFolder: string,
  touchedPacks: readonly ModdableClientPack[],
): Partial<Record<ModdableClientPack, Uint8Array>> {
  const packs = [...new Set(touchedPacks)].filter((pack) => !CORE_BUILD_PACKS.has(pack)).map((pack) => ({
    pack,
    backupPath: join(stockBackupFolder, ...pack.split('/')),
    livePath: join(copyFolder, ...pack.split('/')),
  }));
  const missing = packs.filter(({ backupPath }) => !existsSync(backupPath));
  if (missing.length > 0) {
    const modified = new Set(readModsDeployState(copyFolder).optionalPacksModified);
    for (const { pack, livePath, backupPath } of missing) {
      if (modified.has(pack) ||
          (pack === GAME_PACK_FILE && existsSync(livePath) && hasGroundAiLoader(readFileSync(livePath)))) {
        throw new Error(`missing stock pack "${pack}" at ${backupPath}; the game copy is already modified. Restore this pack from the same game version.`);
      }
      if (!existsSync(livePath)) {
        throw new Error(`optional game pack "${pack}" does not exist in copy folder ${copyFolder}`);
      }
    }
    for (const { backupPath, livePath } of missing) {
      mkdirSync(dirname(backupPath), { recursive: true });
      copyFileSync(livePath, backupPath, constants.COPYFILE_EXCL);
    }
  }
  return Object.fromEntries(packs.map(({ pack, backupPath }) => [pack, readFileSync(backupPath)]));
}

/**
 * Synchronize external mod mounts (`client/addon/`, `client/files/`, `config.blk` patches)
 * and restore any previously modified optional packs that are no longer touched.
 */
export function syncExternalModFiles(
  copyFolder: string,
  stockBackupFolder: string,
  mods: readonly DiscoveredMod[],
  optionalPacksInBuild: readonly ModdableClientPack[],
  fingerprint?: string,
): ModExternalDeployResult {
  const previous = readModsDeployState(copyFolder);
  const warnings: ModDeployWarning[] = [];

  // Plan desired external mounts for this launch.
  const desired = planExternalEntries(mods);
  const desiredByTarget = new Map(desired.map((item) => [item.targetRelPath.toLowerCase(), item]));
  const previousByTarget = new Map(previous.entries.map((item) => [item.targetRelPath.toLowerCase(), item]));

  // 1. Remove previous entries that are no longer wanted or changed source/mode.
  for (const oldEntry of previous.entries) {
    const key = oldEntry.targetRelPath.toLowerCase();
    const next = desiredByTarget.get(key);
    const keepUnchanged = next !== undefined
      && next.sourcePath === oldEntry.sourcePath
      && isEntryStillValid(copyFolder, oldEntry);
    if (!keepUnchanged) {
      removeDeployedEntry(copyFolder, oldEntry);
    }
  }

  // 2. Restore optional packs that were modified previously but are no longer touched.
  const activeOptionalSet = new Set(optionalPacksInBuild.filter((pack) => !CORE_BUILD_PACKS.has(pack)));
  const restoredOptionalPacks: ModdableClientPack[] = [];
  for (const oldPack of previous.optionalPacksModified) {
    if (activeOptionalSet.has(oldPack)) continue;
    const backupPath = join(stockBackupFolder, ...oldPack.split('/'));
    const livePath = join(copyFolder, ...oldPack.split('/'));
    if (existsSync(backupPath)) {
      unlinkIfExists(livePath);
      mkdirSync(dirname(livePath), { recursive: true });
      copyFileSync(backupPath, livePath);
      restoredOptionalPacks.push(oldPack);
    }
  }

  // 3. Deploy desired mounts (skipping already-valid unchanged mounts and protecting native player files).
  const deployed: DeployedModEntry[] = [];
  for (const plan of desired) {
    const key = plan.targetRelPath.toLowerCase();
    const prev = previousByTarget.get(key);
    if (prev && prev.sourcePath === plan.sourcePath && isEntryStillValid(copyFolder, prev)) {
      deployed.push(prev);
      continue;
    }

    const targetAbs = join(copyFolder, ...plan.targetRelPath.split('/'));
    // Protect player-managed native files (e.g. manually installed UserSkins/UserSights).
    if (existsSyncSafe(targetAbs) && !previousByTarget.has(key)) {
      warnings.push({
        modId: plan.modId,
        targetRelPath: plan.targetRelPath,
        reason: 'target already exists as a native/player file; skipped to avoid overwriting player content',
      });
      continue;
    }

    const mounted = mountPlannedEntry(copyFolder, plan);
    deployed.push(mounted);
  }

  // 4. Apply or restore config.blk patches.
  const configBlkPatched = syncConfigBlkPatches(copyFolder, stockBackupFolder, mods, previous.configBlkModified);

  writeModsDeployState(copyFolder, {
    format: 1,
    entries: deployed,
    optionalPacksModified: [...activeOptionalSet],
    configBlkModified: configBlkPatched,
    ...(fingerprint !== undefined ? { fingerprint } : {}),
  });

  return { deployed, warnings, restoredOptionalPacks, configBlkPatched };
}

/** Compute a deterministic fingerprint of enabled mods and their source file stamps. */
export function computeModsBuildFingerprint(
  mods: readonly DiscoveredMod[],
  port: number,
  extraSalt = '',
): string {
  const hash = createHash('sha256');
  hash.update(`port=${port};salt=${extraSalt}\n`);
  for (const mod of mods) {
    hash.update(`mod=${mod.manifest.id}@${mod.manifest.version}\n`);
    if (mod.manifest.techTreeInsertions?.length) {
      hash.update(`tech_tree_insertions=${JSON.stringify(mod.manifest.techTreeInsertions)}\n`);
    }
    const filesToStamp = [
      ...mod.content.packOperations.map((op) => op.sourceRelativePath),
      ...mod.content.guiPatchDirs,
      ...mod.content.exePatchDirs,
      ...(mod.content.configBlkPatch ? [mod.content.configBlkPatch] : []),
    ];
    for (const rel of filesToStamp) {
      const abs = join(mod.rootDir, ...rel.split('/'));
      try {
        const st = statSync(abs);
        hash.update(`${rel}:${st.size}:${Math.trunc(st.mtimeMs)}\n`);
      } catch {
        hash.update(`${rel}:missing\n`);
      }
    }
  }
  return hash.digest('hex');
}

interface PlannedMount {
  readonly modId: string;
  readonly targetRelPath: string;
  readonly sourcePath: string;
  readonly isDirectory: boolean;
}

function planExternalEntries(mods: readonly DiscoveredMod[]): PlannedMount[] {
  const plans: PlannedMount[] = [];
  const seenTargets = new Map<string, number>();

  const register = (plan: PlannedMount) => {
    const key = plan.targetRelPath.toLowerCase();
    const existingIdx = seenTargets.get(key);
    if (existingIdx !== undefined) {
      plans[existingIdx] = plan;
    } else {
      seenTargets.set(key, plans.length);
      plans.push(plan);
    }
  };

  // Addons are always mod-exclusive directories -> ideal for cross-drive Junctions.
  for (const mod of mods) {
    if (!mod.content.hasClientAddon) continue;
    register({
      modId: mod.manifest.id,
      targetRelPath: addonMountFolderForMod(mod),
      sourcePath: join(mod.rootDir, 'client', 'addon'),
      isDirectory: true,
    });
  }

  // Companion files under `client/files`: group exclusive leaf directories (e.g. `UserSkins/my_skin`)
  // as cross-drive Junctions whenever only one mod touches that subdirectory.
  const folderOwners = new Map<string, Set<string>>();
  for (const mod of mods) {
    for (const rel of mod.content.clientFiles) {
      const topSub = exclusiveSubdirCandidate(rel);
      if (!topSub) continue;
      const key = topSub.toLowerCase();
      let set = folderOwners.get(key);
      if (!set) {
        set = new Set();
        folderOwners.set(key, set);
      }
      set.add(mod.manifest.id);
    }
  }

  for (const mod of mods) {
    const claimedDirs = new Set<string>();
    for (const rel of mod.content.clientFiles) {
      const topSub = exclusiveSubdirCandidate(rel);
      if (topSub && folderOwners.get(topSub.toLowerCase())?.size === 1) {
        const key = topSub.toLowerCase();
        if (!claimedDirs.has(key)) {
          claimedDirs.add(key);
          register({
            modId: mod.manifest.id,
            targetRelPath: topSub,
            sourcePath: join(mod.rootDir, 'client', 'files', ...topSub.split('/')),
            isDirectory: true,
          });
        }
        continue;
      }
      register({
        modId: mod.manifest.id,
        targetRelPath: rel,
        sourcePath: join(mod.rootDir, 'client', 'files', ...rel.split('/')),
        isDirectory: false,
      });
    }
  }

  return plans;
}

/**
 * Return a safe exclusive subdirectory candidate (e.g. `UserSkins/foo`, `UserSights/bar`,
 * `UserMissions/baz`) that can be mounted as one cross-drive Junction instead of linking
 * every file inside it. Flat shared folders like `sound/mod/*.bank` return undefined.
 */
function exclusiveSubdirCandidate(relPath: string): string | undefined {
  const parts = relPath.split('/');
  if (parts.length < 3) return undefined;
  const root = parts[0]!.toLowerCase();
  if (root === 'userskins' || root === 'usersights' || root === 'usermissions') {
    return `${parts[0]!}/${parts[1]!}`;
  }
  return undefined;
}

function mountPlannedEntry(copyFolder: string, plan: PlannedMount): DeployedModEntry {
  const targetAbs = join(copyFolder, ...plan.targetRelPath.split('/'));
  mkdirSync(dirname(targetAbs), { recursive: true });

  if (plan.isDirectory) {
    try {
      symlinkSync(plan.sourcePath, targetAbs, 'junction');
      return {
        modId: plan.modId,
        targetRelPath: plan.targetRelPath,
        sourcePath: plan.sourcePath,
        kind: 'junction',
      };
    } catch {
      // Fallback for non-NTFS volumes (e.g. exFAT): incremental directory copy.
      copyDirectoryIncremental(plan.sourcePath, targetAbs);
      return {
        modId: plan.modId,
        targetRelPath: plan.targetRelPath,
        sourcePath: plan.sourcePath,
        kind: 'copy',
      };
    }
  }

  // Flat single file: try file symlink (cross-drive when Developer Mode is enabled),
  // then same-drive NTFS hardlink, then cached copy.
  unlinkIfExists(targetAbs);
  try {
    symlinkSync(plan.sourcePath, targetAbs, 'file');
    return {
      modId: plan.modId,
      targetRelPath: plan.targetRelPath,
      sourcePath: plan.sourcePath,
      kind: 'symlink',
    };
  } catch { /* fall through */ }

  try {
    linkSync(plan.sourcePath, targetAbs);
    return {
      modId: plan.modId,
      targetRelPath: plan.targetRelPath,
      sourcePath: plan.sourcePath,
      kind: 'hardlink',
    };
  } catch { /* fall through */ }

  const st = statSync(plan.sourcePath);
  copyFileSync(plan.sourcePath, targetAbs);
  return {
    modId: plan.modId,
    targetRelPath: plan.targetRelPath,
    sourcePath: plan.sourcePath,
    kind: 'copy',
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
}

function isEntryStillValid(copyFolder: string, entry: DeployedModEntry): boolean {
  const targetAbs = join(copyFolder, ...entry.targetRelPath.split('/'));
  if (!existsSyncSafe(targetAbs)) return false;
  if (entry.kind === 'junction' || entry.kind === 'symlink') {
    try {
      return lstatSync(targetAbs).isSymbolicLink() && existsSync(entry.sourcePath);
    } catch {
      return false;
    }
  }
  if (entry.kind === 'hardlink') {
    try {
      const a = statSync(targetAbs);
      const b = statSync(entry.sourcePath);
      return a.ino !== 0 && a.ino === b.ino && a.dev === b.dev;
    } catch {
      return false;
    }
  }
  // Cached copy check.
  if (entry.size !== undefined && entry.mtimeMs !== undefined) {
    try {
      const src = statSync(entry.sourcePath);
      const dst = statSync(targetAbs);
      return src.size === entry.size && Math.abs(src.mtimeMs - entry.mtimeMs) < 2 && dst.size === src.size;
    } catch {
      return false;
    }
  }
  return false;
}

function removeDeployedEntry(copyFolder: string, entry: DeployedModEntry): void {
  const targetAbs = join(copyFolder, ...entry.targetRelPath.split('/'));
  if (!existsSyncSafe(targetAbs)) return;
  try {
    const stat = lstatSync(targetAbs);
    if (entry.kind === 'junction' || stat.isSymbolicLink()) {
      // Remove only the reparse point / symlink, never descending into the source mod folder.
      try {
        unlinkSync(targetAbs);
      } catch {
        rmdirSync(targetAbs);
      }
    } else if (stat.isDirectory()) {
      rmSync(targetAbs, { recursive: true, force: true });
    } else {
      unlinkSync(targetAbs);
    }
  } catch { /* ignore */ }
  pruneEmptyParents(dirname(targetAbs), copyFolder);
}

function copyDirectoryIncremental(srcDir: string, dstDir: string): void {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryIncremental(src, dst);
    } else if (entry.isFile()) {
      const st = statSync(src);
      let same = false;
      try {
        const dstStat = statSync(dst);
        same = dstStat.size === st.size && Math.abs(dstStat.mtimeMs - st.mtimeMs) < 2;
      } catch { /* missing */ }
      if (!same) {
        unlinkIfExists(dst);
        copyFileSync(src, dst);
      }
    }
  }
}

function syncConfigBlkPatches(
  copyFolder: string,
  stockBackupFolder: string,
  mods: readonly DiscoveredMod[],
  previouslyModified: boolean,
): boolean {
  const patchingMods = mods.filter((mod) => mod.content.configBlkPatch !== undefined);
  const liveConfig = join(copyFolder, 'config.blk');
  const backupConfig = join(stockBackupFolder, 'config.blk');

  if (patchingMods.length === 0) {
    if (previouslyModified && existsSync(backupConfig)) {
      unlinkIfExists(liveConfig);
      copyFileSync(backupConfig, liveConfig);
    }
    return false;
  }

  if (!existsSync(backupConfig) && existsSync(liveConfig)) {
    mkdirSync(dirname(backupConfig), { recursive: true });
    copyFileSync(liveConfig, backupConfig);
  }
  const sourceText = existsSync(backupConfig)
    ? readFileSync(backupConfig, 'utf8')
    : existsSync(liveConfig) ? readFileSync(liveConfig, 'utf8') : '';
  const root = parseBlkText(sourceText);

  for (const mod of patchingMods) {
    const relPatchPath = mod.content.configBlkPatch!;
    const patchPath = join(mod.rootDir, ...relPatchPath.split('/'));
    const where = `mod "${mod.manifest.id}" config.blk patch`;
    const patchText = readFileSync(patchPath, 'utf8');
    if (relPatchPath.toLowerCase().endsWith('.patch.blk')) {
      applyBlkTextPatch(root, patchText, { where });
    } else {
      const patch = parseBlkPatchDocument(patchText, where);
      applyBlkPatch(root, patch, where);
    }
  }

  unlinkIfExists(liveConfig);
  writeFileSync(liveConfig, formatBlkText(root), 'utf8');
  return true;
}

function pruneEmptyParents(dir: string, stopAt: string): void {
  let current = dir;
  while (relative(stopAt, current) !== '' && !relative(stopAt, current).startsWith('..')) {
    try {
      if (readdirSync(current).length > 0) return;
      rmdirSync(current);
      current = dirname(current);
    } catch {
      return;
    }
  }
}

function existsSyncSafe(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function unlinkIfExists(path: string): void {
  if (!existsSyncSafe(path)) return;
  try {
    unlinkSync(path);
  } catch { /* ignore */ }
}
