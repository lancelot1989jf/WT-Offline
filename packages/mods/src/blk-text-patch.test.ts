import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { findBlock, findParam, parseBlkStatements, parseBlkText } from '@wto/blk';
import {
  BlkPatchError,
  applyBlkTextPatch,
  compileBlkText,
  discoverMods,
  resolvePackRelativePath,
  type BlkIncludeResolver,
} from './index.ts';

describe('parseBlkStatements', () => {
  it('preserves strict source order across includes, params, and blocks with line numbers', () => {
    const stmts = parseBlkStatements(`
include "germ_pzkpfw_maus.blk"
"@override:model":t="pzkpfw_VIII_walross"
"@delete:commonWeapons" {}
commonWeapons {
  Weapon {
    trigger:t="gunner0"
  }
}
includeOnce "../common/extra.blk"
`);
    assert.deepEqual(
      stmts.map((s) => [s.kind, s.kind === 'include' ? `${s.once ? 'once:' : ''}${s.path}` : s.name, s.line]),
      [
        ['include', 'germ_pzkpfw_maus.blk', 2],
        ['param', '@override:model', 3],
        ['block', '@delete:commonWeapons', 4],
        ['block', 'commonWeapons', 5],
        ['include', 'once:../common/extra.blk', 10],
      ],
    );
  });

  it('gives a helpful hint when numeric values are accidentally quoted', () => {
    assert.throws(
      () => parseBlkStatements('"@override:economicRankArcade":i="18"'),
      /do not quote numeric :i values/,
    );
  });

  it('parses unquoted @ directives, triple-quoted strings, and packed hex colors', () => {
    const root = parseBlkText(`
title:t = """line 1
"quoted" line 2"""
single:t = '''it's multiline'''
tintHex:c = 0xffff8000
tintRgba:c = 255, 128, 0, 255
`);
    assert.deepEqual(findParam(root, 'title')?.value, { type: 'string', value: 'line 1\n"quoted" line 2' });
    assert.deepEqual(findParam(root, 'single')?.value, { type: 'string', value: "it's multiline" });
    assert.deepEqual(findParam(root, 'tintHex')?.value, { type: 'color', value: 0xffff8000 });
    assert.deepEqual(findParam(root, 'tintRgba')?.value, { type: 'color', value: 0xffff8000 });

    const stmts = parseBlkStatements(`
@override:ikPilot {
  @override:model:t = "pilot_japan_late_char"
  @override:count:i = 2
}
@delete:oldBlock {}
@after:a:b { rank:i = 1 }
`);
    assert.equal(stmts[0]!.kind, 'block');
    assert.equal(stmts[0]!.kind === 'block' && stmts[0]!.name, '@override:ikPilot');
    assert.equal(stmts[0]!.kind === 'block' && stmts[0]!.body[0]!.kind === 'param' && stmts[0]!.body[0]!.name, '@override:model');
    assert.equal(stmts[1]!.kind === 'block' && stmts[1]!.name, '@delete:oldBlock');
    assert.equal(stmts[2]!.kind === 'block' && stmts[2]!.name, '@after:a:b');
  });
});

