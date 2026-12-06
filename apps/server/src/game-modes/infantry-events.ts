import { emptyBlock, setParam, type BlkBlock } from '@wto/blk';
import { MAX_BATTLE_CREW_SLOTS } from '../battle/battle-extra-slots.ts';
import { unitClassOfExpClass, vehicleMrank } from '../battle/battle-ranks.ts';
import { stringField } from '../game-data/datasets/blk-fields.ts';
import type { MultiplayerMissions } from '../game-data/datasets/multiplayer-missions.ts';
import type { CatalogueVehicle } from '../game-data/datasets/vehicle-catalogue.ts';
import type { RegisteredInfantryEvent } from '../mods/server-mod-runtime.ts';
import { GAME_MODE_CATALOGUE } from './catalogue/catalogue.ts';
import type { GameModeDeclaration, ProvidedInfantry, UnitClass } from './catalogue/game-mode-declaration.ts';
import { ALLOWED_SWITCH } from './mission-pool.ts';
import { UNLIMITED_RESPAWNS } from './mode-definition.ts';

/** Local launcher scenarios supported by the bundled offline infantry mod. */
export const INFANTRY_PLAYTEST_MODES = [
  'wto_offline_infantry_kivu_combined',
  'wto_offline_infantry_almassa',
  'wto_offline_infantry_granitograd',
] as const;

// These are scalar fields in mission_settings/mission of the stock infantry missions.
const INFANTRY_RULE_KEYS = [
  'useHumanBots', 'loadExtraNavMeshes', 'customArtillery', 'customHUD', 'nameKillStreaks',
  'detectionZoneVisibilityDistance', 'killZoneVisibilityDistance', 'enableLoneFightersMode',
  'enableSpawnOnSquadMode', 'restrictArtilleryCameraUse', 'scoreTicketBleed',
  'totalDominationX2', 'totalDominationX4', 'totalDominationX10',
];
// Installed pkg_infantry files in the 2.61.0.58 content set. The version marker alone can outlive the pack.
const INFANTRY_CONTENT = [
  'content/infantry.ver',
  'content/infantry.rq2',
  'content/pkg_infantry/res/pkg_infantry_characters/game_logic.grp',
  'content/pkg_infantry/res/pkg_infantry_equipment/items.dxp.bin',
];
const MAX_INFANTRY_TEAM_SIZE = 64;
const RESPAWN_TAG: Readonly<Record<UnitClass, string>> = {
  human: 'human', tank: 'tank', helicopter: 'helicopter', aircraft: 'air', ship: 'ship',
};

