/**
 * Dataset: primary cannon weapon name, capacity, first-stage/autoloader ready-rack count,
 * and selectable ammunition groups (with penetration and prerequisite modifications) for
 * every ground tank model in `aces.vromfs.bin` + `char.vromfs.bin`.
 */
import { findBlock, type BlkBlock } from '@wto/blk';
import type { Dataset, DatasetSource } from './dataset.ts';
import { boolField, numberField, stringField, stringList } from './blk-fields.ts';

const VEHICLE_ECONOMY = 'config/wpcost.blk';
const MODIFICATIONS_CONFIG = 'config/modifications.blk';
const TANK_MODELS_PREFIX = 'gamedata/units/tankmodels/';

export interface TankShellChoice {
  /** Modification name expected by ChangeUnitReflection.bullets[i] (`""` for stock default). */
  readonly modName: string;
  readonly bulletType: string;
  readonly speedMps: number;
  /** Estimated normal penetration at 500 m (mm) for deterministic ranking. */
  readonly pen500Mm: number;
  /** Transitive prerequisite modifications needed to unlock this shell. */
  readonly requires: readonly string[];
}

export interface TankAmmoProfile {
  readonly weaponName: string;
  readonly maxBullets: number;
  readonly isBelt: boolean;
  /** Total firstStage / autoLoad / ammoLoadedInGun shell slots (excluding separate charges). */
  readonly readyRack: number;
  readonly shells: readonly TankShellChoice[];
}

export type TankBotAmmoData = Readonly<Record<string, TankAmmoProfile>>;

interface GlobalModInfo {
  readonly bulletMod?: string;
  readonly requires: readonly string[];
}

interface WeaponBulletMeta {
  readonly bulletType: string;
  readonly speedMps: number;
  readonly pen500Mm: number;
}

export const tankBotAmmo: Dataset<TankBotAmmoData> = {
  id: 'tank-bot-ammo',
  version: 2,
  extract(source: DatasetSource): TankBotAmmoData {
    const globalMods = readGlobalModInfo(source.readBlk('char.vromfs.bin', MODIFICATIONS_CONFIG));
    const wpcost = source.readBlk('char.vromfs.bin', VEHICLE_ECONOMY);
    const acesPaths = new Set(source.listFiles('aces.vromfs.bin').map((p) => p.toLowerCase()));
    const weaponCache = new Map<string, { isBelt: boolean; defaultBullet?: WeaponBulletMeta; sets: Map<string, WeaponBulletMeta> }>();
    const out: Record<string, TankAmmoProfile> = {};

    for (const vehicleBlk of wpcost.blocks) {
      const unitPath = `${TANK_MODELS_PREFIX}${vehicleBlk.name.toLowerCase()}.blk`;
      if (!acesPaths.has(unitPath)) continue;
      const profile = extractTankProfile(source, acesPaths, weaponCache, globalMods, vehicleBlk, unitPath);
      if (profile !== undefined) out[vehicleBlk.name] = profile;
    }
    return out;
  },
};

function readGlobalModInfo(root: BlkBlock): ReadonlyMap<string, GlobalModInfo> {
  const mods = findBlock(root, 'modifications');
  const map = new Map<string, GlobalModInfo>();
  for (const entry of mods?.blocks ?? []) {
    const effects = findBlock(entry, 'effects');
    const bulletMod = stringField(effects, 'additiveBulletMod') ?? stringField(effects, 'bulletMod');
    map.set(entry.name, {
      ...(bulletMod !== undefined ? { bulletMod } : {}),
      requires: stringList(entry, 'reqModification'),
    });
  }
  return map;
}

