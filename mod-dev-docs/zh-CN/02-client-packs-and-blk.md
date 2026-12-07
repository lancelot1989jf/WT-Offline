# 02 · 客户端数据包与 BLK 增量补丁

绝大多数《战争雷霆》数据模组（调整载具性能、炮弹穿深、导弹机动、科技树排布、银狮/研发点价格、分房权重、本地化译名、载具图标）都落在游戏的 `.vromfs.bin` 数据包中。本章讲解如何以**完全可叠加、多模组互不顶掉**的方式修改这些数据包，并在章末带你从零克隆出一辆能在美系科技树看到并直接试驾的独立新坦克。

---

## 1. 先懂概念：什么是 BLK？它为什么和 JSON 不一样？

Dagor 引擎使用自研的 **BLK（DataBlock）** 格式存储几乎所有游戏配置（在数据包内编译为紧凑二进制，解包后可读为文本 `.blk`）。初看很像 JSON，但它有三个关键差异：

1. **每个参数都带显式静态类型后缀**：例如 `:i`（32 位整数）、`:r`（单精度浮点）、`:t`（字符串）、`:b`（布尔 `yes`/`no`）；把 `:r` 误写成 `:i` 会导致引擎读不到小数参数；
2. **同一个块内允许出现多个同名参数**：例如 `slaveUnit:t="launcher_a"` 下面紧跟第二行 `slaveUnit:t="launcher_b"`（如果直接转成普通 JSON 对象，前一行就会被后一行覆盖丢失！）；
3. **同一个父块下允许并列多个同名子块**：最典型的就是科技树 `shop.blk`，每个陆军/空军分支下并列着好几个同名的 `range { ... }` 子块。

对比下面这段 8 行原版文本 `.blk`（节选自 `wpcost.blk` 的 `us_m2a4`）与对应的 `.blk.patch.blk` 增量补丁，你立刻就能看懂两者的对应关系：

```blk
// 原版可读文本 BLK（char.vromfs.bin -> config/wpcost.blk 节选）
us_m2a4 {
  value:i = 0
  rank:i = 1
  economicRankHistorical:i = 0
  rewardMulHistorical:r = 0.1
  country:t = "country_usa"
  unitClass:t = "exp_tank"
}
```

```blk
// 对应的增量补丁（推荐格式）：client/packs/char.vromfs.bin/config/wpcost.blk.patch.blk
// 只修改 us_m2a4 的历史模式收益倍率，不会影响其他模组对别的字段或载具的改动
"@override:us_m2a4" {
  "@override:rewardMulHistorical":r = 1.2
}
```

---

## 2. 支持叠加的 8 个客户端数据包

把文件按目标包路径放进 `client/packs/<包路径>/` 下即可：

| 目标目录名 | 常见内容 | 备份方式 |
| --- | --- | --- |
| `client/packs/char.vromfs.bin/` | `config/shop.blk`（科技树）、`config/wpcost.blk`（经济/权重/改装件）、`config/unittags.blk`、`config/items.blk`、`config/modifications.blk` | 常驻备份 |
| `client/packs/aces.vromfs.bin/` | `gamedata/units/.../*.blk`（载具模型/DM/炮塔）、`gamedata/flightmodels/...`（气动）、`gamedata/weapons/...`（武器/炮弹/导弹）、`config/settings.blk` | 常驻备份 |
| `client/packs/gui.vromfs.bin/` | 新增独立 `.nut` 脚本、`.tpl` 模板、`.css` 样式（修改已有脚本/样式请看第 04 章 `gui-patches`） | 常驻备份 |
| `client/packs/lang.vromfs.bin/` | `lang/units.csv`、`lang/menu.csv`、`lang/units_weaponry.csv` 等本地化表 | 按需自动备份，关闭还原 |
| `client/packs/mis.vromfs.bin/` | `gamedata/missions/.../*.blk` 联机/自定义任务 | 按需自动备份，关闭还原 |
| `client/packs/game.vromfs.bin/` | `danetlibs/...`、`game/...` 脚本与配置 | 按需自动备份，关闭还原 |
| `client/packs/ui/atlases.vromfs.bin/` | `gameuiskin/<全小写载具id>_ico.svg`（科技树与本地商城剪影图标）、`units/<全小写载具id>.ddsx`（默认乘员栏 DXT5 缩略图） | 按需自动备份，关闭还原 |
| `client/packs/ui/images.vromfs.bin/` | `images/*.png` / `.avif` / `.ddsx`（自定义界面图，或配合 `wpcost.blk` 的 `customImage:t="!ui/images/..."` / `customTooltipImage:t="!ui/images/..."` 直接使用 `.png`；注意 UI 不支持普通 `.dds`） | 按需自动备份，关闭还原 |

