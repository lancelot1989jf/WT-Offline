import type { BlkBlock } from '@wto/blk';
import { stringField } from '../game-data/datasets/blk-fields.ts';
import type { CatalogueVehicle } from '../game-data/datasets/vehicle-catalogue.ts';
import type { ProvidedInfantry } from '../game-modes/catalogue/game-mode-declaration.ts';

export interface InfantryBotRoster {
  readonly teamA: readonly string[];
  readonly teamB: readonly string[];
}

export function infantryBotRoster(infantry: ProvidedInfantry, allowedHumans: BlkBlock,
                                  vehicles: ReadonlyMap<string, CatalogueVehicle>, maxPlayers: number,
                                  playerTeam: 1 | 2): InfantryBotRoster {
  function side(country: string, team: 1 | 2): readonly string[] {
    const available = maxPlayers / 2 - Number(team === playerTeam);
    const support = (infantry.supportUnitsByCountry.get(country) ?? [])
      .filter((name) => vehicles.get(name)?.unitClass !== 'exp_human');
    const soldiers = allowedHumans.blocks.flatMap((entry) => {
      const name = stringField(entry, 'name');
      const soldier = name === undefined ? undefined : vehicles.get(name);
      return soldier?.country === country && soldier.unitClass === 'exp_human' ? [soldier.name] : [];
    });
    if (soldiers.length === 0 || support.length >= available)
      throw new Error(`invalid infantry AI roster for ${country}`);
    const lineup = [...support];
    while (lineup.length < available)
      lineup.push(soldiers[(lineup.length - support.length) % soldiers.length]!);
    return lineup;
  }

  return { teamA: side(infantry.countryAllies, 1), teamB: side(infantry.countryAxis, 2) };
}
