/**
 * Rebuild char.vromfs.bin: config/network.blk pointed at the local server, the offline
 * version's features turned on in config/game_settings.blk, every vehicle shown in the
 * tech tree (config/shop.blk), and, unless the player gave a decal source, placeholder decal
 * and skin indexes (decals/offline-decal-index.ts).
 */
import { decodeBlk, emptyBlock, encodeBlk } from '@wto/blk';
import {
  DECALS_CONFIG_PATH,
  DECALS_INDEX_PATH,
  mergePlayerDecalIndex,
  offlineDecalIndex,
  SKINS_INDEX_PATH,
} from './decals/offline-decal-index.ts';
import {
  filterPlayerDecalIndexFiles,
  readPlayerDecalIndexFiles,
  scanCachedDdsxFiles,
} from './decals/player-decal-cache.ts';
import { enableFeaturesForEveryone, GAME_SETTINGS_PATH, OFFLINE_FEATURES } from './features/offline-features.ts';
import type { LocalEndpoint } from './network/local-endpoint.ts';
import { redirectNetworkConfig, type NetworkRedirectReport } from './network/redirect-network-config.ts';
import { editPackBlks, readPackBlk, type AddedFile } from './pack-edit.ts';
import { revealHiddenVehicles, SHOP_PATH } from './tech-tree/reveal-hidden-vehicles.ts';

export const NETWORK_CONFIG_PATH = 'config/network.blk';

export interface CharPackResult {
  readonly pack: Uint8Array;
  readonly network: NetworkRedirectReport;
  /** Features that are now on for every player. */
  readonly features: readonly string[];
  /** Vehicles that were hidden from players who had not researched or bought them. */
  readonly revealedVehicles: number;
  /** Decals using placeholder textures; undefined when a legacy web cache supplies its own index. */
  readonly placeholderDecals: number | undefined;
  /** Decals resolved from locally cached .ddsx textures; undefined unless a player index is merged. */
  readonly cachedDecals?: number;
  /** Downloadable skins resolved from locally cached .ddsx textures; undefined unless a player index is merged. */
  readonly cachedSkins?: number;
}

export interface CharPackOptions {
  /** Store the placeholder decal index (false when the player's own web cache is copied). */
  readonly placeholderDecals: boolean;
  /** Real dldata/downloadable_decals.blk and downloadable_skins.blk extracted from the player's cache. */
  readonly decalIndexFiles?: readonly AddedFile[];
  /** Optional player decal cache folder (cache/content, cache, or imported snapshot) used to filter cached .ddsx files. */
  readonly decalCache?: string;
  /** Optional pre-scanned set of cached .ddsx relative paths ("<first2>/<rest>.ddsx", lowercased). */
  readonly cachedDdsx?: ReadonlySet<string>;
  readonly localRegistration: boolean;
}

interface DecalOverlay {
  readonly files: readonly AddedFile[];
  readonly placeholderDecals: number | undefined;
  readonly cachedDecals?: number;
  readonly cachedSkins?: number;
}

export function rebuildCharPack(stockPack: Uint8Array, endpoint: LocalEndpoint, options: CharPackOptions): CharPackResult {
  let network: NetworkRedirectReport | undefined;
  let features: string[] = [];
  let revealedVehicles = 0;
  const decals = resolveDecalOverlay(stockPack, options);
  const pack = editPackBlks(stockPack, [
    { path: NETWORK_CONFIG_PATH, edit: (root) => { network = redirectNetworkConfig(root, endpoint, options.localRegistration); } },
    { path: GAME_SETTINGS_PATH, edit: (root) => { features = enableFeaturesForEveryone(root, OFFLINE_FEATURES); } },
    { path: SHOP_PATH, edit: (root) => { revealedVehicles = revealHiddenVehicles(root); } },
  ], decals.files);
  return {
    pack,
    network: network!,
    features,
    revealedVehicles,
    placeholderDecals: decals.placeholderDecals,
    ...(decals.cachedDecals !== undefined ? { cachedDecals: decals.cachedDecals } : {}),
    ...(decals.cachedSkins !== undefined ? { cachedSkins: decals.cachedSkins } : {}),
  };
}

function resolveDecalOverlay(stockPack: Uint8Array, options: CharPackOptions): DecalOverlay {
  const playerIndexFiles = resolvePlayerIndexFiles(options);
  if (playerIndexFiles !== undefined && playerIndexFiles.length > 0) {
    const decalsConfig = readPackBlk(stockPack, DECALS_CONFIG_PATH);
    const decalsFile = playerIndexFiles.find((file) => file.path === DECALS_INDEX_PATH);
    const skinsFile = playerIndexFiles.find((file) => file.path === SKINS_INDEX_PATH);
    const otherFiles = playerIndexFiles.filter((file) => file.path !== DECALS_INDEX_PATH && file.path !== SKINS_INDEX_PATH);
    const merged = mergePlayerDecalIndex(
      decalsConfig,
      decalsFile ? decodeBlk(decalsFile.content) : emptyBlock(),
    );
    const skinsContent = skinsFile ? skinsFile.content : encodeBlk(emptyBlock());
    const cachedSkins = skinsFile ? decodeBlk(skinsFile.content).blocks.length : 0;
    return {
      files: [
        { path: SKINS_INDEX_PATH, content: skinsContent },
        { path: DECALS_INDEX_PATH, content: merged.content },
        ...otherFiles,
      ],
      placeholderDecals: merged.placeholderDecals,
      cachedDecals: merged.cachedDecals,
      cachedSkins,
    };
  }
  if (options.placeholderDecals) {
    const offline = offlineDecalIndex(readPackBlk(stockPack, DECALS_CONFIG_PATH));
    return { files: offline.files, placeholderDecals: offline.decals };
  }
  return { files: [], placeholderDecals: undefined };
}

function resolvePlayerIndexFiles(options: CharPackOptions): readonly AddedFile[] | undefined {
  if (options.decalIndexFiles !== undefined) {
    if (options.cachedDdsx !== undefined) {
      return filterPlayerDecalIndexFiles(options.decalIndexFiles, options.cachedDdsx);
    }
    if (options.decalCache !== undefined) {
      return filterPlayerDecalIndexFiles(options.decalIndexFiles, scanCachedDdsxFiles(options.decalCache));
    }
    return options.decalIndexFiles;
  }
  if (options.decalCache !== undefined) {
    return readPlayerDecalIndexFiles(options.decalCache);
  }
  return undefined;
}
