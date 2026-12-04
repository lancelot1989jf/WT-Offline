import { join } from 'node:path';
import { z } from 'zod';
import { hardlinkResourceRules, isHardlinkableResource } from '@wto/patcher';
import { ClientOriginSchema, type ClientOrigin } from '@shared/schemas/install.ts';
import { writeJsonAtomic } from '../../util/atomic-json.ts';
import { rawFs } from '../../util/raw-fs.ts';

/** Relative path of the self-describing client identity marker inside a client folder. */
export const CLIENT_MARKER_FILE = join('wtoffline', 'client.json');

export const ClientMarkerSchema = z.object({
  format: z.literal(1),
  origin: ClientOriginSchema,
  createdBy: z.literal('wtoffline-launcher'),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1).optional(),
});
export type ClientMarker = z.output<typeof ClientMarkerSchema>;

/** Cap on qualifying resource files inspected when sampling for hard links. */
const MAX_RESOURCE_SAMPLES = 64;

export function clientMarkerPath(copyFolder: string): string {
  return join(copyFolder, CLIENT_MARKER_FILE);
}

/**
 * Safely read and validate `<copyFolder>/wtoffline/client.json`.
 * Returns `null` when missing, unreadable, malformed, or schema-invalid without throwing.
 */
export async function readClientMarker(copyFolder: string): Promise<ClientMarker | null> {
  try {
    const text = await rawFs().promises.readFile(clientMarkerPath(copyFolder), 'utf8');
    const parsed = ClientMarkerSchema.safeParse(JSON.parse(text) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Atomically write `<copyFolder>/wtoffline/client.json`.
 * Preserves `createdAt` and records `updatedAt` when updating an existing valid marker.
 */
export async function writeClientMarker(copyFolder: string, origin: ClientOrigin): Promise<ClientMarker> {
  const existing = await readClientMarker(copyFolder);
  const now = new Date().toISOString();
  const marker: ClientMarker = existing
    ? {
      format: 1,
      origin,
      createdBy: 'wtoffline-launcher',
      createdAt: existing.createdAt,
      updatedAt: now,
    }
    : {
      format: 1,
      origin,
      createdBy: 'wtoffline-launcher',
      createdAt: now,
    };
  await writeJsonAtomic(clientMarkerPath(copyFolder), marker);
  return marker;
}

/**
 * Lightweight probe for hard-linked read-only resource packs under allowed content directories.
 * Returns `true` as soon as a single qualifying resource reports `nlink >= 2`, or `false` on
 * missing/unreadable directories or when no sampled resource is hard-linked.
 */
export async function detectHardlinkedResources(copyFolder: string): Promise<boolean> {
  const fsPromises = rawFs().promises;
  const rules = hardlinkResourceRules();
  const queue: Array<{ absDir: string; relDir: string }> = rules.allowedDirectories.map((dir) => {
    const clean = dir.replace(/\/+$/, '');
    return { absDir: join(copyFolder, clean), relDir: clean };
  });
  let sampled = 0;

  while (queue.length > 0 && sampled < MAX_RESOURCE_SAMPLES) {
    const current = queue.shift()!;
    let entries;
    try {
      entries = await fsPromises.readdir(current.absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absPath = join(current.absDir, entry.name);
      const relPath = `${current.relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        queue.push({ absDir: absPath, relDir: relPath });
        continue;
      }
      if (!entry.isFile()) continue;

      const lower = entry.name.toLowerCase();
      if (!rules.allowedExtensions.some((ext) => lower.endsWith(ext))) continue;

      try {
        const stats = await fsPromises.lstat(absPath);
        if (!stats.isFile() || !isHardlinkableResource(relPath, stats.size)) continue;
        if (stats.nlink >= 2) return true;
        sampled += 1;
        if (sampled >= MAX_RESOURCE_SAMPLES) return false;
      } catch {
        continue;
      }
    }
  }
  return false;
}