> **自动联动服务端**：本地服务器在启动时直接读取叠加后的 `.vromfs.bin`。因此你通过补丁往 `shop.blk` / `wpcost.blk` 新增或修改载具后，服务端会自动识别新车价格、前置科技树、研发点、改装件、分房权重、AI 机器人池与礼包 GUID，无需手工同步两遍。

---

## 3. 包内文件的 3 种处理模式（按后缀自动识别）

构建器根据你在 `client/packs/<包>/` 下放置的文件名自动决定处理方式：

1. **`<原路径>.patch.blk`（推荐）或 `<原路径>.patch.jsonc` → BLK 增量补丁**：解析目标 `.blk` 为保留完整类型的内存树，按顺序应用补丁并重新编码为自包含二进制 BLK 写回。不同模组可对同一目标混用 `.patch.blk` 与 `.patch.jsonc` 并按加载顺序叠加；单个模组内对同一目标请二选一；
2. **`<原路径>.patch.csv` → CSV 本地化增量合并**：按第 1 列词条键合并进目标 `.csv`（已有键只更新你填写的语言列，新键追加到表尾）；
3. **其余文件（如 `us_m2a4_mod_demo.blk`、`us_m2a4_mod_demo_ico.svg`）→ 新增或替换文件**：
   - 如果路径以 `.blk` 结尾且你的源文件是**可读文本 BLK**，构建器会自动展开其中的 `include` / `includeOnce` 与 `@override:` / `@delete:` 等 Dagor 指令，并编译为游戏引擎所需的**二进制 BLK** 写进包内；
   - 如果已经是二进制 BLK，或是 `.svg` / `.ddsx` / `.nut` / `.tpl` / `.css`，则原样写入包内。

---

## 4. BLK 增量补丁完整手册

构建器同时支持两套 BLK 增量补丁格式：
- **`*.blk.patch.blk`（首选推荐）**：Dagor 原生 BLK 语法，直接支持粘贴原版 BLK 子块、`include` 继承与 `@override:` / `@delete:` / `@clone:` 指令，写法最紧凑；
- **`*.blk.patch.jsonc`（向后兼容 / 脚本生成）**：结构化 JSONC 操作列表，适合自动化脚本生成与已有旧模组兼容。

### 4.1 Dagor 风格 BLK 增量补丁（`*.blk.patch.blk`）与 `include` 编译

所有语句**严格按源码从上到下顺序执行**，且在 `*.blk.patch.blk` 与新增文本 `.blk` 中**语义完全统一**（无前缀永远表示新增/追加，修改已有项显式使用 `@` 指令）。

#### ① 文件引入指令（`include` / `includeOnce`）

| 语法 | 作用 |
| --- | --- |
| `include "germ_pzkpfw_maus.blk"` | 在当前块位置读取并展开目标 `.blk`（相对当前文件在 pack 内的目录；也支持 `../`、包根路径 `/gamedata/...`、`#/gamedata/...` 及战雷 CDK 路径 `#/develop/gameBase/...`）。 |
| `includeOnce "../common/smoke.blk"` | 同 `include`，但在同一次编译链路中同一文件只展开一次。 |

- `include` 会直接查找当前 pack 内存档案（包含原版文件与前置模组修改后的结果）以及同模组内其他待写入 `.blk` 文件，且自动检测循环引用；
- 所有 `@` 指令同时支持**带引号**（`"@override:model":t = "..."`）和**不带引号**（`@override:model:t = "..."`、`@override:ikPilot { ... }`）两种战雷原生写法；
- 非常适合基于原版载具派生新车，无需复制几千行原版 `.blk`：

```blk
// client/packs/aces.vromfs.bin/gamedata/units/tankmodels/germ_pzkpfw_walross.blk
include "germ_pzkpfw_maus.blk"
"@override:model":t = "pzkpfw_VIII_walross"
"@delete:commonWeapons" {}
commonWeapons {
  // 直接粘贴新的武器块即可
}
```

