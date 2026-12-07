/** Compose opt-in research links after the normal BLK overlays have supplied the vehicles. */
import { emptyBlock, findParam, setParam, type BlkBlock } from '@wto/blk';
import type { ModTechTreeInsertion } from '@wto/mods';

export const VEHICLE_ECONOMY_PATH = 'config/wpcost.blk';

export interface RequestedTechTreeInsertion extends ModTechTreeInsertion {
  readonly modId: string;
}

interface ShopPosition {
  readonly entry: BlkBlock;
  readonly page: BlkBlock;
  readonly country: string;
  readonly column: BlkBlock;
  readonly group?: BlkBlock;
}

interface InsertionPlan {
  readonly destination: BlkBlock;
  readonly anchor: BlkBlock;
  readonly successor: ShopPosition;
  readonly updateGroupLink: boolean;
  readonly entries: readonly { entry: BlkBlock; from: ShopPosition | undefined; rank: number; previous: string }[];
  readonly lastVehicle: string;
}

export function composeTechTreeInsertions(
  shop: BlkBlock,
  economy: BlkBlock,
  requests: readonly RequestedTechTreeInsertion[],
): void {
  const catalog = indexByName(economy.blocks);
  const positions = indexShop(shop);
  const owners = new Map<string, string>();
  const bySuccessor = new Map<string, RequestedTechTreeInsertion[]>();
  for (const request of requests) {
    const owner = owners.get(request.vehicle);
    if (owner !== undefined) throw invalid(request, `"${request.vehicle}" is already inserted by mod "${owner}"`);
    owners.set(request.vehicle, request.modId);
    addToIndex(bySuccessor, request.before, request);
  }

  const links = new Map<string, { previous: string; request: RequestedTechTreeInsertion }>();
  const plans: InsertionPlan[] = [];
  for (const group of bySuccessor.values()) {
    const first = group[0]!;
    for (const request of group) {
      if (owners.has(request.after) || owners.has(request.before)) {
        throw invalid(request, 'insertion anchors must belong to the existing line');
      }
      if (request.after !== first.after) throw invalid(request, `mod "${first.modId}" names a different predecessor of "${request.before}"`);
    }
    const plan = planInsertion(catalog, positions, group);
    for (const [index, entry] of plan.entries.entries()) {
      links.set(entry.entry.name, { previous: entry.previous, request: group[index]! });
    }
    links.set(first.before, { previous: plan.lastVehicle, request: first });
    plans.push(plan);
  }
  validateAcyclicLinks(catalog, links);

  for (const [name, { previous, request }] of links) {
    setParam(requireOne(catalog, name, VEHICLE_ECONOMY_PATH, request), 'reqAir', { type: 'string', value: previous });
  }
  for (const plan of plans) applyPlacement(plan);
}

function planInsertion(
  catalog: ReadonlyMap<string, BlkBlock[]>,
  positions: ReadonlyMap<string, ShopPosition[]>,
  requests: readonly RequestedTechTreeInsertion[],
): InsertionPlan {
  const first = requests[0]!;
  const predecessor = requireOne(positions, first.after, 'config/shop.blk', first);
  const successor = requireOne(positions, first.before, 'config/shop.blk', first);
  if (predecessor.page !== successor.page) throw invalid(first, 'the two anchors must belong to the same country and branch');
  const after = requireOne(catalog, first.after, VEHICLE_ECONOMY_PATH, first);
  const before = requireOne(catalog, first.before, VEHICLE_ECONOMY_PATH, first);
  const declaredPredecessor = textParam(before, 'reqAir');
  if (declaredPredecessor !== first.after) {
    throw invalid(first, `"${first.before}" requires ${declaredPredecessor ? `"${declaredPredecessor}"` : 'no vehicle'} in ${VEHICLE_ECONOMY_PATH}`);
  }
  const withinGroup = successor.group !== undefined && predecessor.group === successor.group;
  const anchor = withinGroup ? successor.entry : successor.group ?? successor.entry;
  if (successor.group && !withinGroup && successor.group.blocks[0] !== successor.entry) {
    throw invalid(first, 'the link enters a non-leading variant of another folder');
  }
  validateShopPredecessor(anchor, first);
  const maxRank = researchRank(before, successor, successor.country, first);
  let lastRank = researchRank(after, predecessor, successor.country, first);
  let lastVehicle = first.after;

  const entries = requests.map((request) => {
    const source = requireOne(catalog, request.vehicle, VEHICLE_ECONOMY_PATH, request);
    const from = optionalOne(positions, request.vehicle, 'config/shop.blk', request);
    if (from && from.page !== successor.page) throw invalid(request, `"${request.vehicle}" is placed in a different country or branch`);
    if (from?.group && (!withinGroup || from.group !== successor.group)) {
      throw invalid(request, `"${request.vehicle}" is already inside a different folder`);
    }
    const rank = researchRank(source, from, successor.country, request);
    if (rank < lastRank || rank > maxRank) {
      throw invalid(request, `rank ${rank} must be between ${lastRank} and ${maxRank} in mod load order`);
    }
    const entry = { entry: from?.entry ?? emptyBlock(request.vehicle), from, rank, previous: lastVehicle };
    lastRank = rank;
    lastVehicle = request.vehicle;
    return entry;
  });
  return { destination: withinGroup ? successor.group! : successor.column, anchor, successor, updateGroupLink: anchor !== successor.entry, entries, lastVehicle };
}

