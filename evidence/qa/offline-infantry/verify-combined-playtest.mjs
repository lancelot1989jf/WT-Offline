// Run from the repository root as `node --input-type=module - <copy> <scratch> < verify-combined-playtest.mjs`.
import assert from 'node:assert/strict';
import { emptyBlock, encodeBlk, findBlock, findParam } from '@wto/blk';
import { discoverMods } from '@wto/mods';
import { BattleMatchmaker } from './apps/server/src/battle/battle-matchmaker.ts';
import { unitClassOfExpClass } from './apps/server/src/battle/battle-ranks.ts';
import { BattleSessionStore } from './apps/server/src/battle/battle-session-store.ts';
import { battleSpawnRules } from './apps/server/src/game-data/datasets/battle-spawn-rules.ts';
import { DatasetCache } from './apps/server/src/game-data/datasets/dataset-cache.ts';
import { multiplayerMissions } from './apps/server/src/game-data/datasets/multiplayer-missions.ts';
import { shopCountries } from './apps/server/src/game-data/datasets/shop-countries.ts';
import { vehicleCatalogue } from './apps/server/src/game-data/datasets/vehicle-catalogue.ts';
import { vehicleEquipment } from './apps/server/src/game-data/datasets/vehicle-equipment.ts';
import { GameFiles } from './apps/server/src/game-data/game-files.ts';
import { GameModes } from './apps/server/src/game-modes/game-modes.ts';
import { catalogueWithInfantryEvents } from './apps/server/src/game-modes/infantry-events.ts';
import { battleLaunchNotify } from './apps/server/src/matching/battle-launch-notify.ts';
import { EquipmentCatalogue } from './apps/server/src/modifications/equipment-catalogue.ts';
import { ProfileEquipmentIndex } from './apps/server/src/modifications/profile-equipment-index.ts';
import { ServerModRuntime } from './apps/server/src/mods/server-mod-runtime.ts';
import { infantryTestInventory } from './apps/server/src/profile/infantry-test-inventory.ts';
import { recordEntitlementPurchase } from './apps/server/src/profile/profile-entitlements.ts';
import { ownedVehicles } from './apps/server/src/profile/profile-hangar.ts';
import { TechTree } from './apps/server/src/research/tech-tree.ts';
import { loadTuning } from './apps/server/src/tuning/tuning.ts';

const [gameFolder, dataFolder] = process.argv.slice(2);
const files = new GameFiles(gameFolder);
const report = (line) => process.stderr.write(`${line}\n`);
const datasets = new DatasetCache(dataFolder, files, report);
const missions = datasets.load(multiplayerMissions);
const vehicles = datasets.load(vehicleCatalogue);
const countries = datasets.load(shopCountries);
const mod = discoverMods('mods').mods.find(({ manifest }) => manifest.id === 'wtoffline.offline-infantry');
assert.ok(mod);
const runtime = await ServerModRuntime.load({ mods: [mod], gameFolder, dataFolder, port: 27419, report });
const supported = (path) => files.hasNonEmptyFile(path);
const catalogue = catalogueWithInfantryEvents(runtime.infantryEvents, missions, vehicles, countries, supported, report);
const modes = new GameModes(missions, countries, report, 17, catalogue);
const small = modes.byId(80001);
const combined = modes.byId(80002);
assert.ok(small && combined);
const mission = combined.missions[0];
assert.deepEqual(mission.playerSlots, { teamA: 64, teamB: 64 });
for (const side of ['A', 'B']) {
  for (const tag of ['human', 'tank', 'helicopter', 'air', 'ship', 'boat', 'type_battleship']) {
    assert.ok(mission.infantry.respawnTags[side].includes(tag));
  }
}
const cloned = structuredClone(missions);
cloned.missions[mission.name].infantry.respawnTags.B = ['human', 'tank', 'helicopter', 'air'];
const rejected = catalogueWithInfantryEvents(runtime.infantryEvents, cloned, vehicles, countries, supported, report);
assert.ok(rejected.some(({ gameModeId }) => gameModeId === 80001));
assert.ok(!rejected.some(({ gameModeId }) => gameModeId === 80002));

