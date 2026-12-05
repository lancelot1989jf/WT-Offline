/**
 * Invests a battle's Research Points (rules: research/research-efficiency.ts):
 *
 * - Modifications: each owned vehicle's RP, before research efficiency, goes to its own active
 *   `investMode` modification (official wiki: "the total will be equal to the amount of vehicle
 *   research points awarded (before research efficiency multipliers)"). A finished modification
 *   becomes `investModePrev`, `investMode` is cleared and the rest is banked in
 *   `hangar/<unit>/excessExp:i64` while the vehicle has modifications left to research.
 * - Vehicles: each vehicle's RP plus the Vehicle Research Bonus, with the predecessor bonus or the
 *   rank penalty against the branch's research target, goes to that branch (all vehicles of a
 *   branch feed one pool, official wiki). The pool completes at most the current `currUnit`, which
 *   then becomes `prevUnit` with `currUnit` cleared; the rest is banked in
 *   `researchUnits.<country>.exp<Type>:i64`, and the stock client asks the player for the next
 *   research (scripts/researches/researchActions.nut) and spends the banked RP on it
 *   (cln_move_exp_to_unit). A branch without a research target banks the RP unchanged.
 * - Destination branch: with "Research of helicopters by playing ground vehicles" on (profile
 *   researchUnits/<country>/destTypeRP<type>, profile/profile-dest-rp.ts) the vehicle's branch is
 *   the destination one: "Research points earned in battles by playing on the ground vehicles of
 *   this country will be fully invested in the research of helicopters. Ground vehicles will not
 *   be researched.", modifications are researched as usual (lang
 *   shop/research_helicopters_by_ground_vehicles_tooltip, _confirm). The rank penalty is taken
 *   against the helicopter target like any other (inferred). Once the destination branch has
 *   nothing left to research the RP goes to the vehicle's own branch again (inferred; the option
 *   cannot be switched on then, shop.nut onMoveExpToHelicoptersChange).
 * - Crews: an expert crew's RP with the vehicle adds up in expertToAceProgress (the stock tooltip:
 *   "Crew experience with selected vehicle"; the battle's total RP is used, inferred) and lowers
 *   the ace price by the expert_to_ace_cost_reduce stages; at train3Cost_exp the crew becomes ace
 *   ("...or obtained for free when the crew gets {expAmount} with the current vehicle",
 *   crew/qualification/specDescriptionPart; promoted at once, inferred).
 *
 * Each vehicle's breakdown is returned in the shape of the `EULT_SESSION_RESULT`
 * `container.researchPoints.unit` entries the stock debriefing explains RP with
 * (gui.vromfs.bin scripts/debriefing/debriefingFull.nut rows ModsTotal, NewNationBonus, UnitTotal).
 */
import type { BlkBlock } from '@wto/blk';
import type { CrewSkillCatalogue } from '../crew/crew-skill-rules.ts';
import type { EconomyDifficulty } from '../game-data/datasets/battle-economy.ts';
import type { UnitClass } from '../game-modes/catalogue/game-mode-declaration.ts';
import { isResearchable, type EquipmentCatalogue } from '../modifications/equipment-catalogue.ts';
import { pickDefaultResearchableModule } from '../modifications/module-state.ts';
import { isModuleResearched, ModuleStatus, vehicleModuleState } from '../modifications/module-status.ts';
import { addExpertToAceRp, clearExpertToAceRp, expertToAceRp, setSpecialization, specializationOf } from '../profile/profile-crew-skills.ts';
import { crewForVehicleInCountry } from '../profile/profile-crews.ts';
import { destinationRpDomain, type VehicleDomain } from '../profile/profile-dest-rp.ts';
import { ownedVehicles } from '../profile/profile-hangar.ts';
import { moduleResearchPoints, setModuleResearchPoints } from '../profile/profile-module-research.ts';
import { researchBonusBattlesUsed, useResearchBonusBattle } from '../profile/profile-research-bonus.ts';
import {
  branchExcessRp,
  finishedResearch,
  researchTarget,
  setBranchExcessRp,
  setFinishedResearch,
  setResearchTarget,
} from '../profile/profile-research-targets.ts';
import { researchPointsOf } from '../profile/profile-vehicle-research.ts';
import {
  finishedModuleResearch,
  moduleResearchTarget,
  setFinishedModuleResearch,
  setModuleResearchTarget,
  setVehicleExcessRp,
  vehicleExcessRp,
} from '../profile/profile-vehicle-state.ts';
import type { ResearchEfficiency } from '../research/research-efficiency.ts';
import { addResearchPoints } from '../research/research-progress.ts';
import type { ResearchRules } from '../research/research-rules.ts';
import { currentStatus, refreshResearchState } from '../research/research-state.ts';
import type { TreeVehicle } from '../research/tech-tree.ts';
import { VehicleStatus } from '../research/vehicle-status.ts';
import type { EarnedRpItem } from './battle-result-log.ts';

