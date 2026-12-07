/**
 * Apply ordered mod pack operations (`blk-patch`, `csv-patch`, or added/replaced files)
 * onto an in-memory .vromfs.bin archive without modifying stock backups.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeBlk, encodeBlk, isBinaryBlk, parseBlkText, parseSharedNameMap, type SharedNameContext } from '@wto/blk';
import {
  applyBlkPatch,
  applyBlkTextPatch,
  compileBlkText,
  mergeLocalizationCsv,
  parseBlkPatchDocument,
  resolvePackRelativePath,
  type BlkIncludeResolver,
  type DiscoveredMod,
  type ModPackOperation,
  type ModdableClientPack,
} from '@wto/mods';
import { getFile, NAME_MAP_PATH, putFile, readArchive, writeArchive, type Archive } from '@wto/vromfs';
import { composeTechTreeInsertions, VEHICLE_ECONOMY_PATH } from '../tech-tree/compose-insertions.ts';
import { SHOP_PATH } from '../tech-tree/reveal-hidden-vehicles.ts';

export interface PackOverlayReport {
  readonly pack: ModdableClientPack;
  readonly operationsApplied: number;
}

export function applyModPackOverlays(
  basePack: Uint8Array,
  packName: ModdableClientPack,
  mods: readonly DiscoveredMod[],
): { readonly pack: Uint8Array; readonly report: PackOverlayReport } {
  const relevantMods = mods
    .map((mod) => ({
      mod,
      ops: mod.content.packOperations.filter((op) => op.pack === packName),
    }))
    .filter((entry) => entry.ops.length > 0);
  const insertions = packName === 'char.vromfs.bin'
    ? mods.flatMap(({ manifest }) => (manifest.techTreeInsertions ?? []).map((entry) => ({ ...entry, modId: manifest.id })))
    : [];
  const totalOps = relevantMods.reduce((sum, entry) => sum + entry.ops.length, insertions.length);
  if (totalOps === 0) {
    return { pack: basePack, report: { pack: packName, operationsApplied: 0 } };
  }

  const archive = readArchive(basePack);
  const dictionary = findDictionary(archive);
  const names = archive.files.has(NAME_MAP_PATH)
    ? parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary).names
    : [];

  for (const { mod, ops } of relevantMods) {
    const pendingModFiles = new Map<string, ModPackOperation>();
    for (const op of ops) {
      if (op.action === 'file') {
        pendingModFiles.set(op.targetPath.toLowerCase(), op);
      }
    }

    for (const op of ops) {
      const sourcePath = join(mod.rootDir, ...op.sourceRelativePath.split('/'));
      const where = `mod "${mod.manifest.id}" (${op.sourceRelativePath})`;
      const currentTargetKey = op.targetPath.toLowerCase();
      const resolveInclude = createArchiveIncludeResolver({
        archive,
        names,
        dictionary,
        mod,
        pendingModFiles,
        currentTargetKey: op.action === 'file' ? currentTargetKey : undefined,
        where,
      });

      switch (op.action) {
        case 'blk-patch': {
          const resolvedPath = findArchivePath(archive, op.targetPath);
          if (!resolvedPath) {
            throw new Error(`${where}: target BLK "${op.targetPath}" not found in ${packName}`);
          }
          const root = readOverlayBlk(archive, resolvedPath, { names, dictionary });
          const patchText = readFileSync(sourcePath, 'utf8');
          if (op.sourceRelativePath.toLowerCase().endsWith('.patch.blk')) {
            applyBlkTextPatch(root, patchText, {
              where,
              sourcePath: `${resolvedPath}.patch.blk`,
              resolveInclude,
            });
          } else {
            const patch = parseBlkPatchDocument(patchText, where);
            applyBlkPatch(root, patch, where);
          }
          putFile(archive, resolvedPath, encodeBlk(root));
          break;
        }
        case 'csv-patch': {
          const resolvedPath = findArchivePath(archive, op.targetPath);
          if (!resolvedPath) {
            throw new Error(`${where}: target CSV "${op.targetPath}" not found in ${packName}`);
          }
          const baseText = Buffer.from(getFile(archive, resolvedPath)).toString('utf8');
          const patchText = readFileSync(sourcePath, 'utf8');
          const merged = mergeLocalizationCsv(baseText, patchText);
          putFile(archive, resolvedPath, Buffer.from(merged, 'utf8'));
          break;
        }
        case 'file': {
          const bytes = readFileSync(sourcePath);
          const resolvedPath = findArchivePath(archive, op.targetPath) ?? op.targetPath;
          if (op.targetPath.toLowerCase().endsWith('.blk') && !isBinaryBlk(bytes)) {
            const compiled = compileBlkText(bytes.toString('utf8'), {
              where,
              sourcePath: resolvedPath,
              resolveInclude,
            });
            putFile(archive, resolvedPath, encodeBlk(compiled));
          } else {
            putFile(archive, resolvedPath, bytes);
          }
          pendingModFiles.delete(currentTargetKey);
          break;
        }
      }
    }
  }

  if (insertions.length > 0) {
    const shop = readOverlayBlk(archive, SHOP_PATH, { names, dictionary });
    const economy = readOverlayBlk(archive, VEHICLE_ECONOMY_PATH, { names, dictionary });
    composeTechTreeInsertions(shop, economy, insertions);
    putFile(archive, SHOP_PATH, encodeBlk(shop));
    putFile(archive, VEHICLE_ECONOMY_PATH, encodeBlk(economy));
  }

  return {
    pack: writeArchive(archive),
    report: { pack: packName, operationsApplied: totalOps },
  };
}

function readOverlayBlk(archive: Archive, path: string, shared: SharedNameContext) {
  const raw = getFile(archive, path);
  return isBinaryBlk(raw) ? decodeBlk(raw, shared) : parseBlkText(Buffer.from(raw).toString('utf8'));
}

function createArchiveIncludeResolver(params: {
  readonly archive: Archive;
  readonly names: readonly string[];
  readonly dictionary: Uint8Array | undefined;
  readonly mod: DiscoveredMod;
  readonly pendingModFiles: ReadonlyMap<string, ModPackOperation>;
  readonly currentTargetKey: string | undefined;
  readonly where: string;
}): BlkIncludeResolver {
  return (includePath, fromPath) => {
    const resolvedTarget = resolvePackRelativePath(fromPath, includePath, params.where);
    const key = resolvedTarget.toLowerCase();

    // Allow intra-mod includes regardless of alphabetical filename order, without self-including.
    if (key !== params.currentTargetKey) {
      const pendingOp = params.pendingModFiles.get(key);
      if (pendingOp) {
        const pendingDiskPath = join(params.mod.rootDir, ...pendingOp.sourceRelativePath.split('/'));
        const bytes = readFileSync(pendingDiskPath);
        if (isBinaryBlk(bytes)) {
          return {
            resolvedPath: pendingOp.targetPath,
            content: { kind: 'block', block: decodeBlk(bytes, { names: params.names, dictionary: params.dictionary }) },
          };
        }
        return {
          resolvedPath: pendingOp.targetPath,
          content: { kind: 'text', text: bytes.toString('utf8') },
        };
      }
    }

    const archivePath = findArchivePath(params.archive, resolvedTarget);
    if (!archivePath) return undefined;
    const raw = getFile(params.archive, archivePath);
    if (isBinaryBlk(raw)) {
      return {
        resolvedPath: archivePath,
        content: { kind: 'block', block: decodeBlk(raw, { names: params.names, dictionary: params.dictionary }) },
      };
    }
    return {
      resolvedPath: archivePath,
      content: { kind: 'text', text: Buffer.from(raw).toString('utf8') },
    };
  };
}

function findArchivePath(archive: Archive, wanted: string): string | undefined {
  if (archive.files.has(wanted)) return wanted;
  const lower = wanted.toLowerCase();
  for (const key of archive.files.keys()) {
    if (key.toLowerCase() === lower) return key;
  }
  return undefined;
}

function findDictionary(archive: Archive): Uint8Array | undefined {
  const dictionaries = [...archive.files.keys()].filter((path) => path.endsWith('.dict'));
  return dictionaries.length === 1 ? archive.files.get(dictionaries[0]!) : undefined;
}
