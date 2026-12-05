/**
 * Dataset: every vehicle's research and purchase facts.
 *
 * The client takes a vehicle's economy from char.vromfs.bin config/wpcost.blk (gui.vromfs.bin
 * scripts/unit/unit.nut initOnce; the native status function reads the same file): one block per vehicle with
 *   country:t       the country whose tech tree and ranks it belongs to
 *   unitClass:t     exp_fighter, exp_tank, ... (the vehicle type)
 *   rank:i
 *   reqAir:t        the vehicle that has to be researched before it
 *   reqExp:i        research points needed
 *   value:i         price in silver lions
 *   costGold:i      price in golden eagles
 *   premPackAir:b, gift:t, event:t, researchType:t   premium, gift, event and squadron vehicles
 * config/shop.blk places vehicles in the tech tree (country -> branch -> column -> vehicle,
 * grouped vehicles one level deeper) and adds per-vehicle entries that matter here:
 *   reqUnlock:t     an unlock from config/unlocks.blk the player must have earned first
 *   slaveUnit:t     the separate part of a split vehicle (a launcher), which comes with it
 *   showOnlyWhenBought:b   the stock UI only shows it to players who own it (kept by the build,
 *                   packages/patcher reveal-hidden-vehicles.ts)
 *
 * Only what the files say is recorded; what it means for research is the rules layer's
 * (research/tech-tree.ts).
 */
import type { BlkBlock } from '@wto/blk';
import { boolField, numberField, stringField } from './blk-fields.ts';
import type { Dataset } from './dataset.ts';
import { shopEntriesByName } from './shop-tree.ts';

const VEHICLE_ECONOMY = 'config/wpcost.blk';
const UNIT_TAGS = 'config/unittags.blk';

export interface CatalogueVehicle {
  readonly name: string;
  readonly country: string;
  readonly unitClass: string;
  /** True when config/unittags.blk tags the vehicle with type_light_tank. */
  readonly isLightTank?: boolean;
  readonly rank: number;
  /** wpcost.blk reqAir; absent when empty or missing. */
  readonly requires?: string;
  /** wpcost.blk reqExp; 0 when missing. */
  readonly researchPoints: number;
  readonly silverLions: number;
  readonly goldenEagles: number;
  readonly premiumPack: boolean;
  readonly gift: boolean;
  readonly event: boolean;
  readonly researchType?: string;
  /** Listed in config/shop.blk. */
  readonly inTechTree: boolean;
  /** Position in config/shop.blk (countries, branches, columns top to bottom, in file order); -1 when not listed. */
  readonly treeOrder: number;
  /** shop.blk reqUnlock. */
  readonly requiredUnlock?: string;
  /** shop.blk slaveUnit, repeated. */
  readonly parts: readonly string[];
  /** shop.blk showOnlyWhenBought. */
  readonly onlyShownWhenOwned: boolean;
  /** shop.blk marketplaceItemdefId (vehicles traded as coupons on the market). */
  readonly marketplaceItemdefId?: number;
  /** wpcost.blk openCostGold (early GE buyout price for squadron vehicles). */
  readonly openCostGold: number;
  /** wpcost.blk minOpenCostGold (minimum GE buyout floor for squadron vehicles). */
  readonly minOpenCostGold: number;
  /** wpcost.blk economicRank and per-difficulty matchmaking ranks. */
  readonly economicRank: number;
  readonly economicRankArcade: number;
  readonly economicRankHistorical: number;
  readonly economicRankSimulation: number;
  readonly economicRankTankHistorical?: number;
  readonly economicRankTankSimulation?: number;
}

export const vehicleCatalogue: Dataset<readonly CatalogueVehicle[]> = {
  id: 'vehicle-catalogue',
  version: 7,
  extract: (source) => {
    const shopEntries = shopEntriesByName(source);
    const treeOrder = new Map([...shopEntries.keys()].map((name, index) => [name, index]));
    const lightTanks = lightTankNames(source.readBlk('char.vromfs.bin', UNIT_TAGS));
    return source.readBlk('char.vromfs.bin', VEHICLE_ECONOMY).blocks.map((vehicle) =>
      catalogueVehicle(vehicle, shopEntries.get(vehicle.name), treeOrder.get(vehicle.name) ?? -1, lightTanks.has(vehicle.name)),
    );
  },
};

function lightTankNames(unitTagsRoot: BlkBlock): ReadonlySet<string> {
  const names = new Set<string>();
  for (const unit of unitTagsRoot.blocks) {
    const tags = unit.blocks.find((block) => block.name === 'tags');
    if (tags && boolField(tags, 'type_light_tank') === true) names.add(unit.name);
  }
  return names;
}

function catalogueVehicle(vehicle: BlkBlock, shopEntry: BlkBlock | undefined, treeOrder: number, isLightTank: boolean): CatalogueVehicle {
  const requires = stringField(vehicle, 'reqAir');
  const researchType = stringField(vehicle, 'researchType');
  const requiredUnlock = stringField(shopEntry, 'reqUnlock');
  const marketplaceItemdefId = numberField(shopEntry, 'marketplaceItemdefId') ?? numberField(vehicle, 'marketplaceItemdefId');
  const economicRank = numberField(vehicle, 'economicRank') ?? 0;
  const economicRankTankHistorical = numberField(vehicle, 'economicRankTankHistorical');
  const economicRankTankSimulation = numberField(vehicle, 'economicRankTankSimulation');
  return {
    name: vehicle.name,
    country: stringField(vehicle, 'country') ?? '',
    unitClass: stringField(vehicle, 'unitClass') ?? '',
    ...(isLightTank ? { isLightTank: true } : {}),
    rank: numberField(vehicle, 'rank') ?? 0,
    ...(requires ? { requires } : {}),
    researchPoints: numberField(vehicle, 'reqExp') ?? 0,
    silverLions: numberField(vehicle, 'value') ?? 0,
    goldenEagles: numberField(vehicle, 'costGold') ?? 0,
    premiumPack: boolField(vehicle, 'premPackAir') ?? false,
    gift: stringField(vehicle, 'gift') !== undefined,
    event: stringField(vehicle, 'event') !== undefined,
    ...(researchType ? { researchType } : {}),
    inTechTree: shopEntry !== undefined,
    treeOrder,
    ...(requiredUnlock ? { requiredUnlock } : {}),
    parts: shopEntry ? shopEntry.params.flatMap((param) => (param.name === 'slaveUnit' && param.value.type === 'string' && param.value.value ? [param.value.value] : [])) : [],
    onlyShownWhenOwned: boolField(shopEntry, 'showOnlyWhenBought') ?? false,
    ...(marketplaceItemdefId !== undefined ? { marketplaceItemdefId } : {}),
    openCostGold: numberField(vehicle, 'openCostGold') ?? 0,
    minOpenCostGold: numberField(vehicle, 'minOpenCostGold') ?? 0,
    economicRank,
    economicRankArcade: numberField(vehicle, 'economicRankArcade') ?? economicRank,
    economicRankHistorical: numberField(vehicle, 'economicRankHistorical') ?? economicRank,
    economicRankSimulation: numberField(vehicle, 'economicRankSimulation') ?? economicRank,
    ...(economicRankTankHistorical !== undefined ? { economicRankTankHistorical } : {}),
    ...(economicRankTankSimulation !== undefined ? { economicRankTankSimulation } : {}),
  };
}