const EXPERT = 1;
const ACE = 2;

export interface BattleRpDeps {
  readonly research: ResearchRules;
  readonly efficiency: ResearchEfficiency;
  readonly equipment: EquipmentCatalogue;
  readonly crew: CrewSkillCatalogue;
}

/** A vehicle's Research Points of the battle, split as the debriefing shows them. */
export interface VehicleRp {
  readonly vehicle: string;
  readonly noBonusExp: number;
  readonly premAccExp: number;
  readonly premModExp: number;
  readonly boosterExp: number;
  readonly skillBonusExp: number;
  /** The sum of the five. */
  readonly total: number;
}

export interface RpContext {
  readonly country: string;
  readonly requiredClass: UnitClass;
  readonly difficulty: EconomyDifficulty;
  readonly nowUnixSec: number;
}

/** One `container.researchPoints.unit` entry. */
export interface ResearchPointsUnit {
  readonly unit: string;
  readonly noBonusExpTotal: number;
  readonly premAccExpTotal: number;
  readonly premModExpTotal: number;
  readonly boosterExpTotal: number;
  readonly expSkillBonus: number;
  readonly invModuleName?: string;
  /** RP that reached the modification. */
  invModuleExp: number;
  /** RP for modifications (the vehicle's total when it is owned, else 0). */
  readonly moduleTotal: number;
  readonly newNationBonusPercent: number;
  readonly newNationBonusExp: number;
  readonly childBonusPercent: number;
  readonly childBonusExp: number;
  readonly rankDiffPenaltyPercent: number;
  readonly rankDiffPenaltyExp: number;
  invUnitName?: string;
  /** RP that reached the researched vehicle. */
  invUnitExp: number;
  /** RP for vehicle research after bonuses and penalty. */
  readonly unitTotal: number;
}

export interface BranchInvestment {
  /** Unit type suffix of the research branch: Aircraft, Tank, Ship, Boat or Helicopter. */
  readonly type: string;
  /** The researched vehicle, or the vehicle finished last when the branch had no target. */
  readonly unit: string;
  readonly invested: number;
  readonly total: number;
}

export interface BattleRpResult {
  readonly units: readonly ResearchPointsUnit[];
  readonly branches: readonly BranchInvestment[];
  /** Entries of the session log's `rpEarned` list. */
  readonly rpItems: readonly EarnedRpItem[];
}

interface BranchPool {
  readonly country: string;
  readonly type: string;
  readonly target: TreeVehicle | undefined;
  readonly members: ResearchPointsUnit[];
  bonusBattle: boolean;
}