function validateShopPredecessor(anchor: BlkBlock, request: RequestedTechTreeInsertion): void {
  for (const key of ['reqAir', 'futureReqAir']) {
    const value = findParam(anchor, key)?.value;
    if (value !== undefined && (value.type !== 'string' || value.value !== request.after)) {
      throw invalid(request, `"${anchor.name}" has a different ${key} in config/shop.blk`);
    }
  }
}

function applyPlacement(plan: InsertionPlan): void {
  for (const item of plan.entries) {
    if (item.from) {
      const parent = item.from.group ?? item.from.column;
      parent.blocks.splice(parent.blocks.indexOf(item.entry), 1);
    }
    setParam(item.entry, 'rank', { type: 'int', value: item.rank });
    setPrerequisite(item.entry, item.previous);
  }
  plan.destination.blocks.splice(plan.destination.blocks.indexOf(plan.anchor), 0, ...plan.entries.map(({ entry }) => entry));
  setPrerequisite(plan.successor.entry, plan.lastVehicle);
  if (plan.updateGroupLink) setPrerequisite(plan.anchor, plan.lastVehicle);
}

function setPrerequisite(block: BlkBlock, previous: string): void {
  setParam(block, 'reqAir', { type: 'string', value: previous });
  if (findParam(block, 'futureReqAir')) setParam(block, 'futureReqAir', { type: 'string', value: previous });
}

function researchRank(entry: BlkBlock, position: ShopPosition | undefined, country: string, request: RequestedTechTreeInsertion): number {
  const rank = findParam(entry, 'rank')?.value;
  const gold = findParam(entry, 'costGold')?.value;
  if (textParam(entry, 'country') !== country || rank?.type !== 'int' || rank.value < 1) {
    throw invalid(request, `"${entry.name}" must have a valid rank in ${country} in ${VEHICLE_ECONOMY_PATH}`);
  }
  if (textParam(entry, 'gift') !== undefined || textParam(entry, 'event') !== undefined || textParam(entry, 'researchType') === 'clanVehicle'
    || findParam(entry, 'premPackAir')?.value.value === true || (gold?.type === 'int' && gold.value > 0)
    || (position && findParam(position.entry, 'showOnlyWhenBought')?.value.value === true)) {
    throw invalid(request, `"${entry.name}" must be a regular vehicle in the research line`);
  }
  return rank.value;
}

function validateAcyclicLinks(
  catalog: ReadonlyMap<string, BlkBlock[]>,
  links: ReadonlyMap<string, { previous: string; request: RequestedTechTreeInsertion }>,
): void {
  const checked = new Set<string>();
  for (const [vehicle, { request }] of links) {
    const path = new Set<string>();
    let name: string | undefined = vehicle;
    while (name !== undefined && !checked.has(name)) {
      if (path.has(name)) throw invalid(request, `research prerequisites form a cycle at "${name}"`);
      path.add(name);
      const existing: BlkBlock | undefined = catalog.get(name)?.[0];
      name = links.get(name)?.previous ?? (existing ? textParam(existing, 'reqAir') : undefined);
    }
    for (const visited of path) checked.add(visited);
  }
}

function indexShop(shop: BlkBlock): Map<string, ShopPosition[]> {
  const positions = new Map<string, ShopPosition[]>();
  for (const country of shop.blocks) {
    for (const page of country.blocks) {
      for (const column of page.blocks) {
        for (const entry of column.blocks) {
          addToIndex(positions, entry.name, { entry, page, country: country.name, column });
          for (const variant of entry.blocks) {
            addToIndex(positions, variant.name, { entry: variant, page, country: country.name, column, group: entry });
          }
        }
      }
    }
  }
  return positions;
}

function indexByName(blocks: readonly BlkBlock[]): Map<string, BlkBlock[]> {
  const entries = new Map<string, BlkBlock[]>();
  for (const block of blocks) addToIndex(entries, block.name, block);
  return entries;
}

function addToIndex<T>(index: Map<string, T[]>, key: string, entry: T): void {
  const list = index.get(key);
  if (list) list.push(entry);
  else index.set(key, [entry]);
}

function requireOne<T>(index: ReadonlyMap<string, T[]>, name: string, where: string, request: RequestedTechTreeInsertion): T {
  const entry = optionalOne(index, name, where, request);
  if (entry === undefined) throw invalid(request, `"${name}" is missing from ${where}`);
  return entry;
}

function optionalOne<T>(index: ReadonlyMap<string, T[]>, name: string, where: string, request: RequestedTechTreeInsertion): T | undefined {
  const entries = index.get(name);
  if (entries && entries.length > 1) throw invalid(request, `"${name}" is ambiguous in ${where}`);
  return entries?.[0];
}

function textParam(block: BlkBlock, name: string): string | undefined {
  const value = findParam(block, name)?.value;
  return value?.type === 'string' ? value.value : undefined;
}

function invalid(request: RequestedTechTreeInsertion, reason: string): Error {
  return new Error(`mod "${request.modId}" tech_tree_insertions (${request.after} -> ${request.vehicle} -> ${request.before}): ${reason}`);
}
