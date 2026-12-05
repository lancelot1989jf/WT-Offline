/** Typed content of tuning/store.jsonc. */
import type { LocalizedText } from '../game-data/datasets/unit-names.ts';
import { TuningError, type TuningReader } from '../tuning/tuning-reader.ts';

export interface GoldenEaglePack {
  readonly id: string;
  readonly goldenEagles: number;
  readonly gjnCents: number;
}

export interface SilverLionPack {
  readonly id: string;
  readonly silverLions: number;
  readonly goldenEagles: number;
}

export interface PremiumTier {
  readonly id: string;
  readonly days: number;
  /** Price: golden eagles for premiumForGoldenEagles, GJN hundredths for premiumForGjn. */
  readonly price: number;
}

export interface VehiclePackContent {
  readonly gjnCents: number;
  readonly goldenEagles: number;
  readonly premiumDays: number;
  readonly silverLions?: number;
}

export type MultiPackNaming =
  | { readonly kind: 'group'; readonly groupKey: string }
  | { readonly kind: 'starter' }
  | { readonly kind: 'custom'; readonly title: LocalizedText };

export interface MultiVehiclePack extends VehiclePackContent {
  readonly id: string;
  readonly naming: MultiPackNaming;
  readonly vehicles: readonly string[];
}

export const DEFAULT_FREE_PAYMENT_LABEL: LocalizedText = {
  zh: '直接获取',
  en: 'Direct Claim',
};

const MAX_FREE_PAYMENT_LABEL_LENGTH = 64;
const freePaymentLabelsByStore = new WeakMap<object, LocalizedText>();

/** Associate a configured free payment label with a StoreCatalogue instance. */
export function bindStoreFreePaymentLabel(store: object, label: LocalizedText): void {
  freePaymentLabelsByStore.set(store, label);
}

/** Return the configured free payment label for a StoreCatalogue instance, falling back to the default. */
export function freePaymentLabelForStore(store: object): LocalizedText {
  return freePaymentLabelsByStore.get(store) ?? DEFAULT_FREE_PAYMENT_LABEL;
}

export interface StoreTuning {
  /** Localized label for the no-GJN offline payment button in the game dialog, local store, and marketplace. */
  readonly freePaymentLabel: LocalizedText;
  readonly goldenEaglePacks: readonly GoldenEaglePack[];
  readonly silverLionPacks: readonly SilverLionPack[];
  readonly premiumForGoldenEagles: readonly PremiumTier[];
  readonly premiumForGjn: readonly PremiumTier[];
  /** Multi-vehicle bundles and starter packs sold as a single pack. */
  readonly multiVehiclePacks: readonly MultiVehiclePack[];
  /** Sorted by upToRank. */
  readonly vehiclePacksByRank: readonly (VehiclePackContent & { readonly upToRank: number })[];
  /** Per-vehicle content; a field left out comes from the vehicle's rank tier. */
  readonly vehiclePacksByVehicle: ReadonlyMap<string, Partial<VehiclePackContent>>;
}

export function readStoreTuning(file: TuningReader): StoreTuning {
  const freePaymentLabel = readFreePaymentLabel(file);
  const packs = file.object('vehiclePacks');
  const byRank = packs.list('byRank', (entry) => ({ upToRank: entry.int('upToRank', { min: 1 }), ...packContent(entry) }))
    .sort((a, b) => a.upToRank - b.upToRank);
  if (byRank.length === 0) throw new TuningError('tuning file store.jsonc: vehiclePacks.byRank must have at least one tier');
  const goldenEaglePacks = file.list('goldenEaglePacks', (entry) => ({ id: entry.string('id'), goldenEagles: entry.int('goldenEagles', { min: 1 }), gjnCents: entry.money('gjn', { min: 0.01 }) }));
  const silverLionPacks = file.list('silverLionPacks', (entry) => ({ id: entry.string('id'), silverLions: entry.int('silverLions', { min: 1 }), goldenEagles: entry.int('goldenEagles', { min: 1 }) }));
  const premiumForGoldenEagles = file.list('premiumForGoldenEagles', (entry) => premiumTier(entry, 'goldenEagles'));
  const premiumForGjn = file.list('premiumForGjn', (entry) => premiumTier(entry, 'gjn'));
  const multiVehiclePacks = packs.list('multiVehiclePacks', readMultiVehiclePack);
  const vehiclePacksByVehicle = packs.table('byVehicle', partialPackContent);

  validateStoreUniqueness(goldenEaglePacks, silverLionPacks, premiumForGoldenEagles, premiumForGjn, multiVehiclePacks);
  return {
    freePaymentLabel,
    goldenEaglePacks,
    silverLionPacks,
    premiumForGoldenEagles,
    premiumForGjn,
    multiVehiclePacks,
    vehiclePacksByRank: byRank,
    vehiclePacksByVehicle,
  };
}

function readFreePaymentLabel(file: TuningReader): LocalizedText {
  const labelObj = file.object('freePaymentLabel');
  return {
    zh: readFreePaymentLabelPart(labelObj, 'zh'),
    en: readFreePaymentLabelPart(labelObj, 'en'),
  };
}