export function investBattleRp(profile: BlkBlock, earned: readonly VehicleRp[], ctx: RpContext, deps: BattleRpDeps): BattleRpResult {
  refreshResearchState(profile, deps.research);
  const owned = ownedVehicles(profile);
  const units: ResearchPointsUnit[] = [];
  const rpItems: EarnedRpItem[] = [];
  const pools = new Map<string, BranchPool>();

  for (const rp of earned) {
    if (rp.total <= 0) continue;
    const isOwned = owned.has(rp.vehicle);
    const module = isOwned ? investModificationRp(profile, deps.equipment, rp.vehicle, rp.total) : undefined;
    if (module) rpItems.push(module);
    if (isOwned) investAceCrewRp(profile, deps.crew, ctx.country, rp.vehicle, rp.total);

    const branch = branchOf(profile, deps.research, rp.vehicle, ctx);
    if (!branch) continue;
    const key = `${branch.country}\0${branch.type}`;
    let pool = pools.get(key);
    if (!pool) {
      pool = { ...branch, target: researchTargetOf(profile, deps.research, branch.country, branch.type), members: [], bonusBattle: false };
      pools.set(key, pool);
    }
    const unit = vehicleResearchShare(rp, pool, profile, owned, ctx, deps);
    units.push({
      ...unit,
      ...(module?.modification ? { invModuleName: module.modification } : {}),
      invModuleExp: module?.rp ?? 0,
      moduleTotal: isOwned ? rp.total : 0,
    });
    pool.members.push(units.at(-1)!);
  }

  const branches: BranchInvestment[] = [];
  for (const pool of pools.values()) {
    if (pool.bonusBattle) useResearchBonusBattle(profile, pool.country, pool.type, ctx.nowUnixSec);
    const invested = investBranchPool(profile, deps.research, pool);
    if (invested) {
      rpItems.push(invested.item);
      branches.push(invested.branch);
    }
  }
  return { units, branches, rpItems };
}

/** One vehicle's share of its branch pool: bonus, predecessor bonus or penalty against the target. */
function vehicleResearchShare(
  rp: VehicleRp,
  pool: BranchPool,
  profile: BlkBlock,
  owned: ReadonlySet<string>,
  ctx: RpContext,
  deps: BattleRpDeps,
): Omit<ResearchPointsUnit, 'invModuleExp' | 'moduleTotal' | 'invModuleName'> {
  const base = {
    unit: rp.vehicle,
    noBonusExpTotal: rp.noBonusExp,
    premAccExpTotal: rp.premAccExp,
    premModExpTotal: rp.premModExp,
    boosterExpTotal: rp.boosterExp,
    expSkillBonus: rp.skillBonusExp,
    invUnitExp: 0,
  };
  const played = deps.research.techTree.vehicle(rp.vehicle);
  const target = pool.target;
  if (!target || !played) {
    return {
      ...base,
      newNationBonusPercent: 0,
      newNationBonusExp: 0,
      childBonusPercent: 0,
      childBonusExp: 0,
      rankDiffPenaltyPercent: 0,
      rankDiffPenaltyExp: 0,
      unitTotal: rp.total,
    };
  }
  let nationPercent = deps.efficiency.nationBonusPercent(target, owned);
  if (nationPercent > 0 && !pool.bonusBattle
    && researchBonusBattlesUsed(profile, pool.country, pool.type, ctx.nowUnixSec) >= deps.efficiency.dailyBonusBattles) {
    nationPercent = 0;
  }
  // A battle without base RP does not use a bonus battle (news "Following the Roadmap: Vehicle Research Bonuses").
  if (nationPercent > 0 && rp.noBonusExp > 0) pool.bonusBattle = true;
  const nationExp = Math.round(rp.noBonusExp * nationPercent / 100);
  const { childBonusPercent, rankDiffPenaltyPercent } = deps.efficiency.termsFor(played, target, ctx.difficulty);
  const boosted = rp.total + nationExp;
  const childBonusExp = Math.round(boosted * childBonusPercent / 100);
  const rankDiffPenaltyExp = Math.round(boosted * rankDiffPenaltyPercent / 100);
  return {
    ...base,
    newNationBonusPercent: nationExp > 0 ? nationPercent : 0,
    newNationBonusExp: nationExp,
    childBonusPercent,
    childBonusExp,
    rankDiffPenaltyPercent,
    rankDiffPenaltyExp,
    invUnitName: target.name,
    unitTotal: Math.max(0, boosted + childBonusExp - rankDiffPenaltyExp),
  };
}

