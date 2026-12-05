import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsonc } from '@wto/jsonc';
import { readBattleEconomyTuning } from '../battle/battle-economy-tuning.ts';
import { readBattleTuning } from '../battle/battle-tuning.ts';
import { readNewProfileTuning } from '../profile/new-profile-tuning.ts';
import { readResearchTuning } from '../research/research-tuning.ts';
import { writeFileAtomic } from '../storage/atomic-file.ts';
import { readGroundAiTuning, type GroundAiTuning } from './ground-ai-tuning.ts';
import { tuningFiles, type TuningFiles } from './tuning-loader.ts';
import { TuningError } from './tuning-reader.ts';

function values(files: TuningFiles) {
  const battle = readBattleTuning(files.read('battle'));
  const economy = readBattleEconomyTuning(files.read('battle-economy'));
  const newProfile = readNewProfileTuning(files.read('new-profile')).startingBalance;
  const research = readResearchTuning(files.read('research'));
  const groundAi = readGroundAiTuning(files.read('ground-ai'));
  return {
    rewardMultiplierSilverLions: battle.rewardMultiplierSilverLions,
    rewardMultiplierResearchPoints: battle.rewardMultiplierResearchPoints,
    friendlyKillPenaltyMul: economy.friendlyKillPenaltyMul,
    maxPlayers: battle.maxPlayers,
    smallTeamsMaxPlayers: battle.smallTeamsMaxPlayers,
    brSpreadMrank: battle.brSpreadMrank,
    subModeChance: battle.subModeChance,
    botPoolLimitPerType: battle.botPoolLimitPerType,
    tankBotRespawns: battle.tankBotRespawns,
    airBotRespawns: battle.airBotRespawns,
    strikeUcavSpawnScore: battle.strikeUcavSpawnScore,
    nuclearEscalationStrategicBombers: battle.nuclearEscalationStrategicBombers,
    silverLions: newProfile.silverLions,
    goldenEagles: newProfile.goldenEagles,
    preferLineSuccessor: research.preferLineSuccessor,
    autoTargetPick: research.autoTargetPick,
    groundAi,
  };
}

type Editable = ReturnType<typeof values>;
type FlatKey = Exclude<keyof Editable, 'groundAi'>;
type GroundAiSectionKey = Exclude<keyof GroundAiTuning, 'mode'>;

export type GroundAiTuningPatch = {
  readonly mode?: GroundAiTuning['mode'] | undefined;
} & {
  readonly [S in GroundAiSectionKey]?: {
    readonly [K in keyof GroundAiTuning[S]]?: GroundAiTuning[S][K] | undefined;
  } | undefined;
};

export type LauncherTuningPatch = {
  readonly [K in FlatKey]?: Editable[K] | undefined;
} & {
  readonly groundAi?: GroundAiTuningPatch | undefined;
};

const fileOf = {
  rewardMultiplierSilverLions: 'battle',
  rewardMultiplierResearchPoints: 'battle',
  friendlyKillPenaltyMul: 'battle-economy',
  maxPlayers: 'battle',
  smallTeamsMaxPlayers: 'battle',
  brSpreadMrank: 'battle',
  subModeChance: 'battle',
  botPoolLimitPerType: 'battle',
  tankBotRespawns: 'battle',
  airBotRespawns: 'battle',
  strikeUcavSpawnScore: 'battle',
  nuclearEscalationStrategicBombers: 'battle',
  silverLions: 'new-profile',
  goldenEagles: 'new-profile',
  preferLineSuccessor: 'research',
  autoTargetPick: 'research',
} as const satisfies Record<FlatKey, string>;

interface OverrideFile {
  readonly path: string;
  readonly previous: string | undefined;
  readonly fields: Record<string, unknown>;
}

export function readLauncherTuning(dataFolder: string): { defaults: Editable; effective: Editable } {
  return { defaults: values(tuningFiles(null, () => {})), effective: values(tuningFiles(dataFolder, () => {})) };
}

