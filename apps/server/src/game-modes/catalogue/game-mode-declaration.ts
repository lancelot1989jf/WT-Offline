/**
 * What the offline game-mode catalogue declares about one mode (3.3). Everything else in a mode definition is derived from the game's own files.
 */

import type { BlkBlock } from '@wto/blk';

/** Vehicle classes, named as the stock UI names unit types in event craft rules (scripts/unit/baseUnitTypes.nut). */
export type UnitClass = 'aircraft' | 'tank' | 'ship' | 'helicopter' | 'human';

/** Supplied lineups on the two sides named in the infantry mission. */
export interface ProvidedInfantry {
  readonly countryAllies: string;
  readonly countryAxis: string;
  readonly unitsByCountry: ReadonlyMap<string, string>;
  readonly allowedHumans: BlkBlock;
  readonly supportUnitsByCountry: ReadonlyMap<string, readonly string[]>;
  readonly fillMissionSlots: boolean;
  readonly minMrank: number;
  readonly maxMrank: number;
}

export type ModeDifficulty = 'arcade' | 'realistic' | 'simulator';

/**
 * Where the stock UI shows the mode (scripts/events/eventDisplayType.nut): random_battle
 * and pve_battle in the game-mode selection, regular in the events window.
 */
export type DisplayType = 'random_battle' | 'pve_battle' | 'regular';

/** Which multiplayer missions (game-data/datasets/multiplayer-missions.ts) the mode rotates. */
export interface MissionSelection {
  /** Categories of config/mislist.blk; only listed categories are used, whatever their flags. */
  readonly categories: readonly string[];
  /** The mission must state that these vehicle classes are allowed. */
  readonly requireAllowed: readonly UnitClass[];
  /** Keep only missions whose name matches. */
  readonly include?: RegExp;
  /** Drop missions whose name matches. */
  readonly exclude?: RegExp;
  /** Use the stock historical mission and airfield layout data to limit the rotation by BR. */
  readonly rankByAirfieldLayout?: boolean;
}

export interface GameModeDeclaration {
  /** Fixed forever: the client remembers modes by it. */
  readonly gameModeId: number;
  /** The stock name where the game has one. */
  readonly name: string;
  /**
   * Sub-mode tag prefix recognized by `scripts/matching/matchinggamemodes.nut:28-42`
   * (`regular_with_night_`, `small_teams_`, `bullet_hell_`, `nuclear_escalation_`,
   * `naval_ec_ab_`, `naval_ec_rb_`). Empty or omitted for primary modes.
   */
  readonly tag?: string;
  readonly economicName: string;
  /** A single key of the game's localization (a composite key makes the stock UI log an error). */
  readonly locName: string;
  readonly difficulty: ModeDifficulty;
  readonly displayType: DisplayType;
  /** Events-window chapter; only for modes shown there. */
  readonly chapter?: string;
  /**
   * Whether multiple crew slots participate (`scripts/events/eventsstate.nut:76`). Defaults to
   * `true`; `false` for single-slot modes (`air_realistic` and its `small_teams_` sub-mode).
   */
  readonly multiSlot?: boolean;
  /** Stock maxRespawns value when this mode specifies its own respawn count. */
  readonly maxRespawns?: number;
  /** Additional scalar settings the local host needs from this mode's missions. */
  readonly missionRuleKeys?: readonly string[];
  /** The event supplies the player's soldier without equipping their hangar crew. */
  readonly providedInfantry?: ProvidedInfantry;
  /** False for modes whose native weapon rules replace combat presets. Defaults to true. */
  readonly allowBotAircraftLoadouts?: boolean;
  /** Minimum `mrank` exposed on the parent mode for Night Battles (`scripts/events/eventinfo.nut:134-136`). */
  readonly minMRankForNightBattles?: number;
  /** Minimum `mrank` exposed on the parent mode for Tactical Skies (`scripts/events/eventinfo.nut:137`). */
  readonly minMRankForSmallTeamsBattles?: number;
  /** Minimum suitable vehicles required in the crew bar (`scripts/events/secondgamemodesutils.nut:70-71`). */
  readonly minCraftsToPlay?: number;
  /** Minimum `mrank` per vehicle class emitted into `teamA`/`teamB.allowedCrafts` (`mranks.min`). */
  readonly allowedCraftMinMrank?: Partial<Readonly<Record<UnitClass, number>>>;
  /** Explicit `minTeamSize` / `maxTeamSize` override (`scripts/events/secondgamemodesutils.nut:40-54`). */
  readonly teamSizeOverride?: { readonly min: number; readonly max: number };
  /** Minimum `mrank` enforced by local matchmaking before selecting this sub-mode. */
  readonly minQueueMrank?: number;
  /** Mission time-of-day override applied when launching this mode (e.g. `"Night"`). */
  readonly environmentOverride?: string;
  /** Uses `BattleTuning.smallTeamsMaxPlayers` instead of `BattleTuning.maxPlayers` when true. */
  readonly isSmallTeams?: boolean;
  /** The vehicle class a player must bring; the mode is greyed out without one. */
  readonly requiredClass: UnitClass;
  readonly allowedClasses: readonly UnitClass[];
  readonly missions: MissionSelection;
}
