import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cloneBlock, decodeBlk, emptyBlock, encodeBlk, findBlock, findParam, parseSharedNameMap, setParam, type BlkBlock } from '../../packages/blk/src/index.ts';
import { parseJsonc } from '../../packages/jsonc/src/index.ts';
import { getFile, NAME_MAP_PATH, readArchive } from '../../packages/vromfs/src/index.ts';

// aces.vromfs.bin from the verified WTOffline 2.61.0.58 stock backup.
const STOCK_ACES_SHA256 = '1e572a8d7d788e3311ccdda11fe3a1d386b35288ee6c58567f1169837cbc5e4f';
const BRIMSTONE = 'gamedata/weapons/rocketguns/uk_brimstone_dm.blk';
const KH_38MT = 'gamedata/weapons/rocketguns/su_kh_38mt.blk';
const CRUISE_REFERENCE = 'gamedata/weapons/rocketguns/su_kh_35u.blk';
const PRESENTATION = new Set(['mesh', 'offsetForDemonstration', 'rollForDemonstration']);
const STOCK_AIRFRAME = new Set([
  'bulletName', 'mass', 'warheadMass', 'caliber', 'length', 'dragCx', 'CxK', 'WdK',
  'distFromCmToStab', 'maxDeltaAngle', 'thrustDeviation',
]);
const LEGACY_PROPULSION = new Set(['timeFire', 'timeFire1', 'force', 'force1', 'massEnd', 'massEnd1', 'fireDelay']);
const TUNING_KEYS = [
  'boostSeconds', 'boostForce', 'sustainForce', 'boostMassLossShare',
  'cruiseVelocity', 'cruiseMach', 'handlingMultiplier',
] as const;
type FlightTuning = Record<(typeof TUNING_KEYS)[number], number>;

function readFlightTuning(): FlightTuning {
  const data = parseJsonc(readFileSync(new URL('./flight-tuning.jsonc', import.meta.url), 'utf8'));
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('Expected a flight-tuning.jsonc object.');
  }
  const fields = data as Record<string, unknown>;
  const tuning = {} as FlightTuning;
  for (const key of TUNING_KEYS) {
    const value = fields[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`flight-tuning.jsonc: ${key} must be a finite positive number.`);
    }
    tuning[key] = value;
  }
  if (tuning.boostMassLossShare >= 1) {
    throw new Error('flight-tuning.jsonc: boostMassLossShare must be less than 1.');
  }
  return tuning;
}

function useStockParams(target: BlkBlock, stock: BlkBlock, names: ReadonlySet<string>): void {
  target.params = [
    ...target.params.filter(({ name }) => !names.has(name)),
    ...stock.params.filter(({ name }) => names.has(name)),
  ];
}

function requireBlock(parent: BlkBlock, name: string): BlkBlock {
  const block = findBlock(parent, name);
  if (!block) throw new Error(`Missing stock BLK block: ${name}.`);
  return block;
}

function readReal(block: BlkBlock, name: string): number {
  const value = findParam(block, name)?.value;
  if (value?.type !== 'real' || !Number.isFinite(value.value)) {
    throw new Error(`Missing or invalid stock BLK real: ${block.name}/${name}.`);
  }
  return value.value;
}

function writeReal(block: BlkBlock, name: string, value: number): void {
  setParam(block, name, { type: 'real', value });
}

function applyHandling(rocket: BlkBlock, guidance: BlkBlock, stock: BlkBlock, multiplier: number): void {
  useStockParams(rocket, stock, STOCK_AIRFRAME);
  for (const name of ['wingAreaMult', 'finsAoaHor', 'finsAoaVer', 'finsLatAccel']) {
    writeReal(rocket, name, readReal(stock, name) * multiplier);
  }
  // Start with the stock Brimstone game controller and loft profile.
  const stockAutopilot = requireBlock(requireBlock(stock, 'guidance'), 'guidanceAutopilot');
  const autopilot = cloneBlock(stockAutopilot);
  const accelLimit = readReal(stockAutopilot, 'reqAccelMax') * multiplier;
  writeReal(autopilot, 'propNavMult', readReal(stockAutopilot, 'propNavMult') * multiplier);
  writeReal(autopilot, 'reqAccelMax', accelLimit);
  writeReal(rocket, 'loadFactorMax', accelLimit);
  guidance.blocks = guidance.blocks.map((block) => block.name === autopilot.name ? autopilot : block);
}