const tuning = loadTuning(dataFolder, report);
const sessions = new BattleSessionStore(8);
const matchmaker = new BattleMatchmaker(modes, vehicles, sessions, tuning.battle, datasets.load(battleSpawnRules), new Map(), undefined);
const byName = new Map(vehicles.map((unit) => [unit.name, unit]));
const sides = [];
for (const [country, team, additional] of [['country_ussr', 1, 'ussr_pt_76b'], ['country_usa', 2, 'us_m2a4']]) {
  const enqueue = (mode) => matchmaker.enqueue({ userId: '1', mode, country,
    slotVehicles: [additional, 'germ_pzkpfw_vi_ausf_h1_tiger', additional], mrankDeltas: new Map(),
    bannedMissions: new Set(), dislikedMissions: new Set() });
  const compact = enqueue(small);
  assert.equal(compact.launch.maxPlayers, 2);
  assert.equal(compact.launch.maxBots, 1);
  assert.equal(compact.launch.extraBattleSlots.length, 1);
  assert.equal(compact.launch.infantryBots, undefined);
  const result = enqueue(combined);
  assert.ok(result.ok);
  const { launch } = result;
  assert.equal(launch.playerTeam, team);
  assert.equal(launch.useTankBots, true);
  assert.equal(launch.useShipBots, true);
  const slots = launch.extraBattleSlots.map(({ unitName }) => unitName);
  assert.equal(slots.length, 15);
  assert.equal(new Set(slots).size, slots.length);
  assert.ok(slots.every((unit) => byName.get(unit)?.country === country));
  assert.deepEqual(new Set(slots.map((unit) => unitClassOfExpClass(byName.get(unit).unitClass))),
    new Set(['human', 'tank', 'ship', 'aircraft', 'helicopter']));
  assert.ok(slots.includes(additional));
  assert.ok(launch.extraBattleSlots.every(({ useProfileLoadout }) => useProfileLoadout));
  assert.deepEqual(sessions.findForUser(launch.sessionId, '1').practiceUnits, new Set(slots));
  const wire = battleLaunchNotify(launch, {}, {}).mission;
  assert.deepEqual(wire.p.find(([key]) => key === 'maxPlayers'), ['maxPlayers', 'i', 128]);
  assert.deepEqual(wire.p.find(([key]) => key === 'maxBots'), ['maxBots', 'i', 127]);
  const allowed = wire.b.find(([key]) => key === 'allowedUnitTypes')[1].p;
  assert.equal(allowed.filter(([, , enabled]) => enabled).length, 5);
  const wireBots = wire.b.find(([key]) => key === 'customRules')[1].b
    .find(([key]) => key === 'customBots')[1];
  const stockHumans = wireBots.b.find(([key]) => key === 'allowedHumans')[1].b;
  const numHumanCandidates = stockHumans.length;
  assert.equal(numHumanCandidates, 6);
  const ai = {};
  for (const [side, army, nation] of [['A', 1, 'country_ussr'], ['B', 2, 'country_usa']]) {
    const roster = launch.infantryBots[side === 'A' ? 'teamA' : 'teamB'];
    const stockNames = new Set(stockHumans.map(([, fields]) => fields.p.find(([key]) => key === 'name')[2]));
    assert.equal(roster.length, 64 - Number(team === army));
    assert.ok(roster.every((name) => byName.get(name)?.country === nation));
    assert.deepEqual(wireBots.p.find(([key]) => key === `wtoKivuBotUnits${side}`),
      [`wtoKivuBotUnits${side}`, 't', roster.join(';')]);
    const counts = {};
    for (const name of roster) {
      const unitClass = unitClassOfExpClass(byName.get(name).unitClass);
      if (unitClass === 'human') assert.ok(stockNames.has(name));
      counts[unitClass] = (counts[unitClass] ?? 0) + 1;
    }
    assert.deepEqual(counts, { tank: 2, helicopter: 1, aircraft: 1, ship: 2, human: roster.length - 6 });
    ai[side] = counts;
  }
  sides.push({ country, team, slots: slots.length, playersRequested: 128, botsRequested: 127, ai });
}

