import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cloneBlock, decodeBlk, findBlock, findParam, parseSharedNameMap, setParam, type BlkBlock } from '../../packages/blk/src/index.ts';
import { parseJsonc } from '../../packages/jsonc/src/index.ts';
import type { BlkPatchOp } from '../../packages/mods/src/blk-patch.ts';
import { getFile, NAME_MAP_PATH, readArchive } from '../../packages/vromfs/src/index.ts';

// Original 2.61.0.58 aces.vromfs.bin from a verified WTOffline stock backup.
const STOCK_SHA256 = '1e572a8d7d788e3311ccdda11fe3a1d386b35288ee6c58567f1169837cbc5e4f';
const BASE_MOD = new URL('../typhoon-performance/', import.meta.url);
const ACE_LAYER = 'client/packs/aces.vromfs.bin';
const CONTAINERS = 'gamedata/weapons/containers';
const TYPHOON = /^gamedata\/flightmodels\/ef_2000[^/]*\.blk$/;
const UNLOCK = 'us_aim_120c';

// The preset names and attachment emitters come from the six stock Typhoon WeaponSlots blocks.
const SLOTS = [
  { index: 2, source: 'aim_120c_slot2_x2', tmc: true },
  { index: 4, source: 'paveway_iv_slot4_x2', tmc: false },
  { index: 5, source: 'aim_120c_slot5', tmc: false },
  { index: 6, source: 'aim_120c_default_slot6', tmc: false },
  { index: 8, source: 'aim_120c_default_slot8', tmc: false },
  { index: 9, source: 'aim_120c_slot9', tmc: false },
  { index: 10, source: 'paveway_iv_slot10_x2', tmc: false },
  { index: 12, source: 'aim_120c_slot12_x2', tmc: true },
] as const;

const TMC_C = 'tmc_eurofighter_aim_120c.blk';
const ADAPTER_C = 'us_f_15_aim_120_adapter_x2_aim_120c.blk';
const ADAPTER_D = 'us_f_15_aim_120_adapter_x2_aim_120d.blk';
const MICA = 'gamedata/weapons/rocketGuns/fr_mica_em.blk';
const AIM_120D = 'gamedata/weapons/rocketGuns/us_aim_120d.blk';
const TMC_D = 'wto_typhoon_tmc_aim120d_x2.blk';
const TMC_MICA = 'wto_typhoon_tmc_mica_em_x2.blk';
const ADAPTER_MICA = 'wto_typhoon_mica_em_x2.blk';
const DERIVED_RACKS = [
  { file: TMC_D, source: TMC_C, missile: AIM_120D },
  { file: TMC_MICA, source: TMC_C, missile: MICA },
  { file: ADAPTER_MICA, source: ADAPTER_C, missile: MICA },
];
const LOADOUTS = [
  { name: 'aim_120c_5', tmc: TMC_C, adapter: ADAPTER_C },
  { name: 'aim_120d', tmc: TMC_D, adapter: ADAPTER_D },
  { name: 'mica_em', tmc: TMC_MICA, adapter: ADAPTER_MICA },
];

function requireBlock(parent: BlkBlock, name: string): BlkBlock {
  const block = findBlock(parent, name);
  if (!block) throw new Error(`Missing BLK block "${name}" in "${parent.name}".`);
  return block;
}

function readString(parent: BlkBlock, name: string): string {
  const value = findParam(parent, name)?.value;
  if (value?.type !== 'string' || !value.value) throw new Error(`Missing BLK string "${name}" in "${parent.name}".`);
  return value.value;
}

function presetAt(slot: BlkBlock, name: string): BlkBlock {
  const preset = slot.blocks.find((block) => block.name === 'WeaponPreset' && findParam(block, 'name')?.value.value === name);
  if (!preset) throw new Error(`Missing Typhoon stock loadout "${name}".`);
  return preset;
}

function twinPreset(
  source: BlkBlock, template: BlkBlock, mount: typeof SLOTS[number], name: string, container: string,
): BlkBlock {
  const preset = cloneBlock(source);
  const rack = cloneBlock(requireBlock(template, 'Weapon'));
  setParam(preset, 'name', { type: 'string', value: name });
  setParam(preset, 'iconType', { type: 'string', value: readString(template, 'iconType') });
  setParam(preset, 'reqModification', { type: 'string', value: UNLOCK });
  setParam(rack, 'blk', { type: 'string', value: `${CONTAINERS}/${container}` });
  setParam(rack, 'emitter', { type: 'string', value: readString(requireBlock(source, 'Weapon'), 'emitter') });

  // The stock wing rack's adjacent-preset bans also apply to the two new missile choices.
  // Inboard slots borrow attachment nodes, so the bomb donor's targeting-pod dependency stays out.
  preset.blocks = preset.blocks
    .filter((block) => ['Weapon', 'ShowNodes', 'HideNodes'].includes(block.name)
      || (mount.tmc && block.name === 'BannedWeaponPreset'))
    .map((block) => block.name === 'Weapon' ? rack : block);
  return preset;
}

