import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { activeDownloadedPack } from '../patch-pack/pack-store.ts';

/**
 * Where the launcher finds what it ships besides its own code: the patch set (exe, GUI and native
 * definitions and version records, @wto/patcher patch-set.ts) and the network hook library.
 *
 * The patch set is the active downloaded adaptation pack when there is a usable one
 * (services/patch-pack/), otherwise the bundled one. A repository checkout uses its own patches/
 * unless WTO_USE_PATCH_PACK=1 is set, so that edits to patches/ take effect while developing.
 */
export interface ResourcePaths {
  /** Root of the patch set. */
  readonly patches: string;
  /** wto_ws.dll, built by native/wto-net/build.ps1. */
  readonly networkHookLibrary: string;
  /** Multi-resolution Windows icon for the window and system tray. */
  readonly appIcon: string;
  /** Bundled example mod templates seeded into an empty mods folder on first use. */
  readonly modTemplates: string;
  /** Launcher-owned mods used by the dedicated test launch action. */
  readonly playtestMods: string;
  /** Modular ground AI daScript sources injected into `game.vromfs.bin` when active. */
  readonly groundAiScripts: string;
}

export function resourcePaths(): ResourcePaths {
  const bundled = bundledResourcePaths();
  const pack = usesDownloadedPacks() ? activeDownloadedPack(bundled.patches) : null;
  return pack ? { ...bundled, patches: pack.root } : bundled;
}

/** The resources that ship with the launcher, ignoring downloaded packs. */
export function bundledResourcePaths(): ResourcePaths {
  if (app.isPackaged) {
    return {
      patches: join(process.resourcesPath, 'patches'),
      networkHookLibrary: join(process.resourcesPath, 'native', 'wto_ws.dll'),
      appIcon: join(process.resourcesPath, 'icon.ico'),
      modTemplates: join(process.resourcesPath, 'mod-templates'),
      playtestMods: join(process.resourcesPath, 'playtest-mods'),
      groundAiScripts: join(process.resourcesPath, 'game-ai', 'ground'),
    };
  }
  // The app path is apps/launcher; the repository is two levels up.
  const repository = resolve(app.getAppPath(), '..', '..');
  return {
    patches: join(repository, 'patches'),
    networkHookLibrary: join(repository, 'build', 'native', 'wto_ws.dll'),
    appIcon: join(repository, 'apps', 'launcher', 'resources', 'icon.ico'),
    modTemplates: join(repository, 'mod-dev-docs', 'templates'),
    playtestMods: join(repository, 'mods'),
    groundAiScripts: join(repository, 'game-ai', 'ground'),
  };
}

export function usesDownloadedPacks(): boolean {
  return app.isPackaged || process.env['WTO_USE_PATCH_PACK'] === '1';
}

/** QA packages carry this marker outside the app bundle to keep their settings and updates isolated. */
export function isInfantryPlaytestLauncher(): boolean {
  return app.isPackaged && existsSync(join(process.resourcesPath, 'infantry-playtest'));
}
