/**
 * Dataset: the game's multiplayer missions, as the game lists and describes them.
 *
 * - The list: char.vromfs.bin config/mislist.blk, block "skirmish". One sub-block per
 *   category (e.g. air_ground_Dom, air_dom, air_naval_Dom, pve), holding the category's
 *   flags (isDebug, isForceHidden, …) and its mission names (repeated "m").
 * - Each mission: mis.vromfs.bin gamedata/missions/…/<name lower-cased>.blk. Its
 *   mission_settings block names the map, the kind of game, the two sides' countries, the
 *   vehicle types allowed, per-difficulty overrides, and the players' spawn slots
 *   ("wing" entries of player / player_teamB). Its scalar parameters (and those of each
 *   per-difficulty "mission" sub-block) are also kept as written, with their BLK types, for
 *   the mission settings the local server sends when a battle starts.
 *
 * 2.61.0.37: 1315 missions, each name matching exactly one mission file.
 */
import { findParam, type BlkBlock, type BlkParam } from '@wto/blk';
import type { Dataset, DatasetSource } from './dataset.ts';
import { blockAt, boolFields, numberField, stringField, stringList } from './blk-fields.ts';

const MISSION_LIST = 'config/mislist.blk';
const MULTIPLAYER_SECTION = 'skirmish';
const MISSION_FOLDER = 'gamedata/missions/';
export const AIR_HISTORICAL_MISSION_FOLDER = 'gamedata/missions/cta/planes/historical/';
const INFANTRY_MISSION_FOLDER = 'gamedata/missions/cta/humans/';
const INFANTRY_CATEGORIES = new Set(['infdom', 'infctr']);
const AIRFIELD_LAYOUT = /\/template_airfields_(low|mid|high|top)_ranks\.blk$/;

export interface MissionCategory {
  readonly name: string;
  readonly flags: Readonly<Record<string, boolean>>;
  readonly missions: readonly string[];
}

export interface AirfieldRankLayout {
  readonly tier: string;
  readonly minMRank: number;
  readonly maxMRank: number;
}

interface AirfieldLayoutData {
  /** Ranked airfield imports within the mission's airfields_part.blk, as declared by the game. */
  readonly airfieldLayouts: readonly AirfieldRankLayout[];
  readonly airfieldLayoutProblem?: string;
}

export interface InfantryMissionData {
  readonly allowedHumans?: BlkBlock;
  readonly missingImports: readonly string[];
  readonly respawnTags: Readonly<Record<'A' | 'B', readonly string[]>>;
}

export type GroundBattleMode = 'bttl' | 'conq' | 'dom';

export interface MissionHeader extends AirfieldLayoutData {
  readonly name: string;
  readonly path: string;
  /** Ground mission tactical layout derived from mislist category (or suffix fallback for events). */
  readonly groundMode?: GroundBattleMode;
  readonly level?: string;
  readonly type?: string;
  readonly environment?: string;
  readonly weather?: string;
  readonly locName?: string;
  readonly postfix?: string;
  readonly countryAxis?: string;
  readonly countryAllies?: string;
  readonly timeLimit?: number;
  /** As written in the mission (isAirplanesAllowed, isTanksAllowed, …); empty when the mission does not say. */
  readonly allowedUnitTypes: Readonly<Record<string, boolean>>;
  /** Difficulties the mission has its own settings for. */
  readonly difficultyOverrides: readonly string[];
  /** Spawn slots per side. */
  readonly playerSlots: { readonly teamA: number; readonly teamB: number };
  /** String, int, real and bool parameters of mission_settings.mission, in file order. */
  readonly missionParams: readonly BlkParam[];
  /** The same for each per-difficulty "mission" sub-block, keyed by its `difficulty`. */
  readonly difficultyParams: Readonly<Record<string, readonly BlkParam[]>>;
  readonly infantry?: InfantryMissionData;
}

export interface MultiplayerMissions {
  readonly categories: readonly MissionCategory[];
  readonly missions: Readonly<Record<string, MissionHeader>>;
}