describe('Dagor full directive coverage (@override-last, @delete-last, @clone, @inherit, CDK paths)', () => {
  it('supports unquoted directives, @override-last, @delete-last, native @clone, @inherit, and #/develop/gameBase/ includes', () => {
    const baseFiles: Record<string, string> = {
      'gameData/Weapons/gunBrowning50_turret_late.blk': `
caliber:r = 12.7
fireRate:i = 600
tag:t = "first"
tag:t = "middle"
tag:t = "last"
ikPilot {
  model:t = "pilot_us"
}
Weapon {
  trigger:t = "gunner0"
  ammo:i = 100
}
Weapon {
  trigger:t = "gunner1"
  ammo:i = 200
}
`,
    };
    const resolveInclude: BlkIncludeResolver = (includePath, fromPath) => {
      const target = resolvePackRelativePath(fromPath, includePath);
      const text = baseFiles[target];
      return text !== undefined ? { resolvedPath: target, content: { kind: 'text', text } } : undefined;
    };

    const compiled = compileBlkText(
      `
include "#/develop/gameBase/gameData/Weapons/gunBrowning50_turret_late.blk"

@override:ikPilot {
  @override:model:t = "pilot_japan_late_char"
}
@override-last:tag:t = "last_edited"
@delete-last:tag:t = ""
@override-last:Weapon {
  @override:ammo:i = 250
}
@clone:Weapon {
  @override:trigger:t = "gunner2"
}
@delete-last:Weapon {}
@clone:Weapon {
  @override:trigger:t = "gunner_cloned_first"
}
heavy_weapon {
  @inherit:Weapon {}
  @override:ammo:i = 500
}
`,
      {
        sourcePath: 'gamedata/units/tankmodels/custom_tank.blk',
        resolveInclude,
      },
    );

    assert.deepEqual(findParam(findBlock(compiled, 'ikPilot')!, 'model')?.value, {
      type: 'string',
      value: 'pilot_japan_late_char',
    });
    // `tag` had ["first", "middle", "last"] -> override-last -> ["first", "middle", "last_edited"] -> delete-last -> ["first", "middle"]
    assert.deepEqual(
      compiled.params.filter((p) => p.name === 'tag').map((p) => p.value),
      [
        { type: 'string', value: 'first' },
        { type: 'string', value: 'middle' },
      ],
    );
    // `Weapon` blocks: [gunner0 (100), gunner1 (250), gunner_cloned_first (100)] (since gunner2 was deleted by @delete-last)
    const weapons = compiled.blocks.filter((b) => b.name === 'Weapon');
    assert.equal(weapons.length, 3);
    assert.deepEqual(findParam(weapons[0]!, 'ammo')?.value, { type: 'int', value: 100 });
    assert.deepEqual(findParam(weapons[1]!, 'ammo')?.value, { type: 'int', value: 250 });
    assert.deepEqual(findParam(weapons[2]!, 'trigger')?.value, { type: 'string', value: 'gunner_cloned_first' });
    assert.deepEqual(findParam(weapons[2]!, 'ammo')?.value, { type: 'int', value: 100 });

    // `heavy_weapon` inherited from sibling `Weapon` (gunner0, ammo=100) and overrode ammo=500
    const heavy = findBlock(compiled, 'heavy_weapon');
    assert.ok(heavy);
    assert.deepEqual(findParam(heavy, 'trigger')?.value, { type: 'string', value: 'gunner0' });
    assert.deepEqual(findParam(heavy, 'ammo')?.value, { type: 'int', value: 500 });
  });
});

