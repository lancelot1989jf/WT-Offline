# 01 · 快速入门与清单规范

> **适用版本**：`format: 1` · `api_version: "0.1-experimental"`（实验期接口，随本体开发可能调整）

## 1. 核心思路：添加式叠加架构

WTOffline 采用**添加式、按加载顺序逐层叠加**的模组架构。模组通过增量补丁与新增文件作用于客户端与服务端，**不支持直接整包替换原版 `.vromfs.bin` 归档文件**：

1. 启动游戏前，启动器从纯净原版备份（`<游戏副本>/wtoffline/stock/`）出发，先应用离线版核心补丁，再按玩家在「模组」页排好的顺序，依次叠加所有已启用模组的客户端补丁与新增文件；
2. 大体积 3D 模型和贴图包通过 **Windows NTFS 目录联接点（Junction）** 跨盘零拷贝挂载；
3. 本地服务器启动时自动读取叠加后的客户端数据包，再按同一顺序合并各模组的 `server/tuning/*.jsonc` 并加载 `server/index.ts` 脚本；
4. 关掉模组或切换预设时，启动器自动拆除联接点并从 `wtoffline/stock/` 还原原版文件，不破坏客户端本体。

- **全局模组仓库**：默认位于 `%APPDATA%\WTOffline Launcher\mods`（可在启动器「模组 › 预设与仓库」修改到任意硬盘）。
- **首次启动自带 3 个官方模板**：启动器首次初始化全局 `mods/` 目录时，会自动放入 **`example-vehicle-tweak`**（零代码改车与译名）、**`example-server-script`**（服务端 TS 脚本最小示例）和 **`official-map-selector`**（原生 DaGui 弹窗 + 服务端选图全栈模组）三个现成模组（默认未勾选）。点击「模组 › 打开模组目录」即可直接阅读源码或复制改造！
- **每客户端独立配置**：模组开关、加载顺序和命名预设分别保存在各自客户端的数据目录 `<数据目录>/mods-config.json` 中。

---

## 2. 前置准备：如何解包与查阅原版游戏数据

在动手改载具属性、挂科技树或写界面补丁之前，你需要先知道原版游戏里的内部载具 ID（例如美系初始轻坦 M2A4 的内部 ID 是 `us_m2a4`，M1A2 SEP V2 是 `us_m1a2_sep2_abrams`）以及原版文件的目录结构。

### 2.1 原版核心归档文件在哪里？

在你的《战争雷霆》客户端目录（以及离线副本目录）下，核心数据存放在以下 `.vromfs.bin` 虚拟文件系统包中：

| 原版包路径（相对于客户端根目录） | 里面的核心内容 |
| --- | --- |
| `char.vromfs.bin` | 科技树排布（`config/shop.blk`）、载具价格/研发点/权重/改装件（`config/wpcost.blk`）、载具分类标签（`config/unittags.blk`）、道具与解锁配置 |
| `aces.vromfs.bin` | 坦克模型与装甲参数（`gamedata/units/tankmodels/*.blk`）、飞机气动（`gamedata/flightmodels/*.blk`）、舰船、炮弹与导弹参数（`gamedata/weapons/...`） |
| `gui.vromfs.bin` | 客户端全部界面逻辑脚本（`scripts/**/*.nut`）、界面模板（`gui/**/*.tpl`）与样式表（`gui/**/*.css`） |
| `lang.vromfs.bin` | 多语言本地化词条表（`lang/units.csv` 载具名、`lang/menu.csv` 界面文本、`lang/units_weaponry.csv` 武器弹药名） |
| `ui/atlases.vromfs.bin` | 科技树与商店使用的载具剪影图标（`gameuiskin/<载具id>_ico.svg`） |
| `ui/images.vromfs.bin` | 资料卡与乘员槽位载具大图（`units/<载具id>.ddsx`） |

> **备份目录说明**：`<游戏副本>/wtoffline/stock/` 是启动器用来重建和还原纯净客户端的原版备份目录，请按只读方式对待，不要手动修改或覆盖其中的文件，以免影响关闭模组后的自动还原。所有模组改动都放在 `mods/<你的模组>/` 下即可。

### 2.2 查阅与解包原版数据的方法

你可以根据自己的习惯，直接从本机原版客户端查阅 `.blk`、`.csv` 和 `.nut` 文件：