function extractTankProfile(
  source: DatasetSource,
  acesPaths: ReadonlySet<string>,
  weaponCache: Map<string, { isBelt: boolean; defaultBullet?: WeaponBulletMeta; sets: Map<string, WeaponBulletMeta> }>,
  globalMods: ReadonlyMap<string, GlobalModInfo>,
  wpcostVehicle: BlkBlock,
  unitPath: string,
): TankAmmoProfile | undefined {
  const unitBlk = source.readBlk('aces.vromfs.bin', unitPath);
  const mainWeapon = findMainGunBlock(unitBlk);
  if (!mainWeapon) return undefined;
  const rawBlkPath = stringField(mainWeapon, 'blk');
  const maxBullets = Math.trunc(numberField(mainWeapon, 'bullets') ?? 0);
  if (!rawBlkPath || maxBullets <= 0) return undefined;
  const lowerBlkPath = rawBlkPath.toLowerCase();
  if (!acesPaths.has(lowerBlkPath)) return undefined;

  const weaponName = basenameWithoutExt(rawBlkPath);
  const weaponMeta = loadWeaponMeta(source, weaponCache, lowerBlkPath);
  const readyRack = countReadyRackShells(unitBlk, stringField(mainWeapon, 'trigger') ?? 'gunner0');
  const shells = collectSelectableShells(wpcostVehicle, unitBlk, globalMods, weaponMeta);
  if (shells.length === 0) return undefined;
  return { weaponName, maxBullets, isBelt: weaponMeta.isBelt, readyRack, shells };
}

function findMainGunBlock(unitBlk: BlkBlock): BlkBlock | undefined {
  const common = findBlock(unitBlk, 'commonWeapons');
  if (!common) return undefined;
  return common.blocks.find((block) =>
    stringField(block, 'trigger') === 'gunner0'
    && !(stringField(block, 'blk') ?? '').toLowerCase().includes('dummy_weapon'));
}

function countReadyRackShells(unitBlk: BlkBlock, mainTrigger: string): number {
  const stowages = findBlock(unitBlk, 'ammoStowages');
  if (!stowages) return 0;
  let total = 0;
  for (const stow of stowages.blocks) {
    const triggers = stringList(stow, 'weaponTrigger');
    if (triggers.length > 0 && !triggers.includes(mainTrigger)) continue;
    for (const cluster of stow.blocks) {
      if (cluster.name !== 'shells') continue;
      const isReady = boolField(cluster, 'firstStage') === true
        || boolField(cluster, 'autoLoad') === true
        || boolField(cluster, 'ammoLoadedInGun') === true;
      if (!isReady) continue;
      for (const slot of cluster.blocks) total += Math.max(0, Math.trunc(numberField(slot, 'count') ?? 0));
    }
  }
  return total;
}

function loadWeaponMeta(
  source: DatasetSource,
  cache: Map<string, { isBelt: boolean; defaultBullet?: WeaponBulletMeta; sets: Map<string, WeaponBulletMeta> }>,
  lowerPath: string,
) {
  const cached = cache.get(lowerPath);
  if (cached) return cached;
  const blk = source.readBlk('aces.vromfs.bin', lowerPath);
  const isBelt = boolField(blk, 'isBulletBelt') === true;
  const defaultBlock = findBlock(blk, 'bullet');
  const defaultBullet = defaultBlock ? parseBulletMeta(defaultBlock) : undefined;
  const sets = new Map<string, WeaponBulletMeta>();
  for (const child of blk.blocks) {
    if (child.name === 'bullet') continue;
    const subBullet = findBlock(child, 'bullet');
    if (!subBullet) continue;
    const meta = parseBulletMeta(subBullet);
    if (meta) sets.set(child.name, meta);
  }
  const entry = { isBelt, ...(defaultBullet ? { defaultBullet } : {}), sets };
  cache.set(lowerPath, entry);
  return entry;
}

function parseBulletMeta(bullet: BlkBlock): WeaponBulletMeta | undefined {
  const bulletType = (stringField(bullet, 'bulletType') ?? '').toLowerCase();
  if (!bulletType) return undefined;
  const speedMps = numberField(bullet, 'speed') ?? 0;
  const pen500Mm = estimatePen500Mm(bullet, bulletType, speedMps);
  return { bulletType, speedMps, pen500Mm };
}

