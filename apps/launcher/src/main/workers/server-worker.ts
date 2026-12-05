import { discoverMods, type DiscoveredMod } from '@wto/mods';
import { startServer } from '@wto/server';

export type ServerWorkerStatus = 'listening' | 'port-busy' | 'failed';

function loadOrderedMods(modsDir: string | undefined, enabledJson: string | undefined): DiscoveredMod[] {
  if (!modsDir || !enabledJson) return [];
  const ids = JSON.parse(enabledJson) as unknown;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const discovered = discoverMods(modsDir);
  const byId = new Map(discovered.mods.map((mod) => [mod.manifest.id, mod]));
  const mods: DiscoveredMod[] = [];
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const mod = byId.get(id);
    if (!mod) throw new Error(`Enabled mod "${id}" not found in ${modsDir}`);
    mods.push(mod);
  }
  return mods;
}

async function serve(): Promise<void> {
  const [gameFolder, dataFolder, portText, loggingFlag, modsDir, enabledModIdsJson, kivuPlaytestUserId] = process.argv.slice(2);
  const port = Number(portText);
  if (!gameFolder || !dataFolder || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid local server arguments.');
  }
  const loggingEnabled = loggingFlag !== '0';
  const mods = loadOrderedMods(modsDir, enabledModIdsJson);
  const server = await startServer({
    gameFolder,
    dataFolder,
    port,
    loggingEnabled,
    ...(kivuPlaytestUserId === undefined ? {} : { kivuPlaytestUserId }),
    ...(mods.length > 0 ? { mods } : {}),
    report: console.info,
  });
  if (server.logFolder) console.info('Traffic log:', server.logFolder);
  if (server.loadedModIds.length > 0) console.info('Loaded server script mods:', server.loadedModIds.join(', '));
  process.parentPort.once('message', () => {
    void server.close().then(() => process.exit(0)).catch((error: unknown) => {
      console.error('Could not close the local server:', error);
      process.exit(1);
    });
  });
  send('listening');
}

function send(status: ServerWorkerStatus): void {
  process.parentPort.postMessage(status);
}

void serve().catch((error: unknown) => {
  console.error('Could not start the local server:', error);
  send((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'port-busy' : 'failed');
});