const alternateMaps = [];
for (const [modeId, missionName, level, soldiers, supportCount] of [
  [80003, 'wto_almassa_infdom', 'levels/hvg_al_massa.bin', ['ak_12', 'm4a1'], 4],
  [80004, 'wto_granitograd_infdom', 'levels/hvg_granitograd.bin', ['ussr_svt_40', 'us_m1_garand'], 2],
]) {
  const mode = modes.byId(modeId);
  if (!supported(level)) {
    assert.equal(mode, undefined);
    continue;
  }
  assert.equal(mode.missions[0].name, missionName);
  assert.equal(mode.missions[0].level, level);
  for (const [index, country] of ['country_ussr', 'country_usa'].entries()) {
    const result = matchmaker.enqueue({ userId: '1', mode, country, slotVehicles: [], mrankDeltas: new Map(),
      bannedMissions: new Set(), dislikedMissions: new Set() });
    assert.ok(result.ok, result.error);
    const { launch } = result;
    assert.equal(launch.providedUnit, soldiers[index]);
    assert.equal(launch.maxPlayers, 128);
    assert.equal(launch.maxBots, 127);
    assert.equal(launch.useShipBots, false);
    assert.equal(launch.allowedHumans.blocks.length, 6);
    for (const [side, roster] of Object.values(launch.infantryBots).entries()) {
      assert.equal(roster.length, 64 - Number(side === index));
      assert.equal(roster.filter((name) => byName.get(name)?.unitClass !== 'exp_human').length, supportCount);
      assert.ok(roster.every((name) => byName.get(name)?.country === ['country_ussr', 'country_usa'][side]));
    }
  }
  alternateMaps.push(missionName);
}

const entitlement = 'synthetic_component_access';
const prepare = infantryTestInventory(catalogue, [entitlement]);
const tree = new TechTree(vehicles);
const equipment = new EquipmentCatalogue(datasets.load(vehicleEquipment));
const unentitled = emptyBlock();
prepare(unentitled, tree, equipment);
assert.deepEqual(unentitled, emptyBlock());
const testProfile = emptyBlock();
recordEntitlementPurchase(testProfile, entitlement);
prepare(testProfile, tree, equipment);
assert.ok(ownedVehicles(testProfile).has('us_m2a4'));
assert.ok(ownedVehicles(testProfile).has('ussr_pt_76b'));
assert.ok(!ownedVehicles(testProfile).has('germ_pzkpfw_vi_ausf_h1_tiger'));
const index = new ProfileEquipmentIndex(testProfile);
assert.ok(index.ownsModification('ak_12', 'scope_1p87'));
assert.ok(index.ownsModification('ak_12', 'muzzle_hexagon_suppressor'));
assert.ok(index.weaponRecord('ak_12', 'ak_12_preset_2')?.count > 0);
assert.ok(index.weaponRecord('ak_12', 'rpg_7')?.count > 0);
assert.equal(findParam(findBlock(findBlock(testProfile, 'entitlementsInfo'), entitlement), 'count').value.value, 1);
const before = encodeBlk(testProfile);
prepare(testProfile, tree, equipment);
assert.equal(Buffer.compare(encodeBlk(testProfile), before), 0, 'refresh must leave the equipped test profile unchanged');
console.log(JSON.stringify({ sides, alternateMaps, missingSpawnRejected: true, unentitledInventoryEmpty: true,
  eligibleInventoryCount: ownedVehicles(testProfile).size, idempotent: true }));