export const multiplayerMissions: Dataset<MultiplayerMissions> = {
  id: 'multiplayer-missions',
  version: 7,
  extract(source: DatasetSource): MultiplayerMissions {
    const section = blockAt(source.readBlk('char.vromfs.bin', MISSION_LIST), MULTIPLAYER_SECTION);
    if (!section) throw new Error(`${MISSION_LIST} has no "${MULTIPLAYER_SECTION}" block`);
    const categories = section.blocks.map((block): MissionCategory => ({
      name: block.name,
      flags: boolFields(block),
      missions: stringList(block, 'm'),
    }));

    const groundModeByMission = indexGroundModes(categories);
    const paths = source.listFiles('mis.vromfs.bin');
    const pathByName = missionPathsByLowerName(paths);
    const knownPaths = new Set(paths);
    const requiredNames = new Set(categories.filter((category) => !INFANTRY_CATEGORIES.has(category.name))
      .flatMap((category) => category.missions));
    const airfieldsByPath = new Map<string, AirfieldLayoutData>();
    const missions: Record<string, MissionHeader> = {};
    for (const name of categories.flatMap((category) => category.missions)) {
      if (name in missions) continue;
      const path = pathByName.get(name.toLowerCase());
      if (!path) {
        if (requiredNames.has(name)) throw new Error(`mission ${name} (${MISSION_LIST}) has no file in mis.vromfs.bin`);
        continue;
      }
      const document = source.readBlk('mis.vromfs.bin', path);
      const airfields = path.startsWith(AIR_HISTORICAL_MISSION_FOLDER)
        ? readAirfieldLayouts(source, document, knownPaths, airfieldsByPath) : { airfieldLayouts: [] };
      const groundMode = groundModeByMission.get(name) ?? groundModeFromName(name);
      const header = readHeader(name, path, document, airfields, groundMode);
      missions[name] = path.startsWith(INFANTRY_MISSION_FOLDER)
        ? { ...header, infantry: readInfantryMission(document, knownPaths) }
        : header;
    }
    return { categories, missions };
  },
};

function readInfantryMission(document: BlkBlock, knownPaths: ReadonlySet<string>): InfantryMissionData {
  const mission = blockAt(blockAt(document, 'mission_settings'), 'mission');
  const bots = blockAt(blockAt(mission, 'customRules'), 'customBots');
  const allowedHumans = blockAt(bots, 'allowedHumans');
  const missingImports = (blockAt(document, 'imports')?.blocks ?? []).flatMap((entry) => {
    const path = stringField(entry, 'file')?.toLowerCase();
    return path && !knownPaths.has(path) ? [path] : [];
  });
  // Preserve types, order and duplicate child names through the JSON dataset cache and launch message.
  return {
    missingImports,
    respawnTags: infantryRespawnTags(document),
    ...(allowedHumans && canSendBlock(allowedHumans) ? { allowedHumans } : {}),
  };
}

function infantryRespawnTags(document: BlkBlock): InfantryMissionData['respawnTags'] {
  const tags = { A: new Set<string>(), B: new Set<string>() };
  const actions = blockAt(document, 'triggers', 'init', 'actions');
  for (const action of actions?.blocks ?? []) {
    if (action.name !== 'missionMarkAsRespawnPoint') continue;
    const team = stringField(action, 'team');
    for (const side of ['A', 'B'] as const) {
      if (team !== side && team !== 'Both') continue;
      for (const [tag, enabled] of Object.entries(boolFields(blockAt(action, 'tags')))) {
        if (enabled) tags[side].add(tag);
      }
    }
  }
  return { A: [...tags.A], B: [...tags.B] };
}

function canSendBlock(block: BlkBlock): boolean {
  return block.params.every((param) => SCALAR_TYPES.has(param.value.type)) && block.blocks.every(canSendBlock);
}

function indexGroundModes(categories: readonly MissionCategory[]): Map<string, GroundBattleMode> {
  const byName = new Map<string, GroundBattleMode>();
  for (const category of categories) {
    const mode: GroundBattleMode | undefined =
      category.name === 'air_ground_Bttl' ? 'bttl'
      : category.name === 'air_ground_Conq' ? 'conq'
      : category.name === 'air_ground_Dom' ? 'dom'
      : undefined;
    if (!mode) continue;
    for (const name of category.missions) if (!byName.has(name)) byName.set(name, mode);
  }
  return byName;
}

function groundModeFromName(name: string): GroundBattleMode | undefined {
  if (/_Bttl\d*$/i.test(name)) return 'bttl';
  if (/_Conq\d*$/i.test(name)) return 'conq';
  if (/_Dom\d*$/i.test(name)) return 'dom';
  return undefined;
}

