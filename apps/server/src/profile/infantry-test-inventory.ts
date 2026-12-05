import { ensureBlock, type BlkBlock } from '@wto/blk';
import { unitClassOfExpClass } from '../battle/battle-ranks.ts';
import type { GameModeDeclaration, UnitClass } from '../game-modes/catalogue/game-mode-declaration.ts';
import type { EquipmentCatalogue } from '../modifications/equipment-catalogue.ts';
import { ProfileEquipmentIndex } from '../modifications/profile-equipment-index.ts';
import type { TechTree } from '../research/tech-tree.ts';
import { hasInfantryAccess } from './profile-entitlements.ts';

export function infantryTestInventory(
  modes: readonly GameModeDeclaration[], entitlements: readonly string[],
  kivuPlaytestUserId?: string,
): ((profile: BlkBlock, tree: TechTree, equipment: EquipmentCatalogue, userId?: string) => void) | undefined {
  const provided = new Set<string>();
  const classesByCountry = new Map<string, Set<UnitClass>>();
  for (const { providedInfantry, allowedClasses } of modes) {
    if (!providedInfantry) continue;
    for (const [country, support] of providedInfantry.supportUnitsByCountry) {
      const classes = classesByCountry.get(country) ?? new Set<UnitClass>();
      for (const unitClass of allowedClasses) classes.add(unitClass);
      classesByCountry.set(country, classes);
      for (const unit of support) provided.add(unit);
      const soldier = providedInfantry.unitsByCountry.get(country);
      if (soldier) provided.add(soldier);
    }
  }
  if (provided.size === 0 || (entitlements.length === 0 && !kivuPlaytestUserId)) return undefined;

  return (profile, tree, equipment, userId) => {
    if (kivuPlaytestUserId ? userId !== kivuPlaytestUserId : !hasInfantryAccess(profile, entitlements)) return;
    const hangar = ensureBlock(profile, 'hangar');
    const owned = new Set(hangar.blocks.map(({ name }) => name));
    const equipped = new Set(provided);
    for (const unit of tree.all()) {
      const unitClass = unitClassOfExpClass(unit.unitClass);
      if (!unitClass || !classesByCountry.get(unit.country)?.has(unitClass)) continue;
      const regular = unit.inTechTree && (unit.kind === 'research' || unit.kind === 'purchase');
      if (regular || provided.has(unit.name)) {
        for (const name of [unit.name, ...unit.parts]) {
          equipped.add(name);
          if (owned.has(name)) continue;
          hangar.blocks.push({ name, params: [], blocks: [] });
          owned.add(name);
        }
      }
      if (owned.has(unit.name)) equipped.add(unit.name);
    }
    const index = new ProfileEquipmentIndex(profile);
    for (const unit of equipped) {
      const facts = equipment.vehicle(unit);
      if (!facts) continue;
      const occupiedGroups = new Set(facts.modifications.flatMap(({ name, exclusiveGroup }) =>
        exclusiveGroup && index.modificationRecord(unit, name)?.enabled ? [exclusiveGroup] : []));
      for (const mod of facts.modifications) {
        if (mod.name === 'premExpMul' || index.ownsModification(unit, mod.name)) continue;
        const enabled = mod.defaultEnabled && (!mod.exclusiveGroup || !occupiedGroups.has(mod.exclusiveGroup));
        if (enabled && mod.exclusiveGroup) occupiedGroups.add(mod.exclusiveGroup);
        index.writeModificationRecord(unit, mod.name, {
          enabled, count: Math.max(1, mod.maxCount), silverLionsSpent: 0, goldenEaglesSpent: 0,
        });
      }
      for (const weapon of facts.weapons) {
        const prior = index.weaponRecord(unit, weapon.name);
        if (prior && prior.count > 0) continue;
        index.writeWeaponRecord(unit, weapon.name, {
          silverLionsSpent: prior?.silverLionsSpent ?? 0, goldenEaglesSpent: prior?.goldenEaglesSpent ?? 0,
          count: Math.max(1, weapon.maxCount),
        });
      }
    }
  };
}