function estimatePen500Mm(bullet: BlkBlock, bulletType: string, speedMps: number): number {
  const cum = numberField(findBlock(bullet, 'cumulativeDamage'), 'armorPower');
  const apBlock = findBlock(bullet, 'armorpower');
  const ap500 = numberField(apBlock, 'ArmorPower500m') ?? numberField(apBlock, 'ArmorPower0m') ?? 0;
  if (bulletType.includes('apds_fs')) {
    const dmgBlock = findBlock(bullet, 'damage');
    const kinetic = dmgBlock ? findBlock(dmgBlock, 'kinetic') : undefined;
    const workLen = numberField(kinetic, 'lanzOdermattWorkingLength')
      ?? numberField(kinetic, 'WorkingLength')
      ?? numberField(kinetic, 'Length')
      ?? 0;
    const density = numberField(kinetic, 'lanzOdermattDensity') ?? numberField(kinetic, 'Density') ?? 17000;
    if (workLen > 0) return Math.max(ap500, Math.round(workLen * Math.sqrt(density / 7850) * (speedMps / 1700) * 0.85));
    return Math.max(ap500, Math.round(speedMps * 0.24));
  }
  if (cum !== undefined && cum > ap500) return cum;
  if (ap500 > 0) return ap500;
  const mass = numberField(bullet, 'mass') ?? 0;
  const cal = numberField(bullet, 'damageCaliber') ?? numberField(bullet, 'caliber') ?? 0;
  if (mass > 0 && cal > 0 && speedMps > 100 && !bulletType.includes('he_') && !bulletType.includes('smoke')) {
    return Math.round(0.0022 * Math.pow(mass, 0.55) * Math.pow(speedMps, 1.43) / Math.pow(cal * 1000, 0.65));
  }
  return 0;
}

function collectSelectableShells(
  wpcostVehicle: BlkBlock,
  unitBlk: BlkBlock,
  globalMods: ReadonlyMap<string, GlobalModInfo>,
  weaponMeta: { defaultBullet?: WeaponBulletMeta; sets: Map<string, WeaponBulletMeta> },
): TankShellChoice[] {
  const out: TankShellChoice[] = [];
  if (weaponMeta.defaultBullet) {
    out.push({ modName: '', ...weaponMeta.defaultBullet, requires: [] });
  }
  const wpModsBlock = findBlock(wpcostVehicle, 'modifications');
  const unitModsBlock = findBlock(unitBlk, 'modifications');
  const reqMap = new Map<string, readonly string[]>();
  for (const mod of wpModsBlock?.blocks ?? []) reqMap.set(mod.name, stringList(mod, 'reqModification'));

  for (const mod of wpModsBlock?.blocks ?? []) {
    if (numberField(mod, 'ammoCount') === undefined) continue;
    const unitMod = unitModsBlock ? findBlock(unitModsBlock, mod.name) : undefined;
    const unitModEffects = unitMod ? findBlock(unitMod, 'effects') : undefined;
    const setName = stringField(unitModEffects, 'additiveBulletMod')
      ?? stringField(unitModEffects, 'bulletMod')
      ?? globalMods.get(mod.name)?.bulletMod
      ?? mod.name;
    const meta = weaponMeta.sets.get(setName);
    if (!meta) continue;
    out.push({
      modName: mod.name,
      ...meta,
      requires: collectTransitiveReqs(mod.name, reqMap, globalMods),
    });
  }
  return out;
}

function collectTransitiveReqs(
  modName: string,
  reqMap: ReadonlyMap<string, readonly string[]>,
  globalMods: ReadonlyMap<string, GlobalModInfo>,
): string[] {
  const seen = new Set<string>();
  const queue = [...(reqMap.get(modName) ?? []), ...(globalMods.get(modName)?.requires ?? [])];
  while (queue.length > 0) {
    const next = queue.pop()!;
    if (!next || next === modName || seen.has(next)) continue;
    seen.add(next);
    for (const parent of reqMap.get(next) ?? []) queue.push(parent);
  }
  return [...seen].sort();
}

function basenameWithoutExt(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const file = slash >= 0 ? path.slice(slash + 1) : path;
  return file.endsWith('.blk') ? file.slice(0, -4) : file;
}