#### ② 参数（Param）指令

| 语法 | 作用 | 说明 |
| --- | --- | --- |
| `slaveUnit:t = "extra"` | **追加参数** | 保留已有同名参数，适合可重复键 |
| `"@override:economicRankArcade":i = 18` | **覆盖/设值** | 存在则覆盖首个并去重，不存在则新增（注意数值 `:i` / `:r` 不要加引号） |
| `"@override-last:slaveUnit":t = "new"` | **覆盖末项** | 只替换最后一个同名参数，不动前面同名项（不存在则追加） |
| `"@delete:showOnlyWhenBought":b = no` | **删除首个**同名参数 | 占位类型/值会被忽略，不存在则静默跳过 |
| `"@delete-last:slaveUnit":t = ""` | **删除末项**同名参数 | 只删最后一个同名参数 |
| `"@delete-all:slaveUnit":t = ""` | **删除全部**同名参数 | 清空当前块内全部同名参数 |

#### ③ 子块（Block）指令

| 语法 | 作用 | 说明 |
| --- | --- | --- |
| `Weapon { ... }` | **新增子块** | 追加同名子块（不会覆盖已有同名块） |
| `"@override:us_m2a4" { ... }` | **进入已有块修改** | 支持 `name[index]`（如 `"@override:range[0]"`）；不带索引且块不存在时自动新建 |
| `"@override-last:Weapon" { ... }` | **进入末个同名块修改** | 修改最后一个同名子块（不存在则新建） |
| `"@replace:commonWeapons" { ... }` | **原地整块替换** | 原地替换为全新子块（保持原本排序位置）；支持 `name[index]` |
| `"@delete:commonWeapons" {}` | **删除首个**匹配子块 | 支持 `name[index]`；花括号必须为空 |
| `"@delete-last:Weapon" {}` | **删除末个**同名子块 | 只删最后一个同名子块；花括号必须为空 |
| `"@delete-all:Weapon" {}` | **删除全部**同名子块 | 清空全部同名子块；花括号必须为空 |
| `"@clone:Weapon" { ... }` / `"@clone-last:Weapon" { ... }` | **同名克隆** | 深拷贝首个/末个同名子块并追加，在花括号内微调 |
| `"@clone:us_m2a4->us_m2a4_mod" { ... }` | **改名克隆** | 深拷贝源块（支持 `a/b/src` 相对路径与 `/root/src` 根路径）为新名（若目标已存在则原地替换），并在花括号内微调 |
| `"@inherit:base_weapon" {}` | **块内继承** | 将同级或根级模板块的内容拷入当前块（花括号内可继续写覆写语句） |
| `"@after:<锚点>:<新块名>" { ... }` / `"@before:<锚点>:<新块名>" { ... }` | **科技树锚点插队** | 插在指定兄弟块之后/之前（锚点支持 `name[index]`；也可写 `"@after:us_m2a4:@clone:us_m2a4->new_tank"`） |

> **拼写保护与转义**：任何未注册的 `"@xxx:..."` 前缀都会直接报带行号的错误（防止拼错指令被静默写入二进制）；若极少数情况需要字面量以 `@` 开头，可用 `@@` 转义为单个 `@`。

---

### 4.2 JSONC 结构化增量补丁（`*.blk.patch.jsonc`，兼容与脚本生成格式）

#### 基本格式与路径寻址

```jsonc
{
  "ops": [
    // 按顺序执行的操作列表
  ]
}
```

- `path` 是从 BLK 根节点出发的子块名数组，例如 `["country_usa", "army", "range[0]"]`；
- 同名并列子块（如 `shop.blk` 里连续多个 `range` 块）可以用 **`名称[索引]`**（0 起始）精确定位；不写索引默认命中第 0 个同名子块；
- `[]` 表示当前文档根节点本身。

#### 全部 7 种操作（`op`）

#### ① `setParam`：设置参数（存在则覆盖并去重同名项，不存在则新增）

修改已有块上的单个字段时，**永远优先用 `setParam`**：

