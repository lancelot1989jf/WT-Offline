import { join, normalize } from 'node:path';
import { rawFs } from '../../util/raw-fs.ts';

/**
 * Detection of incomplete optional UHQ texture packs (`uhq_vehicles`, `uhq_aircraft`,
 * `uhq_environment`, etc.) inside a War Thunder folder.
 *
 * War Thunder writes `content/pkg_<name>.rq2` when an optional pack is requested and only writes
 * `content/pkg_<name>.ver` once its download finishes (`PACKAGE_STATUS_OK`). However, at startup
 * `aces.exe` mounts `content.hq/<name>/res/grp_hdr.vromfs.bin` without requiring the `.ver` file,
 * registering every `.dxp.bin` listed in the header and crashing later with fatal error 81110007
 * (`Can't open TexPack`) if any texture pack is missing.
 */

const UHQ_PACK_PATTERN = /^uhq_[a-z0-9_]+$/i;
const UHQ_RQ2_PATTERN = /^pkg_(uhq_[a-z0-9_]+)\.rq2$/i;
const UHQ_VER_PATTERN = /^pkg_(uhq_[a-z0-9_]+)\.ver$/i;

export interface IncompleteUhqPack {
  readonly name: string;
  readonly hasHeader: boolean;
}

/**
 * Inspects `root` for optional UHQ packs that are incomplete:
 * - `content/pkg_<name>.rq2` exists without `content/pkg_<name>.ver` (`PACKAGE_STATUS_REQUESTED`), or
 * - `content.hq/<name>/res/grp_hdr.vromfs.bin` exists with no `.dxp.bin` texture packs beside it.
 */
export async function inspectIncompleteUhqPacks(root: string): Promise<IncompleteUhqPack[]> {
  const rq2Packs = new Set<string>();
  const verPacks = new Set<string>();
  const candidates = new Set<string>();

  for (const name of await readDirNames(join(root, 'content'))) {
    const rq2 = UHQ_RQ2_PATTERN.exec(name);
    if (rq2) {
      const pack = rq2[1]!.toLowerCase();
      rq2Packs.add(pack);
      candidates.add(pack);
      continue;
    }
    const ver = UHQ_VER_PATTERN.exec(name);
    if (ver) verPacks.add(ver[1]!.toLowerCase());
  }

  for (const name of await readDirNames(join(root, 'content.hq'))) {
    if (UHQ_PACK_PATTERN.test(name)) candidates.add(name.toLowerCase());
  }

  const incomplete: IncompleteUhqPack[] = [];
  for (const pack of [...candidates].sort()) {
    const resDir = join(root, 'content.hq', pack, 'res');
    const resFiles = await readDirNames(resDir);
    const hasHeader = resFiles.some((file) => file.toLowerCase() === 'grp_hdr.vromfs.bin');
    const hasDxp = resFiles.some((file) => file.toLowerCase().endsWith('.dxp.bin'));
    const requestedWithoutVer = rq2Packs.has(pack) && !verPacks.has(pack);
    const emptyHeaderOnly = hasHeader && !hasDxp;
    if (requestedWithoutVer || emptyHeaderOnly) {
      incomplete.push({ name: pack, hasHeader });
    }
  }
  return incomplete;
}

/** Names of all incomplete optional UHQ packs in `root`. */
export async function findIncompleteUhqPacks(root: string): Promise<string[]> {
  return (await inspectIncompleteUhqPacks(root)).map((pack) => pack.name);
}

/**
 * Names of incomplete optional UHQ packs in `root` whose `grp_hdr.vromfs.bin` is present,
 * which causes `aces.exe` to mount the pack and fail with 81110007 when streaming textures.
 */
export async function findBlockingIncompleteUhqPacks(root: string): Promise<string[]> {
  return (await inspectIncompleteUhqPacks(root))
    .filter((pack) => pack.hasHeader)
    .map((pack) => pack.name);
}

/**
 * Whether `relativePath` (relative to the War Thunder root) belongs to any UHQ pack in `packs`:
 * `content.hq/<pack>/...`, `patch/content.hq/<pack>/...`, or `content/pkg_<pack>.rq2`.
 */
export function isPathInUhqPacks(relativePath: string, packs: ReadonlySet<string>): boolean {
  if (packs.size === 0) return false;
  const parts = normalize(relativePath).replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);
  if (parts.length >= 2 && parts[0] === 'content.hq') return packs.has(parts[1]!);
  if (parts.length >= 3 && parts[0] === 'patch' && parts[1] === 'content.hq') return packs.has(parts[2]!);
  if (parts.length === 2 && parts[0] === 'content') {
    const rq2 = UHQ_RQ2_PATTERN.exec(parts[1]!);
    return rq2 !== null && packs.has(rq2[1]!);
  }
  return false;
}

async function readDirNames(folder: string): Promise<string[]> {
  try {
    const fsPromises = rawFs().promises;
    await fsPromises.access(folder);
    return await fsPromises.readdir(folder);
  } catch {
    return [];
  }
}