1. **使用社区解包工具在本地查阅**：
   将客户端里的 `char.vromfs.bin`、`aces.vromfs.bin`、`gui.vromfs.bin` 等归档复制到单独的临时工作文件夹（不要在游戏目录原地解包），使用常见的 `.vromfs.bin` / `.blk` 社区解包工具提取目录并将二进制 `.blk` 转为可读文本，即可查找任意载具的内部 ID、科技树路径和字段名。
2. **用 WTOffline 仓库自带库直接读取（适合拉取了源码仓库的开发者）**：
   如果你在本地克隆了 WTOffline 仓库，可以直接在仓库根目录用 Node 24 调用内置的 `@wto/vromfs` 与 `@wto/blk` 读取任意原版包内的二进制 `.blk` 并打印为标准文本 BLK：

```js
import { readFileSync } from 'node:fs';
import { getFile, NAME_MAP_PATH, readArchive } from './packages/vromfs/src/index.ts';
import { decodeBlk, formatBlkText, parseSharedNameMap } from './packages/blk/src/index.ts';
const ar = readArchive(readFileSync('C:/WarThunder/char.vromfs.bin'));
const dict = [...ar.files.entries()].find(([k]) => k.endsWith('.dict'))?.[1];
console.log(formatBlkText(decodeBlk(getFile(ar, 'config/wpcost.blk'), { names: ar.files.has(NAME_MAP_PATH) ? parseSharedNameMap(getFile(ar, NAME_MAP_PATH), dict).names : [], dictionary: dict })));
```

---

## 3. 5 分钟做出你的第一个模组

1. 在启动器里打开 **「模组 › 打开模组目录」**（你会看到里面已经有 3 个官方示例模组可供参考）；
2. 在里面新建文件夹 `my-first-mod`；
3. 创建清单文件 `my-first-mod/mod.jsonc`：

```jsonc
{
  "format": 1,
  "id": "demo.my-first-mod",
  "name": {
    "zh-CN": "我的第一个模组",
    "en": "My First Mod"
  },
  "version": "0.1.0",
  "author": "YourName",
  "description": {
    "zh-CN": "把对局银狮和研发点倍率调整为 2 倍。",
    "en": "Doubles Silver Lions and Research Points battle rewards."
  },
  "api_version": "0.1-experimental",
  "game_versions": ["2.61.0.*"]
}
```

4. 创建 `my-first-mod/server/tuning/battle.jsonc`：

```jsonc
{
  "rewardMultiplierSilverLions": 2.0,
  "rewardMultiplierResearchPoints": 2.0
}
```

5. 切回启动器窗口（页面获得焦点时会自动刷新，也可点击「刷新」），勾选启用你的模组并点击「启动游戏」即可生效。

---

## 4. 完整标准目录结构

按需创建你实际用到的子目录，未用到的部分完全不必建立：

```text
<mod-folder>/
├─ mod.jsonc                          # 必需：模组清单
├─ server/                            # 可选：服务端部分
│  ├─ tuning/                         #   可调数值增量覆盖（*.jsonc）
│  └─ index.ts (或 index.mjs / .js)   #   服务端脚本入口（默认自动探测）
└─ client/                            # 可选：客户端部分
   ├─ packs/                          #   .vromfs.bin 数据包增量叠加
   │  ├─ char.vromfs.bin/
   │  ├─ aces.vromfs.bin/
   │  ├─ gui.vromfs.bin/
   │  ├─ lang.vromfs.bin/
   │  ├─ mis.vromfs.bin/
   │  ├─ game.vromfs.bin/
   │  ├─ ui/atlases.vromfs.bin/
   │  └─ ui/images.vromfs.bin/
   ├─ addon/                          #   3D 模型与贴图扩展包（res/*.grp, res/*.dxp.bin）
   ├─ gui-patches/                    #   GUI 脚本/模板/样式增量补丁（与本体 patches/gui 同格式）
   ├─ exe-patches/                    #   声明式 exe 补丁（与本体 patches/exe 同格式）
   ├─ files/                          #   可选：大型整合包附带的配套涂装/瞄具/音效/任务
   └─ config-blk.patch.blk            #   可选：游戏根目录 config.blk 的增量补丁（也兼容 .patch.jsonc）
```

---

## 5. `mod.jsonc` 全字段参考

清单元数据解析采用**严格白名单校验**，写错字段名或出现未定义字段会被直接拒绝，并在启动器报错区显示具体原因。

