/**
 * Show the tech-tree vehicles the live game hides until they are researched or on sale (user
 * quote 98: e.g. the German Maus and Panther II).
 *
 * char.vromfs.bin config/shop.blk: country -> branch -> column -> vehicle (grouped vehicles one
 * level deeper). The stock UI hides a vehicle (gui.vromfs.bin scripts/unit/unit.nut
 * isVisibleInShop) when its entry has
 *   showOnlyWhenResearch:b              until the player researches it (2.61.0.37: 22
 *                                       vehicles, among them the Maus and the Panther II)
 *   showOnlyWhenAvailableForPurchase:b  except while a promotion sells it (74 premium vehicles)
 *   showOnlyWhenBought:b                unless the player owns it (208)
 * The first two are removed, so the stock rule shows those vehicles.
 *
 * showOnlyWhenBought stays: it marks vehicles that are not part of the tree for anyone who has
 * not been given them: event and promotion prizes, mission copies of tree vehicles (nt_f_4e,
 * f_4e_event ...), the drones of the premium columns, the floatplanes that come with ships,
 * and the launchers of the split air-defence systems (lab round 20, user feedback).
 *
 * Cross-promotion gift vehicles (e.g. us_m4_sherman_promo, bf-109c_1_promo,
 * jp_destroyer_hatsuzuki) also carry `isCrossPromo:b` and `crossPromoBanner:t`. When
 * `isCrossPromo` is true, stock client scripts (availabilitybuyonline.nut, unitcontextmenu.nut,
 * slotactions.nut) hide the "Order" action and show a cross-promo locked banner instead of
 * routing to the local store pack and bundle GUID generated for gift vehicles. Both parameters
 * are stripped here so those vehicles can be ordered directly from the tech tree.
 */
import type { BlkBlock } from '@wto/blk';

export const SHOP_PATH = 'config/shop.blk';

const HIDING_FLAGS = new Set(['showOnlyWhenResearch', 'showOnlyWhenAvailableForPurchase']);
const CROSS_PROMO_PARAMS = new Set(['isCrossPromo', 'crossPromoBanner']);

/**
 * Remove tech-tree hiding flags and cross-promo lock parameters in place.
 * Returns how many vehicles had a hiding flag removed (cross-promo unlocks are not counted).
 */
export function revealHiddenVehicles(shop: BlkBlock): number {
  let revealed = 0;
  for (const entry of shopEntries(shop)) {
    let wasHidden = false;
    let stripped = false;
    const kept = entry.params.filter((param) => {
      if (HIDING_FLAGS.has(param.name)) {
        wasHidden = true;
        stripped = true;
        return false;
      }
      if (CROSS_PROMO_PARAMS.has(param.name)) {
        stripped = true;
        return false;
      }
      return true;
    });
    if (!stripped) continue;
    entry.params = kept;
    if (wasHidden) revealed++;
  }
  return revealed;
}

/** Every block below the countries: branches, columns, groups and vehicles. */
function shopEntries(shop: BlkBlock): BlkBlock[] {
  const entries: BlkBlock[] = [];
  const walk = (block: BlkBlock): void => {
    for (const entry of block.blocks) {
      entries.push(entry);
      walk(entry);
    }
  };
  for (const country of shop.blocks) walk(country);
  return entries;
}
