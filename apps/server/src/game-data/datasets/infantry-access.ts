import type { Dataset } from './dataset.ts';
import { blockAt, stringList } from './blk-fields.ts';

export const INFANTRY_ACCESS_FEATURE = 'HumanEventAccess';

/** The local profile can verify stock entitlement conditions. Publisher roles are external claims. */
export const infantryAccessEntitlements: Dataset<readonly string[]> = {
  id: 'infantry-access',
  version: 1,
  extract(source) {
    const char = source.readBlk('char.vromfs.bin', 'config/game_settings.blk');
    const feature = blockAt(char, 'features', INFANTRY_ACCESS_FEATURE);
    return stringList(feature, 'condition').filter((condition) =>
      /^[a-z0-9_]+$/i.test(condition) && !condition.startsWith('role_'));
  },
};