describe('applyBlkTextPatch & compileBlkText', () => {
  it('supports @override, @delete, @delete-all, @@ escape, and plain append on params', () => {
    const root = parseBlkText(`
pzkpfw_VIII_walross {
  economicRankArcade:i = 15
  economicRankArcade:i = 16
  slaveUnit:t = "a"
  slaveUnit:t = "b"
  obsolete:b = yes
  obsolete:b = no
}
`);
    applyBlkTextPatch(
      root,
      `
"@override:pzkpfw_VIII_walross" {
  "@override:economicRankArcade":i = 18
  slaveUnit:t = "c"
  "@delete:slaveUnit":t = ""
  "@delete-all:obsolete":b = no
  newReal:r = 2.5
  "@@literal:key":t = "kept"
}
`,
    );

    const tank = findBlock(root, 'pzkpfw_VIII_walross');
    assert.ok(tank);
    assert.deepEqual(
      tank.params.filter((p) => p.name === 'economicRankArcade').map((p) => p.value),
      [{ type: 'int', value: 18 }],
    );
    assert.deepEqual(
      tank.params.filter((p) => p.name === 'slaveUnit').map((p) => p.value),
      [
        { type: 'string', value: 'b' },
        { type: 'string', value: 'c' },
      ],
    );
    assert.equal(tank.params.filter((p) => p.name === 'obsolete').length, 0);
    assert.deepEqual(findParam(tank, 'newReal')?.value, { type: 'real', value: 2.5 });
    assert.deepEqual(findParam(tank, '@literal:key')?.value, { type: 'string', value: 'kept' });
  });

  it('supports @replace, @delete, @delete-all, @clone-last, @clone, indexed paths, and @after/@before', () => {
    const root = parseBlkText(`
country_usa {
  army {
    range {
      us_m2a4 { rank:i = 1 }
      us_m3_stuart { rank:i = 1 }
    }
    range {
      us_m2_medium { rank:i = 1 }
    }
  }
}
us_m2a4 {
  value:i = 0
  reqExp:i = 0
  economicRankArcade:i = 0
  weapons { gun:t = "37mm" }
}
`);
    applyBlkTextPatch(
      root,
      `
"@clone:us_m2a4->us_m2a4_mod" {
  "@override:value":i = 500
  "@override:reqExp":i = 1000
  "@override:economicRankArcade":i = 1
  "@replace:weapons" {
    gun:t = "75mm"
  }
}
"@override:country_usa" {
  "@override:army" {
    "@override:range[0]" {
      "@after:us_m2a4:us_m2a4_mod" {
        rank:i = 1
        reqAir:t = "us_m2a4"
      }
      "@before:us_m2a4:us_m2a4_before" {
        rank:i = 1
      }
    }
    "@override:range[1]" {
      "@clone-last:us_m2_medium" {
        "@override:rank":i = 2
      }
    }
  }
}
`,
    );

    const cloned = findBlock(root, 'us_m2a4_mod');
    assert.ok(cloned);
    assert.deepEqual(findParam(cloned, 'value')?.value, { type: 'int', value: 500 });
    assert.deepEqual(findParam(cloned, 'economicRankArcade')?.value, { type: 'int', value: 1 });
    assert.deepEqual(findParam(findBlock(cloned, 'weapons')!, 'gun')?.value, { type: 'string', value: '75mm' });
    // Original must remain untouched.
    assert.deepEqual(findParam(findBlock(root, 'us_m2a4')!, 'value')?.value, { type: 'int', value: 0 });

    const army = findBlock(findBlock(root, 'country_usa')!, 'army')!;
    const range0 = army.blocks[0]!;
    assert.deepEqual(
      range0.blocks.map((b) => b.name),
      ['us_m2a4_before', 'us_m2a4', 'us_m2a4_mod', 'us_m3_stuart'],
    );
    const range1 = army.blocks[1]!;
    assert.equal(range1.blocks.length, 2);
    assert.deepEqual(findParam(range1.blocks[0]!, 'rank')?.value, { type: 'int', value: 1 });
    assert.deepEqual(findParam(range1.blocks[1]!, 'rank')?.value, { type: 'int', value: 2 });
  });

  it('compiles standalone BLK with include, includeOnce, @override, @delete, and replacement block in order', () => {
    const files: Record<string, string> = {
      'gamedata/units/tankmodels/germ_pzkpfw_maus.blk': `
model:t = "pzkpfw_VIII_maus"
maxFwdSpeed:r = 20.0
commonWeapons {
  Weapon { blk:t = "128mm" }
}
`,
      'gamedata/units/common/smoke.blk': `
hasSmoke:b = yes
`,
    };
    const resolveInclude: BlkIncludeResolver = (includePath, fromPath) => {
      const target = resolvePackRelativePath(fromPath, includePath);
      const text = files[target];
      return text !== undefined ? { resolvedPath: target, content: { kind: 'text', text } } : undefined;
    };

    const compiled = compileBlkText(
      `
include "germ_pzkpfw_maus.blk"
includeOnce "../common/smoke.blk"
includeOnce "../common/smoke.blk"
"@override:model":t = "pzkpfw_VIII_walross"
"@delete:commonWeapons" {}
commonWeapons {
  Weapon { blk:t = "150mm" }
}
`,
      {
        sourcePath: 'gamedata/units/tankmodels/germ_pzkpfw_walross.blk',
        resolveInclude,
      },
    );

    assert.deepEqual(findParam(compiled, 'model')?.value, { type: 'string', value: 'pzkpfw_VIII_walross' });
    assert.deepEqual(findParam(compiled, 'maxFwdSpeed')?.value, { type: 'real', value: 20 });
    assert.equal(compiled.params.filter((p) => p.name === 'hasSmoke').length, 1);
    const cw = compiled.blocks.filter((b) => b.name === 'commonWeapons');
    assert.equal(cw.length, 1);
    assert.deepEqual(findParam(cw[0]!.blocks[0]!, 'blk')?.value, { type: 'string', value: '150mm' });
  });

  it('rejects unknown @ directives, non-empty @delete blocks, path traversal, and circular includes', () => {
    const root = parseBlkText('foo:i = 1');
    assert.throws(
      () => applyBlkTextPatch(root, '"@overide:foo":i = 2'),
      (err) => err instanceof BlkPatchError && /unknown or invalid parameter directive/.test(err.message),
    );
    assert.throws(
      () => applyBlkTextPatch(root, '"@delete:bar" { x:i = 1 }'),
      (err) => err instanceof BlkPatchError && /block body must be empty/.test(err.message),
    );
    assert.throws(
      () => resolvePackRelativePath('config/wpcost.blk', '../../escape.blk'),
      (err) => err instanceof BlkPatchError && /escapes archive root/.test(err.message),
    );

    const cyclic: Record<string, string> = {
      'a.blk': 'include "b.blk"',
      'b.blk': 'include "a.blk"',
    };
    assert.throws(
      () =>
        compileBlkText('include "a.blk"', {
          sourcePath: 'root.blk',
          resolveInclude: (p, from) => {
            const target = resolvePackRelativePath(from, p);
            return cyclic[target] ? { resolvedPath: target, content: { kind: 'text', text: cyclic[target]! } } : undefined;
          },
        }),
      (err) => err instanceof BlkPatchError && /circular include detected/.test(err.message),
    );
  });

  it('discovers .patch.blk and rejects dual formats for the same target within one mod', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wto-discovery-blk-'));
    try {
      const modValid = join(tempRoot, 'valid');
      mkdirSync(join(modValid, 'client', 'packs', 'char.vromfs.bin', 'config'), { recursive: true });
      writeFileSync(
        join(modValid, 'mod.jsonc'),
        JSON.stringify({ format: 1, id: 'test.valid', name: 'Valid', version: '0.1.0', author: 'T', api_version: '0.1-experimental' }),
      );
      writeFileSync(join(modValid, 'client', 'packs', 'char.vromfs.bin', 'config', 'wpcost.blk.patch.blk'), '');
      writeFileSync(join(modValid, 'client', 'config-blk.patch.blk'), '');

      const modDualPack = join(tempRoot, 'dual-pack');
      mkdirSync(join(modDualPack, 'client', 'packs', 'char.vromfs.bin', 'config'), { recursive: true });
      writeFileSync(
        join(modDualPack, 'mod.jsonc'),
        JSON.stringify({ format: 1, id: 'test.dual-pack', name: 'Dual', version: '0.1.0', author: 'T', api_version: '0.1-experimental' }),
      );
      writeFileSync(join(modDualPack, 'client', 'packs', 'char.vromfs.bin', 'config', 'wpcost.blk.patch.blk'), '');
      writeFileSync(join(modDualPack, 'client', 'packs', 'char.vromfs.bin', 'config', 'wpcost.blk.patch.jsonc'), '{"ops":[]}');

      const modDualConfig = join(tempRoot, 'dual-config');
      mkdirSync(join(modDualConfig, 'client'), { recursive: true });
      writeFileSync(
        join(modDualConfig, 'mod.jsonc'),
        JSON.stringify({ format: 1, id: 'test.dual-config', name: 'DualCfg', version: '0.1.0', author: 'T', api_version: '0.1-experimental' }),
      );
      writeFileSync(join(modDualConfig, 'client', 'config-blk.patch.blk'), '');
      writeFileSync(join(modDualConfig, 'client', 'config-blk.patch.jsonc'), '{"ops":[]}');

      const res = discoverMods(tempRoot);
      assert.equal(res.mods.length, 1);
      assert.equal(res.mods[0]!.content.configBlkPatch, 'client/config-blk.patch.blk');
      assert.equal(res.mods[0]!.content.packOperations[0]!.action, 'blk-patch');
      assert.equal(res.mods[0]!.content.packOperations[0]!.targetPath, 'config/wpcost.blk');
      assert.equal(res.errors.length, 2);
      assert.ok(res.errors.every((e) => /choose one format/.test(e.reason)));
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