| 字段 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `format` | 是 | `1` | 清单格式版本号，目前固定为整数 `1` |
| `id` | 是 | `string` | 全局唯一模组 ID，匹配 `/^[a-z0-9][a-z0-9._-]{0,63}$/`（仅小写字母、数字、`.`、`_`、`-`，首字符须为字母或数字，最长 64 位；推荐 `<作者>.<模组名>`） |
| `name` | 是 | `string \| { [lang]: string }` | 展示名称，支持单字符串或按语言代码映射（如 `zh-CN`、`en`） |
| `version` | 是 | `string` | 模组版本号（推荐语义化版本，如 `0.1.0`） |
| `author` | 是 | `string` | 作者或制作组名称 |
| `description` | 否 | `string \| { [lang]: string }` | 模组简介，支持单字符串或多语言对象 |
| `api_version` | 是 | `string` | 目标接口标识，当前固定填 `"0.1-experimental"` |
| `game_versions` | 否 | `string[]` | 声明适配的游戏版本通配符列表（如 `["2.61.0.*"]`）；与客户端版本不符时仅发出警告，不强行阻断启动 |
| `requires` | 否 | `string[]` | 前置依赖模组 ID 列表：缺失或未启用时作为**阻塞错误**阻止启动；同时约束加载顺序（若排在前置模组上方会触发 `dependency-order` 顺序警告，并参与启动器「按依赖自动排序」） |
| `conflicts` | 否 | `string[]` | 已知互斥模组 ID 列表；同时启用时作为**阻塞错误**阻止启动 |
| `load_after` | 否 | `string[]` | 建议排在这些可选模组 ID 之后（越靠下越晚加载、优先级越高）；不强制要求对方启用，若同时启用则参与顺序提示与「按依赖自动排序」 |
| `load_before` | 否 | `string[]` | 建议排在这些可选模组 ID 之前；同样参与顺序提示与「按依赖自动排序」 |
| `tech_tree_insertions` | 否 | `{ vehicle: string, after: string, before: string }[]` | 按加载顺序把新载具插进指定的研发关系。 [写法](02-client-packs-and-blk.md#63-多个模组插入同一段研发线) |
| `server` | 否 | `{ entry?: string, tuning?: string }` | 显式覆盖服务端入口文件（相对路径，不得含 `..`）和 `tuning` 目录路径（默认自动探测 `server/index.{ts,mjs,js}` 与 `server/tuning`） |

---

## 6. 启动器自动计算的能力与风险徽标（多徽标叠加）

启动器扫描模组目录后会自动计算并展示能力徽标。**徽标是多选累加（非互斥）的**——例如同时包含数据包修改与服务端脚本的模组会同时显示 `data` 和 `script` 两个徽标，而 `official-map-selector` 会同时显示 `data`、`gui`、`script` 三个徽标：

- **数据/资源（`data`）**：包含 `server/tuning/`、`client/packs/`、`client/addon/`、`client/files/` 或 `client/config-blk.patch.blk`（/ `.patch.jsonc`）（若模组仅含清单且无 `gui`/`script`/`exe`，也默认归类显示 `data`）；
- **界面补丁（`gui`）**：包含 `client/gui-patches/`；
- **服务端脚本（`script`）**：包含可执行服务端 JS/TS 入口脚本；
- **二进制补丁（`exe`）**：包含 `client/exe-patches/`（高风险，且受离线核心隔离补丁锁保护）。

---

## 7. 排序规则与冲突检测

- **加载顺序与优先级**：列表中**从上到下依次加载；越靠下（序号越大）越晚加载、覆盖优先级越高**；
- **一键自动排序**：启动器的「按依赖自动排序」会综合全部模组的 `requires`、`load_after` 与 `load_before` 进行拓扑排序；
- **叠加合并**（提示 `info`）：两个模组对同一个 BLK / CSV / `tuning` 文件做增量补丁时，按顺序先后安全叠加；
- **顺序与覆写警告**（警告 `warning`）：模组排在了 `requires` / `load_after` 目标之前、目标游戏版本不匹配、或后序模组用整文件替换了前序模组修改过的数据包文件/外置配套文件；
- **阻塞错误**（错误 `error`）：缺少 `requires` 前置模组、前置模组未启用、或同时启用了声明 `conflicts` 互斥的模组时，启动器禁止启动并高亮提示处理。