function branchOf(
  profile: BlkBlock,
  research: ResearchRules,
  vehicle: string,
  ctx: RpContext,
): { country: string; type: string } | undefined {
  const played = research.techTree.vehicle(vehicle);
  if (played) return { country: played.country, type: redirectedBranch(profile, research, played.country, played.type) };
  if (ctx.requiredClass === 'human') return undefined;
  const fallback = fallbackBranch(profile, ctx.country, ctx.requiredClass);
  return { country: ctx.country, type: redirectedBranch(profile, research, ctx.country, fallback) };
}

function redirectedBranch(profile: BlkBlock, research: ResearchRules, country: string, type: VehicleDomain): VehicleDomain {
  const destination = destinationRpDomain(profile, country, type);
  return destination && hasUnresearchedBranchVehicle(profile, research, country, destination) ? destination : type;
}

function fallbackBranch(profile: BlkBlock, country: string, requiredClass: Exclude<UnitClass, 'human'>): VehicleDomain {
  const preferred: Readonly<Record<Exclude<UnitClass, 'human'>, readonly VehicleDomain[]>> = {
    tank: ['Tank', 'Aircraft', 'Helicopter', 'Boat', 'Ship'],
    aircraft: ['Aircraft', 'Helicopter', 'Tank', 'Boat', 'Ship'],
    helicopter: ['Helicopter', 'Aircraft', 'Tank', 'Boat', 'Ship'],
    ship: ['Ship', 'Boat', 'Aircraft', 'Tank', 'Helicopter'],
  };
  return preferred[requiredClass].find((branch) => Boolean(researchTarget(profile, country, branch)))
    ?? preferred[requiredClass][0]!;
}

function researchTargetOf(profile: BlkBlock, research: ResearchRules, country: string, type: string): TreeVehicle | undefined {
  const name = researchTarget(profile, country, type);
  const target = name ? research.techTree.vehicle(name) : undefined;
  if (!target || target.researchPoints <= 0) return undefined;
  return currentStatus(profile, research, target.name) === VehicleStatus.CAN_RESEARCH ? target : undefined;
}

function investBranchPool(
  profile: BlkBlock,
  research: ResearchRules,
  pool: BranchPool,
): { item: EarnedRpItem; branch: BranchInvestment } | undefined {
  const amount = pool.members.reduce((sum, member) => sum + member.unitTotal, 0);
  if (amount <= 0) return undefined;
  const { country, type, target } = pool;
  if (!target) {
    if (!hasUnresearchedBranchVehicle(profile, research, country, type)) return undefined;
    setBranchExcessRp(profile, country, type, branchExcessRp(profile, country, type) + amount);
    const labelUnit = finishedResearch(profile, country, type);
    if (!labelUnit) return undefined;
    return { item: { unit: labelUnit, rp: 0, excessRp: amount }, branch: { type, unit: labelUnit, invested: 0, total: amount } };
  }

  const before = researchPointsOf(profile, target.name);
  const invested = Math.min(amount, Math.max(0, target.researchPoints - before));
  const remaining = amount - invested;
  if (invested > 0) addResearchPoints(profile, target, invested);
  let left = invested;
  for (const member of pool.members) {
    member.invUnitExp = Math.min(left, member.unitTotal);
    left -= member.invUnitExp;
  }

  let bankedExcess = 0;
  if (before + invested >= target.researchPoints) {
    setResearchTarget(profile, country, type, '');
    setFinishedResearch(profile, country, type, target.name);
    if (hasUnresearchedBranchVehicle(profile, research, country, type)) {
      if (remaining > 0) {
        setBranchExcessRp(profile, country, type, branchExcessRp(profile, country, type) + remaining);
        bankedExcess = remaining;
      }
    } else {
      setBranchExcessRp(profile, country, type, 0);
    }
  }
  return {
    item: { unit: target.name, rp: invested, ...(bankedExcess > 0 ? { excessRp: bankedExcess } : {}) },
    branch: { type, unit: target.name, invested, total: amount },
  };
}