function timedStage(name: string, time: number, force: number, massLost: number): BlkBlock {
  const stage = emptyBlock(name);
  const impulse = emptyBlock('impulse0');
  writeReal(impulse, 'time', time);
  writeReal(impulse, 'force', force);
  writeReal(impulse, 'massLost', massLost);
  stage.blocks.push(impulse);
  return stage;
}

function applyPropulsion(
  rocket: BlkBlock, guidance: BlkBlock, stock: BlkBlock, cruiseReference: BlkBlock, tuning: FlightTuning,
): void {
  const fireDelay = readReal(rocket, 'fireDelay');
  const sustainStart = fireDelay + tuning.boostSeconds;
  const sustainSeconds = readReal(rocket, 'timeLife') - sustainStart;
  const massLost = readReal(stock, 'mass') - readReal(stock, 'massEnd');
  if (sustainSeconds <= 0 || massLost <= 0) {
    throw new Error('The stock projectile must allow both powered stages within its lifetime and mass range.');
  }
  const boostMassLost = massLost * tuning.boostMassLossShare;
  const boost = timedStage('propulsion0', tuning.boostSeconds, tuning.boostForce, boostMassLost);
  writeReal(boost, 'fireDelay', fireDelay);
  const sustain = timedStage('propulsion1', sustainSeconds, tuning.sustainForce, massLost - boostMassLost);
  rocket.params = rocket.params.filter(({ name }) => !LEGACY_PROPULSION.has(name));
  rocket.blocks.push(boost, sustain);
  writeReal(rocket, 'machMax', tuning.cruiseMach);

  // Timed stages use the stock game's low-speed cruise controller in each stage.
  const reference = requireBlock(requireBlock(cruiseReference, 'guidance'), 'propulsionAutopilot');
  const boostCruise = cloneBlock(requireBlock(reference, 'propulsion0'));
  boostCruise.params = boostCruise.params.filter(({ name }) => name !== 'terminalTimeToHit');
  writeReal(boostCruise, 'cruiseVelocity', tuning.cruiseVelocity);
  const sustainCruise = cloneBlock(boostCruise, 'propulsion1');
  writeReal(sustainCruise, 'startTimeMin', sustainStart);
  const propulsionAutopilot = emptyBlock('propulsionAutopilot');
  propulsionAutopilot.blocks.push(boostCruise, sustainCruise);
  guidance.blocks.push(propulsionAutopilot);
}

function buildProjectile(stockPack: Uint8Array, tuning: FlightTuning): Uint8Array {
  const archive = readArchive(stockPack);
  const dictionaryPath = [...archive.files.keys()].find((path) => path.endsWith('.dict'));
  const dictionary = dictionaryPath ? getFile(archive, dictionaryPath) : undefined;
  const { names } = parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary);
  const context = { names, dictionary };
  const brimstone = decodeBlk(getFile(archive, BRIMSTONE), context);
  const kh38mt = decodeBlk(getFile(archive, KH_38MT), context);
  const cruiseReference = requireBlock(decodeBlk(getFile(archive, CRUISE_REFERENCE), context), 'rocket');
  const stockRocket = requireBlock(brimstone, 'rocket');
  const rocket = requireBlock(kh38mt, 'rocket');
  const guidance = requireBlock(rocket, 'guidance');
  useStockParams(kh38mt, brimstone, PRESENTATION);
  applyHandling(rocket, guidance, stockRocket, tuning.handlingMultiplier);
  applyPropulsion(rocket, guidance, stockRocket, cruiseReference, tuning);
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
writeMod(destination, buildProjectile(stockPack, readFlightTuning()));
console.log(destination);