```jsonc
{
  "op": "setParam",
  "path": ["us_m2a4"],
  "name": "rewardMulHistorical",
  "value": { "type": "real", "value": 1.2 },
  "createBlocks": false // 可选，默认 false；设为 true 时自动补建缺失路径子块
}
```

#### ② `addParam`：追加同名参数（不删除已有同名项，适合 `slaveUnit`、`folder`、`aircraftGift` 等可重复键）

```jsonc
{
  "op": "addParam",
  "path": ["country_usa", "army", "range[0]", "us_m2a4"],
  "name": "slaveUnit",
  "value": "my_extra_launcher"
}
```

#### ③ `removeParam`：删除参数（不填 `value` 删除全部同名参数；填 `value` 只删值匹配的项）

```jsonc
{
  "op": "removeParam",
  "path": ["us_m2a4"],
  "name": "showOnlyWhenBought"
}
```

#### ④ `upsertBlock`：确保路径子块存在，并向其追加 `params` 与 `blocks`

```jsonc
{
  "op": "upsertBlock",
  "path": ["country_usa", "army", "range[0]", "my_custom_tank"],
  "block": {
    "params": [
      { "name": "rank", "value": { "type": "int", "value": 8 } },
      { "name": "reqAir", "value": "us_m1a2_sep2_abrams" }
    ]
  }
}
```

> **重要行为说明（避免重复键踩坑）**：如果目标路径的块**原本不存在**，`upsertBlock` 会自动创建它并写入 `block.params` 和 `block.blocks`；但如果目标块**已经存在**，`upsertBlock` 会把传入的 `params`（通过 `appendParam`）和 `blocks` **直接追加到块末尾，而不会覆盖已有同名参数**！因此：新建子块或有意追加多值字段时可用 `upsertBlock`；**若要覆盖已有块上的某个参数值，请务必使用 `setParam`**。

#### ⑤ `addBlock`：在父块下新增一个子块（支持 `before` / `after` 指定锚点位置）

```jsonc
{
  "op": "addBlock",
  "path": ["country_usa", "army", "range[0]"],
  "name": "my_custom_tank",
  "after": "us_m3a1_stuart",
  "block": {
    "params": [
      { "name": "rank", "value": { "type": "int", "value": 1 } },
      { "name": "reqAir", "value": "us_m2a4" }
    ]
  }
}
```

#### ⑥ `removeBlock`：删除指定路径的子块

```jsonc
{
  "op": "removeBlock",
  "path": ["country_usa", "army", "range[0]", "some_vehicle"]
}
```

#### ⑦ `cloneBlock`：深拷贝同文档里的已有块为新名称并嵌套 `ops` 微调（衍生新车神器！）

在 `wpcost.blk` 和 `unittags.blk` 里，一辆载具包含几十个维修/乘员/改装件/武器预设子块。用 `cloneBlock` 可以一键完整克隆原版原型车，再用嵌套 `ops` 只改差异字段：

```jsonc
{
  "op": "cloneBlock",
  "from": ["us_m1a2_sep2_abrams"],
  "toParent": [],
  "newName": "us_m1a2_mod_example",
  "replaceExisting": true,
  "ops": [
    { "op": "setParam", "path": [], "name": "value", "value": { "type": "int", "value": 10000 } },
    { "op": "setParam", "path": [], "name": "reqExp", "value": { "type": "int", "value": 50000 } },
    { "op": "setParam", "path": [], "name": "economicRankHistorical", "value": { "type": "int", "value": 34 } }
  ]
}
```

> 注意：`cloneBlock` 内部的嵌套 `ops` 是以**刚克隆出来的新块为根节点**运行的，所以修改新块自身顶层参数时 `path` 写 `[]`。

### 4.3 全部 13 种 BLK 数据类型写法

直接写 JSON 原始值时，构建器会优先沿用目标块已有同名字段的 BLK 类型（若无同名字段：字符串 → `string`，布尔 → `bool`，整数 → `int`，含小数 → `real`）。为确保万无一失（尤其是把浮点字段设为 `2.0` 时 JSON 解析为整数 `2`），推荐显式写成 `{ "type": "<类型>", "value": <值> }`：

