import { createHash } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cloneBlock, decodeBlk, emptyBlock, encodeBlk, findBlock, findParam, setParam, type BlkBlock } from '../../packages/blk/src/index.ts';
import { parseJsonc } from '../../packages/jsonc/src/index.ts';

const PROJECTILE = 'client/packs/aces.vromfs.bin/gamedata/weapons/rocketguns/uk_brimstone_dm.blk';
// Brimstone with Kh-38MT Internals 1.0.2, built from the 2.61.0.58 game archive.
const BASE_PROJECTILE_SHA256 = 'b5059d2071c1078f2b6c03d3cf68b85db497b568e2dcc064f0770765ee9943bb';
const TRAIL_PARAMS = new Set([
  'fireEffect', 'smokeEffect', 'smokeEffect2', 'hazeEffect', 'endSmokeViscosity', 'effectOffset', 'hasTracerTrail',
]);

interface FlightTuning {
  sustainSeconds: number;
  cruiseMach: number;
  sustainFireEffect: string;
  sustainSmokeEffect: string;
}

function readTuning(): FlightTuning {
  const data = parseJsonc(readFileSync(new URL('./flight-tuning.jsonc', import.meta.url), 'utf8'));
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('Expected a flight-tuning.jsonc object.');
  }
  const { sustainSeconds, cruiseMach, sustainFireEffect, sustainSmokeEffect } = data as Record<string, unknown>;
  if (typeof sustainSeconds !== 'number' || !Number.isFinite(sustainSeconds) || sustainSeconds <= 0
      || typeof cruiseMach !== 'number' || !Number.isFinite(cruiseMach) || cruiseMach <= 0) {
    throw new Error('sustainSeconds and cruiseMach must be finite positive numbers.');
  }
  if (typeof sustainFireEffect !== 'string' || !sustainFireEffect.trim()
      || typeof sustainSmokeEffect !== 'string' || !sustainSmokeEffect.trim()) {
    throw new Error('Expected a second-stage flame and smoke effect.');
  }
  return { sustainSeconds, cruiseMach, sustainFireEffect, sustainSmokeEffect };
}

function block(parent: BlkBlock, name: string): BlkBlock {
  const result = findBlock(parent, name);
  if (!result) throw new Error(`Missing 1.0.2 BLK block: ${name}.`);
  return result;
}

function real(parent: BlkBlock, name: string): number {
  const result = findParam(parent, name)?.value;
  if (result?.type !== 'real' || !Number.isFinite(result.value)) {
    throw new Error(`Missing or invalid 1.0.2 BLK real: ${parent.name}/${name}.`);
  }
  return result.value;
}

function applyCruise(rocket: BlkBlock, tuning: FlightTuning): void {
  const autopilot = block(block(rocket, 'guidance'), 'propulsionAutopilot');
  const boostCruise = block(autopilot, 'propulsion0');
  const sustainCruise = block(autopilot, 'propulsion1');
  const sustainStart = real(sustainCruise, 'startTimeMin');
  if (sustainStart + tuning.sustainSeconds > real(rocket, 'timeLife')) {
    throw new Error('The second powered phase exceeds the projectile lifetime.');
  }
  const sustain = block(rocket, 'propulsion1');
  setParam(block(sustain, 'impulse0'), 'time', { type: 'real', value: tuning.sustainSeconds });

  const velocity = real(boostCruise, 'cruiseVelocity') * (tuning.cruiseMach / real(rocket, 'machMax'));
  setParam(boostCruise, 'cruiseVelocity', { type: 'real', value: velocity });
  setParam(sustainCruise, 'cruiseVelocity', { type: 'real', value: velocity });
  setParam(rocket, 'machMax', { type: 'real', value: tuning.cruiseMach });
  setParam(rocket, 'maxSpeed', { type: 'real', value: velocity });
}

function applyStageTrails(rocket: BlkBlock, tuning: FlightTuning): void {
  // Stock 2.61.0.58 su_kh_59.blk uses repeated, stage-specific tracerTrail blocks.
  const boost = emptyBlock('tracerTrail');
  boost.params = rocket.params.filter(({ name }) => TRAIL_PARAMS.has(name));
  rocket.params = rocket.params.filter(({ name }) => !TRAIL_PARAMS.has(name));
  setParam(boost, 'hasTracerTrail', { type: 'bool', value: true });
  // Mount both emitters at the offset from the stock 2.61.0.58 uk_brimstone_dm.blk.
  setParam(boost, 'effectOffset', { type: 'point3', value: [-0.95, 0, 0] });

  const sustain = cloneBlock(boost);
  setParam(boost, 'inactiveAtStage2', { type: 'bool', value: true });
  setParam(sustain, 'inactiveAtStage1', { type: 'bool', value: true });
  setParam(sustain, 'fireEffect', { type: 'string', value: tuning.sustainFireEffect });
  setParam(sustain, 'smokeEffect', { type: 'string', value: tuning.sustainSmokeEffect });
  setParam(sustain, 'hazeEffect', { type: 'string', value: '' });
  rocket.blocks.push(boost, sustain);
}

function buildProjectile(source: Uint8Array): Uint8Array {
  if (createHash('sha256').update(source).digest('hex') !== BASE_PROJECTILE_SHA256) {
    throw new Error('Expected the verified Brimstone v1.0.2 projectile as the build input.');
  }
  const tuning = readTuning();
  const document = decodeBlk(source);
  const rocket = block(document, 'rocket');
  applyCruise(rocket, tuning);
  applyStageTrails(rocket, tuning);
  return encodeBlk(document);
}

function writeMod(destination: string, projectile: Uint8Array): void {
  mkdirSync(dirname(destination), { recursive: true });
  mkdirSync(destination);
  try {
    const target = join(destination, PROJECTILE);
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

const { values } = parseArgs({ options: { base: { type: 'string' }, out: { type: 'string' } } });
const base = values.base
  ? resolve(values.base)
  : fileURLToPath(new URL('../../out/versions/1.0.2/brimstone-38mt-internals', import.meta.url));
const destination = values.out
  ? resolve(values.out)
  : fileURLToPath(new URL('../../out/versions/1.0.3/brimstone-38mt-cruise', import.meta.url));
writeMod(destination, buildProjectile(readFileSync(join(base, PROJECTILE))));
console.log(destination);