export function writeLauncherTuning(dataFolder: string, patch: LauncherTuningPatch) {
  const { defaults, effective } = readLauncherTuning(dataFolder);
  const changes = new Map<string, OverrideFile>();
  for (const key of Object.keys(patch) as Array<keyof Editable>) {
    if (key === 'groundAi') {
      const groundPatch = patch.groundAi;
      if (groundPatch) applyGroundAiPatch(dataFolder, groundPatch, defaults.groundAi, effective.groundAi, changes);
      continue;
    }
    if (!Object.hasOwn(fileOf, key)) throw new TuningError(`Unknown launcher tuning field ${key}`);
    const value = patch[key];
    if (value === undefined || value === effective[key]) continue;
    const name = fileOf[key];
    const file = changes.get(name) ?? readOverride(join(dataFolder, 'tuning', `${name}.jsonc`));
    changes.set(name, file);
    if (value === defaults[key]) delete file.fields[key];
    else file.fields[key] = value;
  }

  // Validate the complete proposed configuration before writing any file.
  const proposed = new Map([...changes].map(([name, file]) => [name, file.fields]));
  const updated = values(tuningFiles(dataFolder, () => {}, proposed));
  const written: OverrideFile[] = [];
  try {
    for (const file of changes.values()) {
      if (Object.keys(file.fields).length > 0) writeFileAtomic(file.path, JSON.stringify(file.fields, null, 2) + '\n');
      else rmSync(file.path, { force: true });
      written.push(file);
    }
  } catch (error) {
    for (const file of written.reverse()) {
      try {
        if (file.previous === undefined) rmSync(file.path, { force: true });
        else writeFileAtomic(file.path, file.previous);
      } catch (failure) {
        console.error('[tuning] could not restore the previous override:', file.path, failure);
      }
    }
    throw error;
  }
  return { defaults, effective: updated };
}

function applyGroundAiPatch(
  dataFolder: string,
  patch: GroundAiTuningPatch,
  defaults: GroundAiTuning,
  effective: GroundAiTuning,
  changes: Map<string, OverrideFile>,
): void {
  let file = changes.get('ground-ai');
  const ensureFile = (): OverrideFile => {
    if (!file) {
      file = readOverride(join(dataFolder, 'tuning', 'ground-ai.jsonc'));
      changes.set('ground-ai', file);
    }
    return file;
  };

  for (const key of Object.keys(patch) as Array<keyof GroundAiTuning>) {
    if (!Object.hasOwn(defaults, key)) throw new TuningError(`Unknown ground AI tuning field ${key}`);
    if (key === 'mode') {
      const nextMode = patch.mode;
      if (nextMode === undefined || nextMode === effective.mode) continue;
      const target = ensureFile();
      if (nextMode === defaults.mode) delete target.fields['mode'];
      else target.fields['mode'] = nextMode;
      continue;
    }
    const sectionPatch = patch[key];
    if (!sectionPatch) continue;
    const sectionDefaults = defaults[key] as Record<string, unknown>;
    const sectionEffective = effective[key] as Record<string, unknown>;
    for (const field of Object.keys(sectionPatch)) {
      if (!Object.hasOwn(sectionDefaults, field)) {
        throw new TuningError(`Unknown ground AI tuning field ${key}.${field}`);
      }
      const value = (sectionPatch as Record<string, unknown>)[field];
      if (value === undefined || value === sectionEffective[field]) continue;
      const target = ensureFile();
      const existing = target.fields[key];
      const sectionObj: Record<string, unknown> = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
        ? { ...(existing as Record<string, unknown>) }
        : {};
      if (value === sectionDefaults[field]) delete sectionObj[field];
      else sectionObj[field] = value;
      if (Object.keys(sectionObj).length > 0) target.fields[key] = sectionObj;
      else delete target.fields[key];
    }
  }
}

function readOverride(path: string): OverrideFile {
  let previous: string;
  try {
    previous = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, previous: undefined, fields: {} };
  }
  const parsed: unknown = parseJsonc(previous);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TuningError(`Expected an object in ${path}`);
  }
  return { path, previous, fields: { ...parsed } };
}