| `type` | BLK 文本后缀 | `value` 示例与说明 |
| --- | --- | --- |
| `string` | `:t` | `"us_m2a4"` |
| `int` | `:i` | `120`（32 位有符号整数） |
| `real` | `:r` | `1.5`（即使写 `2`，也会严格按 32 位浮点 `:r` 编码） |
| `bool` | `:b` | `true` / `false`（对应文本 BLK 的 `yes` / `no`） |
| `int64` | `:i64` | `"133700000000000000"` 或整数（64 位整数） |
| `point2` | `:p2` | `[1.0, 2.5]`（2 个浮点数） |
| `point3` | `:p3` | `[0.0, 1.5, -2.0]`（3 个浮点数） |
| `point4` | `:p4` | `[0.0, 1.0, 0.0, 1.0]`（4 个浮点数） |
| `ipoint2` | `:ip2` | `[10, 20]`（2 个整数） |
| `ipoint3` | `:ip3` | `[1, 2, 3]`（3 个整数） |
| `ipoint4` | `:ip4` | `[0, 1, 2, 3]`（4 个整数） |
| `color` | `:c` | `[255, 128, 0, 255]`（`[r, g, b, a]`）或无符号打包整数 `0xAARRGGBB` |
| `matrix` | `:m` | 12 个浮点数的数组（4 行 × 3 列变换矩阵） |

---

## 5. 分房权重（BR）与内部 `mrank`（`economicRank*`）换算表

新手打开 `wpcost.blk` 最常困惑的一点是：**为什么里面找不到 `11.7` 或 `12.7` 这样的分房权重数字？**

在战雷内部，面板显示的 **分房权重（Battle Rating, BR）** 存储为从 `0` 开始的非负整数 **`mrank`**（字段名为 `economicRank*`），**每 3 级整数对应 `1.0` 权重**，小数位按 `.0` → `.3` → `.7` 循环：

- **正向换算公式（`mrank` → 面板 BR）**：`BR = 1.0 + Math.floor(mrank / 3) + [0, 0.3, 0.7][mrank % 3]`
- **反向换算口诀（面板 BR → `mrank`）**：`(整数部分 - 1) × 3`，再加小数档位（`.0` 加 `0`，`.3` 加 `1`，`.7` 加 `2`）。例如 `11.7` → `(11 - 1) × 3 + 2 = 32`！

### 5.1 完整 `mrank` ↔ 面板 BR 速查表

| `mrank` | 面板 BR | `mrank` | 面板 BR | `mrank` | 面板 BR | `mrank` | 面板 BR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0` | **1.0** | `10` | **4.3** | `20` | **7.7** | `30` | **11.0** |
| `1` | **1.3** | `11` | **4.7** | `21` | **8.0** | `31` | **11.3** |
| `2` | **1.7** | `12` | **5.0** | `22` | **8.3** | `32` | **11.7** |
| `3` | **2.0** | `13` | **5.3** | `23` | **8.7** | `33` | **12.0** |
| `4` | **2.3** | `14` | **5.7** | `24` | **9.0** | `34` | **12.3** |
| `5` | **2.7** | `15` | **6.0** | `25` | **9.3** | `35` | **12.7** |
| `6` | **3.0** | `16` | **6.3** | `26` | **9.7** | `36` | **13.0** |
| `7` | **3.3** | `17` | **6.7** | `27` | **10.0** | `37` | **13.3** |
| `8` | **3.7** | `18` | **7.0** | `28` | **10.3** | `38` | **13.7** |
| `9` | **4.0** | `19` | **7.3** | `29` | **10.7** | `39` | **14.0** |

### 5.2 `wpcost.blk` 模式后缀与科技树等级 `rank` 的区别

战雷沿用了远古内测时期的模式英文名，千万不要把**科技树大等级 `rank`** 和**分房权重 `economicRank*`** 搞混：

| 字段名 | 取值范围 | 真实含义 |
| --- | --- | --- |
| `rank` | `1` .. `8` | **科技树时代等级（Rank I – VIII）**：决定它在科技树第几大行、受哪一级的开线数量门槛限制，以及默认套用哪一档商店礼包价格 |
| `economicRankArcade` | `0` .. `39+` | **街机娱乐（AB, Arcade Battles）** 的分房 `mrank` |
| `economicRankHistorical` | `0` .. `39+` | **历史性能（RB, Realistic Battles）** 的默认分房 `mrank`（战雷早期将历史模式称为 *Historical Battles*） |
| `economicRankSimulation` | `0` .. `39+` | **全真模拟（SB, Simulator Battles）** 的默认分房 `mrank` |
| `economicRankTankHistorical` | `0` .. `39+` | （可选）飞机/直升机进入**陆战历史（Ground RB）**时的独立对地分房权重；不填时沿用 `economicRankHistorical` |
| `economicRankTankSimulation` | `0` .. `39+` | （可选）飞机/直升机进入**陆战全真（Ground SB）**时的独立分房权重 |

---

## 6. `shop.blk` 科技树结构与 `units.csv` 四大词条后缀详解

### 6.1 `config/shop.blk` 的四层树状结构

打开 `char.vromfs.bin` 里的 `config/shop.blk`，所有国家的科技树都遵循统一的四层结构：

```text
country_usa (或 country_germany / country_ussr / country_britain / country_japan / country_china / ...)
 └─ army (陆军) | helicopters (直升机) | aviation (空军) | ships (远洋海军) | boats (近岸海军)
     ├─ range { ... }       <-- range[0]：科技树第 1 纵列（如美系轻坦线）
     ├─ range { ... }       <-- range[1]：科技树第 2 纵列（如美系中坦线，内部含折叠组 us_sherman_group）
     ├─ range { ... }       <-- range[2]..range[4]：其余常规银狮研发纵列
     └─ range { ... }       <-- range[5]..range[6]：右侧金币车 / 礼包车 / 活动车 / 联队车独立纵列
