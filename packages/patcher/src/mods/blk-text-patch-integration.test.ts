import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { decodeBlk, encodeBlk, findBlock, findParam, parseBlkText } from '@wto/blk';
import { discoverMods } from '@wto/mods';
import { PackType, getFile, readArchive, writeArchive, type Archive } from '@wto/vromfs';
import { syncExternalModFiles } from './deploy-external.ts';
import { applyModPackOverlays } from './pack-overlay.ts';

function makeTestArchive(files: ReadonlyArray<readonly [string, Uint8Array]>): Archive {
  return {
    container: {
      magic: 'VRFs',
      platform: Buffer.from('PC\0\0', 'latin1'),
      packType: PackType.Plain,
      extended: null,
      signature: new Uint8Array(0),
    },
    layout: { hasDigestHeader: false, hasDigests: false },
    files: new Map(files),
  };
}

describe('pack-overlay & config.blk integration for .patch.blk and include', () => {
  it('stacks .patch.blk and .patch.jsonc across mods, resolves out-of-order intra-mod includes, and patches config.blk', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wto-patcher-blk-test-'));
    try {
      const modsRoot = join(tempRoot, 'mods');

      // Mod A: .patch.blk + standalone .blk with chained include (a_walross -> z_shared_base -> stock maus)
      const modA = join(modsRoot, 'mod-a');
      mkdirSync(join(modA, 'client', 'packs', 'char.vromfs.bin', 'config'), { recursive: true });
      mkdirSync(join(modA, 'client', 'packs', 'aces.vromfs.bin', 'gamedata', 'units', 'tankmodels'), { recursive: true });
      writeFileSync(
        join(modA, 'mod.jsonc'),
        JSON.stringify({
          format: 1,
          id: 'test.mod-a',
          name: 'Mod A',
          version: '0.1.0',
          author: 'Test',
          api_version: '0.1-experimental',
        }),
      );
      writeFileSync(
        join(modA, 'client', 'packs', 'char.vromfs.bin', 'config', 'wpcost.blk.patch.blk'),
        `
"@clone:germ_pzkpfw_maus->germ_walross" {
  "@override:economicRankArcade":i = 18
}
`,
      );
      writeFileSync(
        join(modA, 'client', 'packs', 'aces.vromfs.bin', 'gamedata', 'units', 'tankmodels', 'a_walross.blk'),
        `
include "z_shared_base.blk"
"@override:model":t = "pzkpfw_VIII_walross"
"@delete:commonWeapons" {}
commonWeapons {
  Weapon { blk:t = "150mm" }
}
`,
      );
      writeFileSync(
        join(modA, 'client', 'packs', 'aces.vromfs.bin', 'gamedata', 'units', 'tankmodels', 'z_shared_base.blk'),
        `
include "germ_pzkpfw_maus.blk"
"@override:maxFwdSpeed":r = 35.0
`,
      );
      writeFileSync(
        join(modA, 'client', 'config-blk.patch.blk'),
        `
"@override:sound" {
  "@override:enable_mod":b = yes
}
`,
      );

      // Mod B: patches the same wpcost.blk using .patch.jsonc after Mod A
      const modB = join(modsRoot, 'mod-b');
      mkdirSync(join(modB, 'client', 'packs', 'char.vromfs.bin', 'config'), { recursive: true });
      writeFileSync(
        join(modB, 'mod.jsonc'),
        JSON.stringify({
          format: 1,
          id: 'test.mod-b',
          name: 'Mod B',
          version: '0.1.0',
          author: 'Test',
          api_version: '0.1-experimental',
        }),
      );
      writeFileSync(
        join(modB, 'client', 'packs', 'char.vromfs.bin', 'config', 'wpcost.blk.patch.jsonc'),
        JSON.stringify({
          ops: [
            {
              op: 'setParam',
              path: ['germ_walross'],
              name: 'economicRankHistorical',
              value: { type: 'int', value: 21 },
            },
          ],
        }),
      );

      const discovered = discoverMods(modsRoot);
      assert.equal(discovered.errors.length, 0);
      assert.equal(discovered.mods.length, 2);

      // Verify stacked char.vromfs.bin overlay (.patch.blk + .patch.jsonc)
      const charArchive = makeTestArchive([
        [
          'config/wpcost.blk',
          encodeBlk(parseBlkText('germ_pzkpfw_maus { economicRankArcade:i = 20; economicRankHistorical:i = 20 }')),
        ],
      ]);
      const charResult = applyModPackOverlays(writeArchive(charArchive), 'char.vromfs.bin', discovered.mods);
      const outChar = readArchive(charResult.pack);
      const outWpcost = decodeBlk(getFile(outChar, 'config/wpcost.blk'));
      const walrossCost = findBlock(outWpcost, 'germ_walross');
      assert.ok(walrossCost);
      assert.deepEqual(findParam(walrossCost, 'economicRankArcade')?.value, { type: 'int', value: 18 });
      assert.deepEqual(findParam(walrossCost, 'economicRankHistorical')?.value, { type: 'int', value: 21 });

      // Verify aces.vromfs.bin include compilation
      const acesArchive = makeTestArchive([
        [
          'gamedata/units/tankmodels/germ_pzkpfw_maus.blk',
          encodeBlk(
            parseBlkText(`
model:t = "pzkpfw_VIII_maus"
maxFwdSpeed:r = 20.0
armor:i = 200
commonWeapons {
  Weapon { blk:t = "128mm" }
}
`),
          ),
        ],
      ]);
      const acesResult = applyModPackOverlays(writeArchive(acesArchive), 'aces.vromfs.bin', discovered.mods);
      const outAces = readArchive(acesResult.pack);
      const outWalross = decodeBlk(getFile(outAces, 'gamedata/units/tankmodels/a_walross.blk'));
      assert.deepEqual(findParam(outWalross, 'model')?.value, { type: 'string', value: 'pzkpfw_VIII_walross' });
      assert.deepEqual(findParam(outWalross, 'maxFwdSpeed')?.value, { type: 'real', value: 35 });
      assert.deepEqual(findParam(outWalross, 'armor')?.value, { type: 'int', value: 200 });
      const cw = outWalross.blocks.filter((b) => b.name === 'commonWeapons');
      assert.equal(cw.length, 1);
      assert.deepEqual(findParam(cw[0]!.blocks[0]!, 'blk')?.value, { type: 'string', value: '150mm' });

      // Verify client/config-blk.patch.blk
      const copyDir = join(tempRoot, 'copy');
      const stockDir = join(copyDir, 'wtoffline', 'stock');
      mkdirSync(copyDir, { recursive: true });
      writeFileSync(join(copyDir, 'config.blk'), 'sound {\n  enable_mod:b = no\n}\n', 'utf8');
      const deployRes = syncExternalModFiles(copyDir, stockDir, discovered.mods, []);
      assert.equal(deployRes.configBlkPatched, true);
      const patchedConfig = parseBlkText(readFileSync(join(copyDir, 'config.blk'), 'utf8'));
      assert.deepEqual(findParam(findBlock(patchedConfig, 'sound')!, 'enable_mod')?.value, { type: 'bool', value: true });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
