import { join } from 'node:path';
import { app } from 'electron';
import { registerIpcHandlers } from './ipc/handlers.ts';
import { handleArtProtocol, registerArtScheme } from './services/background-art/art-protocol.ts';
import { startLauncherLogging } from './services/diagnostics/launcher-log.ts';
import { stopLaunch } from './services/launch/launch-controller.ts';
import { beginWindowQuit, createMainWindow, showMainWindow } from './services/main-window.ts';
import { isInfantryPlaytestLauncher } from './services/resources/resource-paths.ts';

/**
 * Main process entry. Order:
 * 1. the user data folder (a scratch folder for development runs), the background art scheme and
 *    the single-instance lock;
 * 2. IPC handlers and the background art protocol;
 * 3. the window.
 */

// Development runs point this at a scratch folder so they never touch a real installation's
// settings (it also gives them their own single-instance lock).
const infantryPlaytest = isInfantryPlaytestLauncher();
const userDataOverride = infantryPlaytest
  ? join(app.getPath('appData'), 'WTOffline Launcher Infantry Test')
  : process.env['WTO_LAUNCHER_USER_DATA'];
if (userDataOverride) app.setPath('userData', userDataOverride);

if (process.platform === 'win32') {
  app.setAppUserModelId(infantryPlaytest ? 'com.wtoffline.launcher.infantryTest' : 'com.wtoffline.launcher');
}
registerArtScheme();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  startLauncherLogging();
  app.on('second-instance', () => showMainWindow());
  app.on('window-all-closed', () => app.quit());
  let quitAfterLaunch = false;
  app.on('before-quit', (event) => {
    const cleanup = stopLaunch();
    if (!cleanup) {
      beginWindowQuit();
      return;
    }
    event.preventDefault();
    if (quitAfterLaunch) return;
    quitAfterLaunch = true;
    void cleanup.finally(() => app.quit());
  });
  // A top-level await on whenReady deadlocks an ESM main entry on Windows.
  void app.whenReady().then(() => {
    registerIpcHandlers();
    handleArtProtocol();
    createMainWindow();
  });
}
