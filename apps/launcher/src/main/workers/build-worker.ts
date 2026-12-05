import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import type { MessageEvent } from 'electron';
import { discoverMods, touchedClientPacks, type DiscoveredMod, type ModdableClientPack } from '@wto/mods';
import {
  assertWritableCopy,
  buildGameCopy,
  computeModsBuildFingerprint,
  copyPlayerDecalCache,
  CORE_BUILD_PACKS,
  GAME_PACK_FILE,
  isGroundAiActive,
  playerDecalCacheProblem,
  prepareOptionalStockPacks,
  readPlayerDecalIndexFiles,
  readStockGameFiles,
  syncExternalModFiles,
  writeGameCopy,
  type GameCopyBuild,
  type GameCopyFile,
} from '@wto/patcher';
import { loadGroundAiTuning, multiVehiclePackIds } from '@wto/server';
import type { BuildCommand, BuildReply, BuildRequest } from './build-protocol.ts';

let prepared: {
  readonly request: BuildRequest;
  readonly files: readonly GameCopyFile[];
  readonly decalCache: string | undefined;
  readonly enabledMods: readonly DiscoveredMod[];
  readonly optionalPacksInBuild: readonly ModdableClientPack[];
  readonly fingerprint: string;
} | null = null;

function checkBuildLocation({ stockPath, copyPath, steamLibraryConfirmed }: BuildRequest): void {
  if (relative(copyPath, realpathSync(copyPath)) !== '') throw new Error('The copy path changed during the build.');
  assertWritableCopy(stockPath, copyPath, { steamLibraryConfirmed });
}

function send(reply: BuildReply): void {
  process.parentPort.postMessage(reply);
}

function importedDecals(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try {
    const imported = realpathSync(path);
    if (relative(path, imported) === '' && !playerDecalCacheProblem(imported)) return imported;
  } catch (error) {
    console.warn('[build] the imported decal cache is unavailable:', error);
  }
  return undefined;
}

function resolveOrderedMods(modsDir: string | undefined, enabledModIds: readonly string[] | undefined): DiscoveredMod[] {
  if (!modsDir || !enabledModIds || enabledModIds.length === 0) return [];
  const discovered = discoverMods(modsDir);
  const byId = new Map(discovered.mods.map((mod) => [mod.manifest.id, mod]));
  const ordered: DiscoveredMod[] = [];
  for (const id of enabledModIds) {
    const mod = byId.get(id);
    if (!mod) throw new Error(`enabled mod "${id}" was not found in ${modsDir}`);
    ordered.push(mod);
  }
  return ordered;
}

function logModBuildSummary(result: GameCopyBuild): void {
  if (result.gamePack) {
    console.info(`[build] injected ${result.gamePack.modules.length} ground AI module(s) into ${result.gamePack.archiveFolder}`);
  }
  if (result.mods.enabledModIds.length === 0) return;
  console.info(
    `[build] applied ${result.mods.enabledModIds.length} mod(s): ${result.mods.enabledModIds.join(', ')} ` +
    `(pack overlays=${result.mods.packOverlays.length}, addons=${result.mods.addonMounts.length}, ` +
    `gui=${result.mods.guiPatches.applied.length} ok/${result.mods.guiPatches.failures.length} failed, ` +
    `exe=${result.mods.exePatches.applied.length} ok/${result.mods.exePatches.failures.length} failed)`,
  );
  for (const failure of [...result.mods.guiPatches.failures, ...result.mods.exePatches.failures]) {
    console.warn(`[build] mod "${failure.modId}" patch "${failure.patchId}" skipped: ${failure.reason}`);
  }
}

function build(request: BuildRequest): void {
  checkBuildLocation(request);
  const decalCache = importedDecals(request.decalCache);
  const decalIndexFiles = decalCache ? readPlayerDecalIndexFiles(decalCache) : undefined;
  const enabledMods = resolveOrderedMods(request.modsDir, request.enabledModIds);
  const groundAiConfig = loadGroundAiTuning(request.dataPath, console.info, enabledMods);
  const groundAiActive = isGroundAiActive(groundAiConfig);
  const touchedSet = new Set<ModdableClientPack>(
    touchedClientPacks(enabledMods).filter((pack) => !CORE_BUILD_PACKS.has(pack)),
  );
  if (groundAiActive) touchedSet.add(GAME_PACK_FILE);
  const optionalPacksInBuild = [...touchedSet];
  const extraStockPacks = optionalPacksInBuild.length > 0
    ? prepareOptionalStockPacks(request.copyPath, request.stockPath, optionalPacksInBuild)
    : undefined;

  const result = buildGameCopy({
    stock: readStockGameFiles(request.stockPath),
    patches: request.patches,
    networkHookLibrary: readFileSync(request.networkHookLibrary),
    port: request.port,
    multiVehiclePackIds: multiVehiclePackIds(request.dataPath, console.info, enabledMods),
    placeholderDecals: decalCache === undefined,
    ...(decalIndexFiles ? { decalIndexFiles } : {}),
    hookLogging: request.hookLogging,
    ...(enabledMods.length > 0 ? { mods: enabledMods } : {}),
    ...(extraStockPacks ? { extraStockPacks } : {}),
    groundAi: { scriptsFolder: request.groundAiScripts, config: groundAiConfig },
  });
  const unavailable = [...result.exePatches.failures, ...result.guiPatches.failures, ...result.nativeModules.failures];
  const accepted = new Set(request.acceptedUnavailable);
  if (result.blocking.length > 0 || unavailable.some((failure) => !accepted.has(failure.patchId))) {
    console.error('[build] the copy has unaccepted or essential failures:', unavailable);
    send({ kind: 'failed', error: 'launch_build_unavailable' });
    return;
  }
  logModBuildSummary(result);
  const fingerprint = computeModsBuildFingerprint(
    enabledMods,
    request.port,
    `${request.patches}|groundAi=${JSON.stringify(groundAiConfig)}`,
  );
  prepared = { request, files: result.files, decalCache, enabledMods, optionalPacksInBuild, fingerprint };
  send({ kind: 'prepared', total: prepared.files.length });
}

process.parentPort.on('message', (event: MessageEvent) => {
  const command = event.data as BuildCommand;
  try {
    if (command.kind === 'build') {
      build(command);
      return;
    }
    if (!prepared) throw new Error('No build is ready to write.');
    const { request, files, decalCache, enabledMods, optionalPacksInBuild, fingerprint } = prepared;
    prepared = null;
    checkBuildLocation(request);
    const { copyPath, stockPath } = request;
    if (decalCache) copyPlayerDecalCache(decalCache, copyPath);
    for (const [index, file] of files.entries()) {
      writeGameCopy(copyPath, [file]);
      send({ kind: 'progress', written: index + 1, total: files.length, file: file.path });
    }
    const deployResult = syncExternalModFiles(copyPath, stockPath, enabledMods, optionalPacksInBuild, fingerprint);
    for (const warning of deployResult.warnings) {
      console.warn(`[mods] skipped "${warning.targetRelPath}" from "${warning.modId}": ${warning.reason}`);
    }
    if (deployResult.restoredOptionalPacks.length > 0) {
      console.info(`[mods] restored stock pack(s): ${deployResult.restoredOptionalPacks.join(', ')}`);
    }
    send({ kind: 'written' });
  } catch (error) {
    console.error('[build] preparing the game copy failed:', error);
    send({ kind: 'failed', error: 'launch_build_failed' });
  }
});