```

编写 `shop.blk.patch.blk`（或 `.patch.jsonc`）时只需记住三条核心规则：

1. **每个 `range` 就是科技树上的一条纵向列**：因为它们都叫 `range`，在补丁 `path` 里用 `"range[0]"`、`"range[1]"`、`"range[5]"` 按从左到右（0 起始）定位；
2. **折叠文件夹（`*_group`）**：当同一格折叠了多辆同系载具时，`range` 下会放一个以 `_group` 结尾的子块（例如 `us_sherman_group`），里面再嵌套各辆具体载具子块，折叠封面标题来自 `units.csv` 的 `shop/group/<组名>`；
3. **为什么坦克和军舰的前置研发箭头也叫 `reqAir`？**
   因为《战争雷霆》最早立项时是纯空战游戏（*World of Planes*），所有载具在底层代码里都沿用了 `air` / `aircraft` 命名，因此**无论是坦克、直升机还是战列舰，指定“上一辆前置研发载具”的字段一律叫 `reqAir`**！
   - 在 `wpcost.blk` 中设置 `reqAir:t="us_m2a4"`：研发完 `us_m2a4` 才能研发本车，购买本车前须拥有 `us_m2a4`；
   - 在 `shop.blk` 的同一 `range` 列中：连续排列且未写 `reqAir` 的两辆车默认自动画纵向实线箭头；写 `reqAir:t="us_m2a4"` 会显式从 `us_m2a4` 连出箭头；而写 **`reqAir:t=""`（空字符串）则会显式断开与上方载具的箭头连接**（科技树断线处以及右侧金币/礼包列里的车都用 `reqAir:t=""`）。

### 6.2 `lang/units.csv` 的 4 个载具译名后缀与 CSV 增量合并

在 `client/packs/lang.vromfs.bin/lang/units.csv.patch.csv` 中为新载具添加译名时，每辆载具 `<id>` 共有 **4 个标准词条键**，分别对应不同界面与视距：

| 词条键格式 | 游戏内显示位置 | 示例（以 `us_m2a4_mod_demo` 为例） |
| --- | --- | --- |
| `<id>_shop` | **科技树格子、底部乘员槽位、本地网页商店卡片**上的简短名称 | `"M2A4 (Mod Demo)"` / `"M2A4（教学改型）"` |
| `<id>_0` | **资料卡顶部标题、研发完成弹窗、战后结算详单**里的完整正式全称 | `"Light Tank M2A4 (Mod Demo)"` / `"M2A4 轻型坦克（教学改型）"` |
| `<id>_1` | 战斗中**中距离 3D 视野目标标记**上显示的中等长度名称 | `"M2A4 Demo"` / `"M2A4 教学型"` |
| `<id>_2` | 战斗中**远距离目标标记 / 极简击杀播报**显示的超短型号或车种名 | `"M2A4"` / `"M2A4"` |

CSV 补丁文件写法示例（`client/packs/lang.vromfs.bin/lang/units.csv.patch.csv`）：

```csv
"<ID|readonly|noverify>";"<English>";"<Chinese>";"<HChinese>"
"us_m2a4_mod_demo_shop";"M2A4 (Mod Demo)";"M2A4（教学改型）";"M2A4（教學改型）"
"us_m2a4_mod_demo_0";"Light Tank M2A4 (Mod Demo)";"M2A4 轻型坦克（教学改型）";"M2A4 輕型坦克（教學改型）"
"us_m2a4_mod_demo_1";"M2A4 Demo";"M2A4 教学型";"M2A4 教學型"
"us_m2a4_mod_demo_2";"M2A4";"M2A4";"M2A4"
```

- 必须以分号 `;` 分隔并用双引号包裹每个字段，第 1 行写表头列名（只需列出你要填的语言列，未列出的语言列会自动保留原值或留空）；
- 如果第 1 列 ID 在原表已存在，只更新你提供的非空语言列；不存在则自动追加到表尾。

---

### 6.3 多个模组插入同一段研发线

给新载具准备好游戏定义和 `wpcost.blk` 条目，在 `mod.jsonc` 加上要插入的研发关系。例如 2.61.0.64 中，F-15C MSIP II 的前置是 F-15A。

```jsonc
"tech_tree_insertions": [
  { "vehicle": "my_fighter", "after": "f_15a", "before": "f_15c_msip2" }
]
```

- `vehicle` 是模组载具 ID。`after`、`before` 是已有的前置和后继 ID。构建器在普通补丁叠加后核对 `before` 的 `reqAir` 是否指向 `after`。从手工接线迁移时，把后继载具对 `reqAir` 的手工覆写删掉，让构建器处理这条关系。
- 锚点和新载具须为同一国家、同一兵种的常规载具，沿线大等级按顺序递增或相等。构建器可以创建 `shop.blk` 格子，也会复用你已经在同一页声明的格子。插入折叠组内的两个成员之间时，新车进入该组。跨列时，新车在后继载具所在列。
- 多个模组声明同一段时，按启动器列表从上到下接成 `A → X → Y → B`。重新排序或调整启用项后，下次构建会从原版和当前模组重新接线。找不到锚点、原连接被改写或组合成循环时，构建错误会指出模组和载具。

## 7. 修改游戏根目录 `config.blk`（`client/config-blk.patch.blk` / `.jsonc`）

如果模组需要调整游戏根目录的 `config.blk`（例如开启音效模组开关 `sound{ enable_mod:b=yes }` 或指定自定义机库 `hangarBlk:t="..."`），放一份 BLK 补丁到 `client/config-blk.patch.blk`（推荐，同样兼容 `client/config-blk.patch.jsonc`）即可：

```blk
// client/config-blk.patch.blk
"@override:sound" {
  "@override:enable_mod":b = yes
}
```

启动器会在首次修改前自动将原版 `config.blk` 备份到 `wtoffline/stock/config.blk`，关闭相关模组后自动还原。

---

## 8. 端到端完整实战：5 分钟克隆一辆可试驾独立新坦克（`us_m2a4_mod_demo`）

下面我们把前面学到的知识串成一条完整闭环：复用原版美系初始轻坦 `us_m2a4` 的外观模型，衍生出一辆极速提升到 `90 km/h`、权重 `1.3`（`mrank = 1`）、挂在美系陆军 I 级科技树 `M2A4` 旁边的独立新载具 **`us_m2a4_mod_demo`**。由于每个存档天生拥有初始车 `us_m2a4`，你进游戏就能直接在美系陆军科技树看到它并点击「试驾」！

### 8.1 模组目录结构

在全局 `mods/` 目录下新建 `demo-standalone-m2a4/`，结构如下：

```text
mods/demo-standalone-m2a4/
├─ mod.jsonc
└─ client/
   └─ packs/
      ├─ aces.vromfs.bin/
      │  └─ gamedata/units/tankmodels/
      │     └─ us_m2a4_mod_demo.blk          # ① 通过 include 继承原版 us_m2a4.blk 并调高极速
      ├─ char.vromfs.bin/
      │  └─ config/
      │     ├─ wpcost.blk.patch.blk          # ② 克隆经济、分房权重、改装件与弹药架
      │     ├─ shop.blk.patch.blk            # ③ 挂入美系陆军第 1 列 I 级科技树
      │     └─ unittags.blk.patch.blk        # ④ 克隆载具分类标签与试车场配置
      └─ lang.vromfs.bin/
         └─ lang/
            └─ units.csv.patch.csv           # ⑤ 注册 _shop / _0 / _1 / _2 中英文名称