function loadoutPatches(model: BlkBlock): BlkPatchOp[] {
  const slots = requireBlock(model, 'WeaponSlots').blocks.filter((block) => block.name === 'WeaponSlot');
  requireBlock(requireBlock(model, 'modifications'), UNLOCK);
  const required = SLOTS.map((mount) => {
    const position = slots.findIndex((slot) => findParam(slot, 'index')?.value.value === mount.index);
    const slot = slots[position];
    if (!slot) throw new Error(`Missing Typhoon slot ${mount.index}.`);
    return { mount, position, source: presetAt(slot, mount.source), slot };
  });
  const stockTwin = required[0]?.source;
  if (!stockTwin || readString(requireBlock(stockTwin, 'Weapon'), 'blk').toLowerCase() !== `${CONTAINERS}/${TMC_C}`) {
    throw new Error('Expected the stock Typhoon twin AIM-120C-5 rack in slot 2.');
  }
  return required.flatMap(({ mount, position, source, slot }) => {
    const choices = mount.tmc ? LOADOUTS.slice(1) : LOADOUTS;
    return choices.map((loadout): BlkPatchOp => {
      const name = `wto_typhoon_${loadout.name}_slot${mount.index}_x2`;
      if (slot.blocks.some((block) => findParam(block, 'name')?.value.value === name)) {
        throw new Error(`Duplicate Typhoon loadout "${name}".`);
      }
      const rack = mount.tmc ? loadout.tmc : loadout.adapter;
      return {
        op: 'addBlock',
        path: ['WeaponSlots', `WeaponSlot[${position}]`],
        name: 'WeaponPreset',
        block: twinPreset(source, stockTwin, mount, name, rack),
      };
    });
  });
}

function originalOps(path: string): unknown[] {
  const parsed = parseJsonc(readFileSync(path, 'utf8')) as { ops?: unknown };
  if (!Array.isArray(parsed?.ops)) throw new Error(`Expected the original Typhoon patch at ${path}.`);
  return parsed.ops;
}

function writeMod(stock: Uint8Array, destination: string): void {
  if (createHash('sha256').update(stock).digest('hex') !== STOCK_SHA256) {
    throw new Error('Expected the verified 2.61.0.58 stock aces.vromfs.bin.');
  }
  const archive = readArchive(stock);
  const dictionary = [...archive.files].find(([path]) => path.endsWith('.dict'))?.[1];
  const { names } = parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary);
  const models = [...archive.files.keys()].filter((path) => TYPHOON.test(path));
  if (models.length !== 6) throw new Error('Expected six stock Typhoon aircraft.');
  for (const path of [TMC_C, ADAPTER_C, ADAPTER_D]) getFile(archive, `${CONTAINERS}/${path}`);
  for (const { missile } of DERIVED_RACKS) getFile(archive, missile.toLowerCase());

  mkdirSync(dirname(destination), { recursive: true });
  mkdirSync(destination);
  try {
    cpSync(new URL('client', BASE_MOD), join(destination, 'client'), { recursive: true });
    for (const path of models) {
      const model = decodeBlk(getFile(archive, path), { names, dictionary });
      const target = join(destination, ACE_LAYER, `${path}.patch.jsonc`);
      const ops = [...originalOps(target), ...loadoutPatches(model)];
      writeFileSync(target, JSON.stringify({ ops }, null, 2) + '\n');
    }
    const rackFolder = join(destination, ACE_LAYER, CONTAINERS);
    mkdirSync(rackFolder, { recursive: true });
    for (const { file, source, missile } of DERIVED_RACKS) {
      const text = `include "${source}"\n"@override:blk":t="${missile}"\n`;
      writeFileSync(join(rackFolder, file), text, { flag: 'wx' });
    }
    cpSync(new URL('./mod.template.jsonc', import.meta.url), join(destination, 'mod.jsonc'));
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

const { values } = parseArgs({ options: { stock: { type: 'string' }, out: { type: 'string' } } });
if (!values.stock) throw new Error('Usage: node mods/typhoon-enhanced/build.ts --stock <2.61.0.58 stock aces.vromfs.bin> [--out <new mod folder>]');
const destination = values.out
  ? resolve(values.out)
  : fileURLToPath(new URL('../../out/versions/1.1.0/typhoon-enhanced', import.meta.url));
writeMod(readFileSync(values.stock), destination);
console.log(destination);