export function catalogueWithInfantryEvents(
  registrations: readonly RegisteredInfantryEvent[],
  missions: MultiplayerMissions,
  vehicles: readonly CatalogueVehicle[],
  countries: readonly string[],
  hasFile: (path: string) => boolean,
  report: (message: string) => void,
): readonly GameModeDeclaration[] {
  if (registrations.length === 0) return GAME_MODE_CATALOGUE;
  const catalogue = [...GAME_MODE_CATALOGUE];
  const ids = new Set(catalogue.map((mode) => mode.gameModeId));
  const names = new Set(catalogue.flatMap((mode) => [mode.name, mode.economicName]));
  const soldiers = new Map(vehicles.filter((unit) => unit.unitClass === 'exp_human')
    .map((unit) => [unit.name, unit]));
  const vehiclesByName = new Map(vehicles.map((unit) => [unit.name, unit]));
  for (const { event, modId } of registrations) {
    const warn = (problem: string) => report(`[mod:${modId}] infantry event ${event.name}: ${problem}, left out`);
    if (!Number.isSafeInteger(event.gameModeId) || event.gameModeId <= 0 || event.gameModeId > 0x7fffffff
      || !/^[a-z][a-z0-9_]+$/.test(event.name) || !/^[a-z0-9_]+$/.test(event.missionName) || !event.locName
      || !(event.missionCategory === 'infdom' || event.missionCategory === 'infctr')) {
      warn('invalid event declaration');
      continue;
    }
    if (ids.has(event.gameModeId) || names.has(event.name)) {
      warn('duplicate mode ID or name');
      continue;
    }
    const mission = missions.missions[event.missionName];
    const listed = missions.categories.some(({ name, missions: rotation }) =>
      name === event.missionCategory && rotation.includes(event.missionName));
    if (!listed || !mission?.infantry || !mission.playerSlots.teamA || !mission.playerSlots.teamB) {
      warn(`missing two-sided ${event.missionCategory}/${event.missionName}`);
      continue;
    }
    if (mission.infantry.missingImports.length > 0) {
      warn(`missing mission imports: ${mission.infantry.missingImports.join(', ')}`);
      continue;
    }
    const level = mission.level;
    if (!level || !/^levels\/[a-z0-9_]+\.bin$/i.test(level)) {
      warn('missing or invalid infantry map');
      continue;
    }
    const missingFile = [level, ...INFANTRY_CONTENT].find((path) => !hasFile(path));
    if (missingFile) {
      warn(`missing infantry content or map: ${missingFile}`);
      continue;
    }
    const { respawnTags } = mission.infantry;
    const allowedHumans = mission.infantry.allowedHumans
      ?? buildSoldierPool(event.botUnitsByCountry, mission.countryAllies, mission.countryAxis, soldiers);
    const infantry = allowedHumans && providedInfantry(event.unitsByCountry, allowedHumans, mission.countryAllies,
      mission.countryAxis, soldiers, countries);
    const usesHumanBots = mission.missionParams.some(({ name, value }) =>
      name === 'useHumanBots' && value.type === 'bool' && value.value);
    if (!infantry || !usesHumanBots || !respawnTags.A.includes('human') || !respawnTags.B.includes('human')) {
      warn('missing infantry AI pool or invalid soldier roster');
      continue;
    }
    const testClasses = (Object.keys(ALLOWED_SWITCH) as UnitClass[]).filter((unitClass) =>
      unitClass === 'human' || mission.allowedUnitTypes[ALLOWED_SWITCH[unitClass]] === true);
    if (event.supportUnitsByCountry && testClasses.some((unitClass) =>
      !respawnTags.A.includes(RESPAWN_TAG[unitClass]) || !respawnTags.B.includes(RESPAWN_TAG[unitClass]))) {
      warn('a supplied class is missing a spawn on one of the sides');
      continue;
    }
    const supportByCountry = validateSupportUnits(event.supportUnitsByCountry, infantry, testClasses, vehiclesByName);
    if (!supportByCountry) {
      warn('the supplied test lineup is missing a supported class or contains an invalid unit');
      continue;
    }
    const fillMissionSlots = event.fillMissionSlots === true;
    const allowedClasses: readonly UnitClass[] = supportByCountry.size > 0 ? testClasses : ['human'];
    const limits = supportByCountry.size > 0 ? {
      minMrank: 0,
      maxMrank: vehicles.reduce((mrank, unit) => supportByCountry.has(unit.country)
        ? Math.max(mrank, vehicleMrank(unit, 'realistic', 'human')) : mrank, infantry.maxMrank),
    } : {};
    const maxTeamSize = fillMissionSlots
      ? Math.min(MAX_INFANTRY_TEAM_SIZE, mission.playerSlots.teamA, mission.playerSlots.teamB) : 1;
    catalogue.push({
      gameModeId: event.gameModeId, name: event.name, economicName: event.name, locName: event.locName,
      difficulty: 'realistic', displayType: 'regular', chapter: 'special_events',
      requiredClass: 'human', allowedClasses,
      providedInfantry: { ...infantry, ...limits, supportUnitsByCountry: supportByCountry, fillMissionSlots },
      multiSlot: true, maxRespawns: UNLIMITED_RESPAWNS, minCraftsToPlay: 0,
      teamSizeOverride: { min: 1, max: maxTeamSize }, missionRuleKeys: INFANTRY_RULE_KEYS,
      // Infantry maps in the stock infdom/infctr lists do not set isHumansAllowed in their header.
      missions: { categories: [event.missionCategory], requireAllowed: [], include: new RegExp(`^${event.missionName}$`) },
    });
    ids.add(event.gameModeId);
    names.add(event.name);
  }
  return catalogue;
}