function missionPathsByLowerName(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, string>();
  const repeated = new Set<string>();
  for (const path of paths) {
    if (!path.startsWith(MISSION_FOLDER) || !path.endsWith('.blk')) continue;
    const name = path.slice(path.lastIndexOf('/') + 1, -'.blk'.length);
    if (byName.has(name)) repeated.add(name);
    byName.set(name, path);
  }
  for (const name of repeated) byName.delete(name);
  return byName;
}

function readHeader(
  name: string, path: string, document: BlkBlock, airfields: AirfieldLayoutData, groundMode?: GroundBattleMode,
): MissionHeader {
  const settings = blockAt(document, 'mission_settings');
  const mission = blockAt(settings, 'mission');
  const optional = {
    groundMode,
    level: stringField(mission, 'level'),
    type: stringField(mission, 'type'),
    environment: stringField(mission, 'environment'),
    weather: stringField(mission, 'weather'),
    locName: stringField(mission, 'locName'),
    postfix: stringField(mission, 'postfix'),
    countryAxis: stringField(mission, 'country_axis'),
    countryAllies: stringField(mission, 'country_allies'),
    timeLimit: numberField(mission, 'timeLimit'),
  };
  return {
    name,
    path,
    ...airfields,
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
    allowedUnitTypes: boolFields(blockAt(mission, 'allowedUnitTypes')),
    difficultyOverrides: (mission?.blocks ?? [])
      .filter((block) => block.name === 'mission')
      .flatMap((block) => stringField(block, 'difficulty') ?? []),
    playerSlots: {
      teamA: stringList(blockAt(settings, 'player'), 'wing').length,
      teamB: stringList(blockAt(settings, 'player_teamB'), 'wing').length,
    },
    missionParams: scalarParams(mission),
    difficultyParams: Object.fromEntries((mission?.blocks ?? [])
      .filter((block) => block.name === 'mission')
      .flatMap((block) => {
        const difficulty = stringField(block, 'difficulty');
        return difficulty ? [[difficulty, scalarParams(block)]] : [];
      })),
  };
}

function readAirfieldLayouts(
  source: DatasetSource, mission: BlkBlock, knownPaths: ReadonlySet<string>, cache: Map<string, AirfieldLayoutData>,
): AirfieldLayoutData {
  const airfieldLayouts: AirfieldRankLayout[] = [];
  for (const entry of blockAt(mission, 'imports')?.blocks ?? []) {
    const path = stringField(entry, 'file')?.toLowerCase();
    if (!path?.endsWith('/airfields_part.blk')) continue;
    const part = cache.get(path) ?? readAirfieldPart(source, path, knownPaths);
    cache.set(path, part);
    if (part.airfieldLayoutProblem) return part;
    airfieldLayouts.push(...part.airfieldLayouts);
  }
  return { airfieldLayouts };
}

function readAirfieldPart(source: DatasetSource, path: string, knownPaths: ReadonlySet<string>): AirfieldLayoutData {
  if (!knownPaths.has(path)) return { airfieldLayouts: [], airfieldLayoutProblem: `missing ${path}` };
  const part = source.readBlk('mis.vromfs.bin', path);
  const airfieldLayouts: AirfieldRankLayout[] = [];
  for (const layout of blockAt(part, 'imports')?.blocks ?? []) {
    const file = stringField(layout, 'file')?.toLowerCase();
    if (!file) continue;
    const tier = AIRFIELD_LAYOUT.exec(file)?.[1];
    if (!tier) continue;
    if (!knownPaths.has(file)) return { airfieldLayouts: [], airfieldLayoutProblem: `missing ${file}` };
    const range = findParam(layout, 'rankRange')?.value;
    if (range?.type !== 'ipoint2' || range.value[0] < 0 || range.value[1] < range.value[0]) {
      return { airfieldLayouts: [], airfieldLayoutProblem: `invalid rankRange for ${file} in ${path}` };
    }
    airfieldLayouts.push({ tier, minMRank: range.value[0], maxMRank: range.value[1] });
  }
  return { airfieldLayouts };
}

const SCALAR_TYPES = new Set(['string', 'int', 'real', 'bool']);

/** The parameters whose values survive the dataset cache's JSON unchanged. */
function scalarParams(block: BlkBlock | undefined): BlkParam[] {
  return (block?.params ?? []).filter((param) => SCALAR_TYPES.has(param.value.type));
}