function investModificationRp(
  profile: BlkBlock,
  catalogue: EquipmentCatalogue,
  vehicleName: string,
  amount: number,
): EarnedRpItem | undefined {
  const equipment = catalogue.vehicle(vehicleName);
  if (!equipment || amount <= 0) return undefined;
  const state = vehicleModuleState(profile, equipment);
  let targetName = moduleResearchTarget(profile, vehicleName);
  if (targetName && state.statuses.get(targetName) !== ModuleStatus.CAN_RESEARCH) {
    targetName = '';
    setModuleResearchTarget(profile, vehicleName, '');
  }
  if (!targetName && finishedModuleResearch(profile, vehicleName) === '' && vehicleExcessRp(profile, vehicleName) === 0) {
    targetName = pickDefaultResearchableModule(equipment, state);
    if (targetName) setModuleResearchTarget(profile, vehicleName, targetName);
  }
  if (!targetName) {
    if (!hasUnresearchedModification(profile, vehicleName, equipment.modifications)) return undefined;
    setVehicleExcessRp(profile, vehicleName, vehicleExcessRp(profile, vehicleName) + amount);
    return { unit: vehicleName, rp: 0, excessRp: amount };
  }

  const modFacts = catalogue.modification(vehicleName, targetName);
  if (!modFacts || modFacts.researchPoints <= 0) return undefined;
  const before = moduleResearchPoints(profile, vehicleName, targetName);
  const invested = Math.min(amount, Math.max(0, modFacts.researchPoints - before));
  const leftover = amount - invested;
  if (invested > 0) setModuleResearchPoints(profile, vehicleName, targetName, before + invested);

  let bankedExcess = 0;
  if (before + invested >= modFacts.researchPoints) {
    setModuleResearchTarget(profile, vehicleName, '');
    setFinishedModuleResearch(profile, vehicleName, targetName);
    if (hasUnresearchedModification(profile, vehicleName, equipment.modifications)) {
      if (leftover > 0) {
        setVehicleExcessRp(profile, vehicleName, vehicleExcessRp(profile, vehicleName) + leftover);
        bankedExcess = leftover;
      }
    } else {
      setVehicleExcessRp(profile, vehicleName, 0);
    }
  }
  return {
    unit: vehicleName,
    modification: targetName,
    rp: invested,
    ...(bankedExcess > 0 ? { excessRp: bankedExcess } : {}),
  };
}

function hasUnresearchedModification(
  profile: BlkBlock,
  vehicle: string,
  modifications: readonly Parameters<typeof isModuleResearched>[2][],
): boolean {
  return modifications.some((mod) => isResearchable(mod) && !isModuleResearched(profile, vehicle, mod));
}

function hasUnresearchedBranchVehicle(
  profile: BlkBlock,
  research: ResearchRules,
  country: string,
  branchType: string,
): boolean {
  const owned = ownedVehicles(profile);
  for (const vehicle of research.techTree.all()) {
    if (vehicle.kind !== 'research' || vehicle.country !== country || vehicle.type !== branchType) continue;
    if (!owned.has(vehicle.name) && researchPointsOf(profile, vehicle.name) < vehicle.researchPoints) return true;
  }
  return false;
}

function investAceCrewRp(
  profile: BlkBlock,
  catalogue: CrewSkillCatalogue,
  country: string,
  vehicleName: string,
  amount: number,
): void {
  const targetRp = catalogue.training(vehicleName)?.aceResearchPoints ?? 0;
  if (targetRp <= 0) return;
  const crew = crewForVehicleInCountry(profile, country, vehicleName);
  if (!crew || specializationOf(crew, vehicleName) !== EXPERT) return;
  addExpertToAceRp(crew, vehicleName, amount, targetRp);
  if (expertToAceRp(crew, vehicleName) >= targetRp) {
    setSpecialization(crew, vehicleName, ACE);
    clearExpertToAceRp(crew, vehicleName);
  }
}