function buildSoldierPool(
  units: Readonly<Record<string, readonly string[]>> | undefined,
  allies: string | undefined,
  axis: string | undefined,
  soldiers: ReadonlyMap<string, CatalogueVehicle>,
): BlkBlock | undefined {
  if (!units || !allies || !axis || allies === axis || Object.keys(units).length !== 2) return undefined;
  const pool = emptyBlock('allowedHumans');
  for (const country of [allies, axis]) {
    const roster = units[`country_${country}`];
    if (!Array.isArray(roster) || roster.length === 0 || new Set(roster).size !== roster.length) return undefined;
    for (const name of roster) {
      if (soldiers.get(name)?.country !== `country_${country}`) return undefined;
      const entry = emptyBlock('human');
      setParam(entry, 'name', { type: 'string', value: name });
      setParam(entry, 'country', { type: 'string', value: country });
      setParam(entry, 'weight', { type: 'real', value: 1 });
      pool.blocks.push(entry);
    }
  }
  return pool;
}

function providedInfantry(
  units: Readonly<Record<string, string>>, pool: BlkBlock, allies: string | undefined, axis: string | undefined,
  soldiers: ReadonlyMap<string, CatalogueVehicle>, countries: readonly string[],
): Omit<ProvidedInfantry, 'supportUnitsByCountry' | 'fillMissionSlots'> | undefined {
  if (!allies || !axis || allies === axis || !units || Object.keys(units).length !== 2) return undefined;
  const countryAllies = `country_${allies}`;
  const countryAxis = `country_${axis}`;
  const unitsByCountry = new Map<string, string>();
  for (const [bare, country] of [[allies, countryAllies], [axis, countryAxis]] as const) {
    const unit = units[country];
    if (!unit || !countries.includes(country) || soldiers.get(unit)?.country !== country
      || !pool.blocks.some((entry) =>
        entry.name === 'human' && stringField(entry, 'country') === bare && stringField(entry, 'name') === unit)) {
      return undefined;
    }
    unitsByCountry.set(country, unit);
  }
  // The supplied soldiers and bots span different ranks. Keep the full stock pool in the room.
  const ranks = pool.blocks.flatMap((entry) => {
    const name = stringField(entry, 'name');
    const unit = name === undefined ? undefined : soldiers.get(name);
    return unit ? [unit.economicRankHistorical] : [];
  });
  return { countryAllies, countryAxis, unitsByCountry, allowedHumans: pool,
    minMrank: Math.min(...ranks), maxMrank: Math.max(...ranks) };
}

function validateSupportUnits(
  byCountry: Readonly<Record<string, readonly string[]>> | undefined,
  infantry: Pick<ProvidedInfantry, 'unitsByCountry'>,
  classes: readonly UnitClass[],
  vehicles: ReadonlyMap<string, CatalogueVehicle>,
): ReadonlyMap<string, readonly string[]> | undefined {
  const result = new Map<string, readonly string[]>();
  if (byCountry === undefined) return result;
  if (!byCountry || Object.keys(byCountry).length !== infantry.unitsByCountry.size) return undefined;
  for (const [country, soldier] of infantry.unitsByCountry) {
    const units = byCountry[country];
    if (!Array.isArray(units) || units.length === 0 || units.length >= MAX_BATTLE_CREW_SLOTS
      || new Set(units).size !== units.length || units.includes(soldier)) return undefined;
    const included = new Set<UnitClass>(['human']);
    for (const name of units) {
      const unit = vehicles.get(name);
      const unitClass = unit && unitClassOfExpClass(unit.unitClass);
      if (unit?.country !== country || !unitClass || !classes.includes(unitClass)) return undefined;
      included.add(unitClass);
    }
    if (classes.some((unitClass) => !included.has(unitClass))) return undefined;
    result.set(country, [...units]);
  }
  return result;
}
