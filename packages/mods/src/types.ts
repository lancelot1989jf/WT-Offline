/**
 * Shared types for the additive mod system.
 *
 * EXPERIMENTAL: Mod manifest fields, conflict structures, and runtime contracts are under active
 * early development and may change without backwards compatibility.
 */

export const MOD_FORMAT_VERSION = 1;
export const MOD_API_VERSION = '0.1-experimental';

/** Supported client .vromfs.bin packs that mods may patch or add files to. */
export const MODDABLE_CLIENT_PACKS = [
  'char.vromfs.bin',
  'aces.vromfs.bin',
  'gui.vromfs.bin',
  'lang.vromfs.bin',
  'mis.vromfs.bin',
  'game.vromfs.bin',
  'ui/atlases.vromfs.bin',
  'ui/images.vromfs.bin',
] as const;

export type ModdableClientPack = (typeof MODDABLE_CLIENT_PACKS)[number];

export type LocalizedText = string | Readonly<Record<string, string>>;

export type ModRiskBadge = 'data' | 'gui' | 'script' | 'exe';

export interface ModServerConfig {
  /** Relative path to the server script entry (.ts, .mjs, or .js), when present. */
  readonly entry?: string;
  /** Relative path to the server tuning override directory (defaults to "server/tuning"). */
  readonly tuning?: string;
}

export interface ModTechTreeInsertion {
  readonly vehicle: string;
  readonly after: string;
  readonly before: string;
}

export interface ModManifest {
  readonly format: 1;
  readonly id: string;
  readonly name: LocalizedText;
  readonly version: string;
  readonly author: string;
  readonly description?: LocalizedText;
  readonly apiVersion: string;
  readonly gameVersions: readonly string[];
  readonly requires: readonly string[];
  readonly conflicts: readonly string[];
  readonly loadAfter: readonly string[];
  readonly loadBefore: readonly string[];
  readonly techTreeInsertions?: readonly ModTechTreeInsertion[];
  readonly server?: ModServerConfig;
}

export type PackFileAction = 'blk-patch' | 'csv-patch' | 'file';

export interface ModPackOperation {
  readonly pack: ModdableClientPack;
  /** Target path inside the pack (without .patch.blk / .patch.jsonc / .patch.csv suffix). */
  readonly targetPath: string;
  readonly action: PackFileAction;
  /** Path relative to the mod root folder. */
  readonly sourceRelativePath: string;
}

export interface ModContentSummary {
  readonly serverEntry?: string;
  readonly serverTuningFiles: readonly string[];
  readonly packOperations: readonly ModPackOperation[];
  readonly guiPatchDirs: readonly string[];
  readonly exePatchDirs: readonly string[];
  readonly hasClientAddon: boolean;
  /** True when client/addon includes a compiled res/grp_hdr.vromfs.bin index. */
  readonly addonHasGrpHdr: boolean;
  readonly addonRelativeFiles: readonly string[];
  /** Relative paths under client/files (mapped into the game copy root). */
  readonly clientFiles: readonly string[];
  /** Optional relative path to client/config-blk.patch.blk or client/config-blk.patch.jsonc. */
  readonly configBlkPatch?: string;
  readonly badges: readonly ModRiskBadge[];
}

export interface DiscoveredMod {
  readonly folderName: string;
  readonly rootDir: string;
  readonly manifest: ModManifest;
  readonly content: ModContentSummary;
}

export interface ModDiscoveryError {
  readonly folderName: string;
  readonly rootDir: string;
  readonly reason: string;
}

export interface ModDiscoveryResult {
  readonly mods: readonly DiscoveredMod[];
  readonly errors: readonly ModDiscoveryError[];
}

export interface ModPreset {
  readonly id: string;
  readonly name: string;
  readonly order: readonly string[];
  readonly enabled: Readonly<Record<string, boolean>>;
  readonly updatedAt: string;
}

export interface ClientModsConfig {
  readonly format: 1;
  readonly order: readonly string[];
  readonly enabled: Readonly<Record<string, boolean>>;
  readonly activePresetId: string | null;
  readonly presets: readonly ModPreset[];
}

export type ModIssueSeverity = 'error' | 'warning' | 'info';

export type ModIssueKind =
  | 'missing-dependency'
  | 'dependency-disabled'
  | 'dependency-order'
  | 'declared-conflict'
  | 'load-order-hint'
  | 'game-version-mismatch'
  | 'api-version-mismatch'
  | 'pack-file-override'
  | 'pack-blk-shared-target'
  | 'client-file-conflict'
  | 'tuning-file-shared';

export interface ModIssue {
  readonly severity: ModIssueSeverity;
  readonly kind: ModIssueKind;
  readonly modId: string;
  readonly otherModId?: string;
  readonly detail: string;
}

export interface ResolvedModLoadOrder {
  readonly enabledMods: readonly DiscoveredMod[];
  readonly issues: readonly ModIssue[];
  readonly hasBlockingErrors: boolean;
}

/** Pick the best localized display string for a mod field. */
export function resolveLocalizedText(value: LocalizedText, language: string): string {
  if (typeof value === 'string') return value;
  const exact = value[language];
  if (exact) return exact;
  const prefix = language.split('-')[0];
  if (prefix) {
    const partial = Object.entries(value).find(([key]) => key === prefix || key.startsWith(`${prefix}-`));
    if (partial?.[1]) return partial[1];
  }
  return value.en ?? value['en-US'] ?? Object.values(value)[0] ?? '';
}
