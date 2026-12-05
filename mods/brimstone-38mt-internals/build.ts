import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { decodeBlk, encodeBlk, findBlock, findParam, parseSharedNameMap, setParam, type BlkBlock } from '../../packages/blk/src/index.ts';
import { getFile, NAME_MAP_PATH, readArchive } from '../../packages/vromfs/src/index.ts';

// aces.vromfs.bin from the verified WTOffline 2.61.0.58 stock backup.
const STOCK_ACES_SHA256 = '1e572a8d7d788e3311ccdda11fe3a1d386b35288ee6c58567f1169837cbc5e4f';
const BRIMSTONE = 'gamedata/weapons/rocketguns/uk_brimstone_dm.blk';
const KH_38MT = 'gamedata/weapons/rocketguns/su_kh_38mt.blk';
const PRESENTATION = new Set(['mesh', 'offsetForDemonstration', 'rollForDemonstration']);
const NAME_AND_MASS = new Set(['bulletName', 'mass', 'massEnd', 'massEnd1', 'warheadMass']);

function useStockParams(target: BlkBlock, stock: BlkBlock, names: ReadonlySet<string>): void {
  target.params = [
    ...target.params.filter(({ name }) => !names.has(name)),
    ...stock.params.filter(({ name }) => names.has(name)),
  ];
}

function matchStageThrust(rocket: BlkBlock, stock: BlkBlock, forceName: string, startMassName: string): void {
  const force = findParam(rocket, forceName)?.value;
  const donorMass = findParam(rocket, startMassName)?.value;
  const brimstoneMass = findParam(stock, startMassName)?.value;
  if (force?.type !== 'real' || donorMass?.type !== 'real' || brimstoneMass?.type !== 'real'
      || donorMass.value <= 0 || brimstoneMass.value <= 0) {
    throw new Error(`Invalid stock values for ${forceName} and ${startMassName}.`);
  }
  setParam(rocket, forceName, { type: 'real', value: force.value * brimstoneMass.value / donorMass.value });
}

function buildProjectile(stockPack: Uint8Array): Uint8Array {
  const archive = readArchive(stockPack);
  const dictionaryPath = [...archive.files.keys()].find((path) => path.endsWith('.dict'));
  const dictionary = dictionaryPath ? getFile(archive, dictionaryPath) : undefined;
  const { names } = parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary);
  const context = { names, dictionary };
  const brimstone = decodeBlk(getFile(archive, BRIMSTONE), context);
  const kh38mt = decodeBlk(getFile(archive, KH_38MT), context);
  const stockRocket = findBlock(brimstone, 'rocket');
  const rocket = findBlock(kh38mt, 'rocket');
  const burnout = stockRocket && findParam(stockRocket, 'massEnd');
  if (!stockRocket || !rocket || !burnout) throw new Error('Stock projectile or burnout mass field is missing.');

  // Match the stock in-game thrust-to-mass ratio at the start of each stage.
  matchStageThrust(rocket, stockRocket, 'force', 'mass');
  matchStageThrust(rocket, stockRocket, 'force1', 'massEnd');
  useStockParams(kh38mt, brimstone, PRESENTATION);
  useStockParams(rocket, stockRocket, NAME_AND_MASS);
  // The second propulsion stage also requires a burnout mass.
  setParam(rocket, 'massEnd1', burnout.value);
  return encodeBlk(kh38mt);
}

function writeMod(destination: string, projectile: Uint8Array): void {
  mkdirSync(dirname(destination), { recursive: true });
  mkdirSync(destination);
  try {
    const target = join(destination, 'client', 'packs', 'aces.vromfs.bin', BRIMSTONE);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, projectile, { flag: 'wx' });
    const pendingManifest = join(destination, '.mod.jsonc.tmp');
    copyFileSync(new URL('./mod.template.jsonc', import.meta.url), pendingManifest, constants.COPYFILE_EXCL);
    renameSync(pendingManifest, join(destination, 'mod.jsonc'));
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

const { values } = parseArgs({
  options: { stock: { type: 'string' }, out: { type: 'string' } },
});
if (!values.stock) {
  throw new Error('Usage: node mods/brimstone-38mt-internals/build.ts --stock <2.61.0.58 stock aces.vromfs.bin> [--out <new mod folder>]');
}
const stockPack = readFileSync(values.stock);
if (createHash('sha256').update(stockPack).digest('hex') !== STOCK_ACES_SHA256) {
  throw new Error('Expected the original aces.vromfs.bin from client 2.61.0.58.');
}
const destination = values.out
  ? resolve(values.out)
  : fileURLToPath(new URL('../../out/mods/brimstone-38mt-internals', import.meta.url));
writeMod(destination, buildProjectile(stockPack));
console.log(destination);