function readFreePaymentLabelPart(entry: TuningReader, key: 'zh' | 'en'): string {
  const trimmed = entry.string(key).trim();
  if (trimmed === '') {
    throw new TuningError(`tuning file store.jsonc: freePaymentLabel.${key} must not be blank`);
  }
  if (trimmed.length > MAX_FREE_PAYMENT_LABEL_LENGTH) {
    throw new TuningError(
      `tuning file store.jsonc: freePaymentLabel.${key} must be at most ${MAX_FREE_PAYMENT_LABEL_LENGTH} characters`,
    );
  }
  return trimmed;
}

/** The pack content for a vehicle: its own entry over the first rank tier that covers its rank (the last tier above the highest). */
export function vehiclePackContent(tuning: StoreTuning, vehicle: string, rank: number): VehiclePackContent {
  const tier = tuning.vehiclePacksByRank.find((entry) => rank <= entry.upToRank) ?? tuning.vehiclePacksByRank[tuning.vehiclePacksByRank.length - 1]!;
  const own = tuning.vehiclePacksByVehicle.get(vehicle) ?? {};
  const silverLions = own.silverLions ?? tier.silverLions;
  return {
    gjnCents: own.gjnCents ?? tier.gjnCents,
    goldenEagles: own.goldenEagles ?? tier.goldenEagles,
    premiumDays: own.premiumDays ?? tier.premiumDays,
    ...(silverLions ? { silverLions } : {}),
  };
}

function premiumTier(entry: TuningReader, currency: 'goldenEagles' | 'gjn'): PremiumTier {
  const price = currency === 'gjn' ? entry.money('gjn', { min: 0.01 }) : entry.int('goldenEagles', { min: 1 });
  return { id: entry.string('id'), days: entry.int('days', { min: 1 }), price };
}

function packContent(entry: TuningReader): VehiclePackContent {
  const silverLions = entry.has('silverLions') ? entry.int('silverLions', { min: 0 }) : 0;
  return {
    gjnCents: entry.money('gjn', { min: 0.01 }),
    goldenEagles: entry.int('goldenEagles', { min: 0 }),
    premiumDays: entry.int('premiumDays', { min: 0 }),
    ...(silverLions > 0 ? { silverLions } : {}),
  };
}

function readMultiVehiclePack(entry: TuningReader): MultiVehiclePack {
  const id = entry.string('id');
  const naming = readMultiPackNaming(entry, id);
  const vehicles = entry.stringList('vehicles');
  if (vehicles.length === 0) throw new TuningError(`tuning file store.jsonc: multiVehiclePacks (${id}) must list at least one vehicle`);
  const uniqueInPack = new Set(vehicles);
  if (uniqueInPack.size !== vehicles.length) {
    throw new TuningError(`tuning file store.jsonc: multiVehiclePacks (${id}) lists duplicate vehicles`);
  }
  return { id, naming, vehicles, ...packContent(entry) };
}

function readMultiPackNaming(entry: TuningReader, id: string): MultiPackNaming {
  const hasGroup = entry.has('groupKey');
  const hasStarter = entry.has('starter') && entry.bool('starter');
  const hasTitle = entry.has('title');
  const chosen = Number(hasGroup) + Number(hasStarter) + Number(hasTitle);
  if (chosen !== 1) {
    throw new TuningError(`tuning file store.jsonc: multiVehiclePacks (${id}) must set exactly one of groupKey, starter: true, or title`);
  }
  if (hasGroup) return { kind: 'group', groupKey: entry.string('groupKey') };
  if (hasStarter) return { kind: 'starter' };
  const titleObj = entry.object('title');
  return { kind: 'custom', title: { en: titleObj.string('en'), zh: titleObj.string('zh') } };
}

function validateStoreUniqueness(
  eagles: readonly GoldenEaglePack[],
  silver: readonly SilverLionPack[],
  premGold: readonly PremiumTier[],
  premGjn: readonly PremiumTier[],
  multiPacks: readonly MultiVehiclePack[],
): void {
  const ids = new Set<string>();
  for (const item of [...eagles, ...silver, ...premGold, ...premGjn, ...multiPacks]) {
    if (ids.has(item.id)) throw new TuningError(`tuning file store.jsonc: duplicate product id "${item.id}"`);
    ids.add(item.id);
  }
  // Vehicles in multiVehiclePacks automatically take precedence over byVehicle in StoreCatalogue,
  // allowing <data>/tuning/store.jsonc overrides to bundle vehicles that were single packs by default.
  const vehiclesInMulti = new Map<string, string>();
  for (const pack of multiPacks) {
    for (const unit of pack.vehicles) {
      const earlier = vehiclesInMulti.get(unit);
      if (earlier) throw new TuningError(`tuning file store.jsonc: vehicle "${unit}" appears in both "${earlier}" and "${pack.id}"`);
      vehiclesInMulti.set(unit, pack.id);
    }
  }
}

function partialPackContent(entry: TuningReader): Partial<VehiclePackContent> {
  return {
    ...(entry.has('gjn') ? { gjnCents: entry.money('gjn', { min: 0.01 }) } : {}),
    ...(entry.has('goldenEagles') ? { goldenEagles: entry.int('goldenEagles', { min: 0 }) } : {}),
    ...(entry.has('premiumDays') ? { premiumDays: entry.int('premiumDays', { min: 0 }) } : {}),
    ...(entry.has('silverLions') ? { silverLions: entry.int('silverLions', { min: 0 }) } : {}),
  };
}