```

### 8.2 各文件完整内容

#### 清单 `mod.jsonc`

```jsonc
{
  "format": 1,
  "id": "demo.standalone-m2a4",
  "name": {
    "zh-CN": "独立衍生载具示例：M2A4 教学改型",
    "en": "Standalone Vehicle Demo: M2A4 Mod Demo"
  },
  "version": "0.1.0",
  "author": "YourName",
  "description": {
    "zh-CN": "克隆原版 us_m2a4 新增一辆独立可研发、可试驾的 90km/h 高速轻坦。",
    "en": "Clones stock us_m2a4 into a playable 90 km/h standalone tank in the US Rank I tree."
  },
  "api_version": "0.1-experimental",
  "game_versions": ["2.61.0.*"]
}
```

#### ① 载具实体参数 `client/packs/aces.vromfs.bin/gamedata/units/tankmodels/us_m2a4_mod_demo.blk`

直接用 `include "us_m2a4.blk"` 继承原版 `aces.vromfs.bin` 中的同目录 `us_m2a4.blk`（无需手工解包复制几千行原版文件），只用 `@override:` 调高最大前进速度和加速（构建时会自动展开并编译为二进制 `.blk`）：

```blk
include "us_m2a4.blk"
"@override:maxFwdSpeed":r = 90.0
"@override:maxRevSpeed":r = 25.0
"@override:maxAccel":r = 12.0
```

#### ② 经济与权重补丁 `client/packs/char.vromfs.bin/config/wpcost.blk.patch.blk`

用 `@clone:` 一键复制 `us_m2a4`（自动继承全部武器、弹种、改装件与备用车配置），并把研发前提设为 `us_m2a4`、研发点设为 `1000`、银狮价格设为 `500`、三模式分房权重设为 `1`（即面板 **1.3**）：

```blk
"@clone:us_m2a4->us_m2a4_mod_demo" {
  "@override:reqAir":t = "us_m2a4"
  "@override:reqExp":i = 1000
  "@override:value":i = 500
  "@override:economicRank":i = 1
  "@override:economicRankArcade":i = 1
  "@override:economicRankHistorical":i = 1
  "@override:economicRankSimulation":i = 1
}
```

#### ③ 科技树位置补丁 `client/packs/char.vromfs.bin/config/shop.blk.patch.blk`

在 `country_usa -> army -> range[0]` 的 I 级段末尾（`us_m3a1_stuart` 之后、`us_m5a1_stuart` 断线之前）插入新车块，并显式声明 `reqAir:t = "us_m2a4"`，游戏就会在不打断原有斯图亚特研发线的前提下，从 `M2A4` 连出一条侧支研发箭头指向你的新车：

```blk
"@override:country_usa" {
  "@override:army" {
    "@override:range[0]" {
      "@after:us_m3a1_stuart:us_m2a4_mod_demo" {
        rank:i = 1
        reqAir:t = "us_m2a4"
      }
    }
  }
}
```

#### ④ 载具标签与试驾场补丁 `client/packs/char.vromfs.bin/config/unittags.blk.patch.blk`

同样用 `@clone:` 从 `us_m2a4` 克隆出 `type:t="tank"`、机库车位 `hangar_place:t="tank"`、陆战试车场 `testFlight` 与轻坦标签：

```blk
"@clone:us_m2a4->us_m2a4_mod_demo" {}
```

#### ⑤ 多语言名称补丁 `client/packs/lang.vromfs.bin/lang/units.csv.patch.csv`

直接复用上面第 6.2 节的 4 行 CSV 内容即可。保存后在启动器勾选启用模组并启动游戏，切到美国陆军科技树 I 级，就能看到 **M2A4（教学改型）** 并立刻右键「试驾」体验 90 km/h 飙车！
