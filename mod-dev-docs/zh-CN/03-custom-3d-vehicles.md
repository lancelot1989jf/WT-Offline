# 03 · 添加全新 3D 模型与贴图载具

本章专门讲解如何在 WTOffline 中制作**带自定义 3D 模型（`.grp`）和贴图包（`.dxp.bin`）的全新载具模组**，让多款不同作者的新车模组同时叠加共存、跨盘零拷贝秒挂、关闭即还原。

---

## 1. 核心术语通俗说明与跨盘零拷贝机制

在接触 3D 载具模组时，你会遇到以下 4 个高频底层名词——其实它们非常直观：

| 名词 / 后缀 | 通俗解释 |
| --- | --- |
| **`.grp`** | Dagor 引擎的 **3D 模型与骨架归档文件**（由官方 War Thunder CDK `AssetViewer` / 导出器编译生成），内含多级细节网格（LOD）、骨骼动画节点（`animChar`）、碰撞体与内构损伤模块（DM）几何体。 |
| **`.dxp.bin`** | Dagor 引擎的**批量压缩贴图包**，把一辆或多辆载具用到的多张漫反射、法线、金属度贴图打包在同一个文件里供 `.grp` 材质按名索引。 |
| **`.ddsx`** | **单张** Dagor 压缩贴图文件（DDSx），常用于 UI 资料卡载具立绘（如 `ui/images.vromfs.bin/units/<载具id>.ddsx`）或涂装单贴图。 |
| **NTFS 目录联接点（Junction）** | 可以理解成 **Windows 文件系统底层的“零拷贝文件夹快捷方式”**：游戏引擎访问 `<游戏副本>/content/pkg_user/<模组ID>` 时，操作系统直接把读写透明指向你放在任意盘符 `mods/` 里的源文件夹——**无需管理员权限、跨盘可用、占用 0 字节额外硬盘空间、挂载和拆除只需约 1 毫秒**！ |

### 引擎是如何自动发现 `client/addon/` 的？

经对 2.61.0.x 客户端 `aces.exe` 与 `aces.vromfs.bin/config/settings.blk` 核实：

- 构建器会自动把所有已启用模组的挂载路径注册进 `config/settings.blk` 的 `addons`、`addons_no_check` 与 `addonsWithBasePath` 三个列表；
- 凡是路径位于 `/pkg_user/` 下的扩展目录（默认挂载到 `<游戏副本>/content/pkg_user/<安全模组ID>`），引擎会**自动跳过 `res/grp_hdr.vromfs.bin` 包头强制校验，直接扫描 `<目录>/res/` 下的全部 `.grp` 模型与 `.dxp.bin` 贴图包并注册进全局资源管理器**；
- 如果你的模组附带了正式 CDK 编译生成的 `res/grp_hdr.vromfs.bin`，构建器会自动改挂到 `<游戏副本>/content/pkg_wto_<安全模组ID>`，交给引擎原生的 `grp_hdr` 加载器处理；
- 关闭模组时启动器只拆除该目录联接点本身，不会删改 `mods/` 里的源文件。

---

## 2. 添加一辆全新 3D 模型载具的 6 步清单

假设你的模组 ID 是 `demo.new-mbt`，新车内部 ID 叫 `us_mbt_demo`：

```text
mods/demo-new-mbt/
├─ mod.jsonc
└─ client/
   ├─ addon/
   │  └─ res/
   │     ├─ us_mbt_demo.grp                # ① 3D 模型、骨架、碰撞体（CDK 导出）
   │     └─ us_mbt_demo.dxp.bin            # ① 压缩贴图包（DDSx）
   └─ packs/
      ├─ aces.vromfs.bin/
      │  └─ gamedata/units/tankmodels/
      │     └─ us_mbt_demo.blk             # ② 载具物理、装甲、炮塔、武器配置（文本 BLK 自动编译）
      ├─ char.vromfs.bin/
      │  └─ config/
      │     ├─ wpcost.blk.patch.blk        # ③ 价格、研发点、权重、改装件（用 @clone: 最快；也兼容 .patch.jsonc）
      │     ├─ shop.blk.patch.blk          # ④ 挂进对应国家科技树纵列位置
      │     └─ unittags.blk.patch.blk      # ④ 注册载具类型、机库车位、试车场与标签
      ├─ lang.vromfs.bin/
      │  └─ lang/
      │     └─ units.csv.patch.csv         # ⑤ 中英文名称（_shop、_0、_1、_2）
      ├─ ui/atlases.vromfs.bin/
      │  └─ gameuiskin/
      │     └─ us_mbt_demo_ico.svg         # ⑥ 科技树与本地商城剪影图标（文件名必须全小写）
      └─ ui/images.vromfs.bin/
         └─ units/
            └─ us_mbt_demo.ddsx            # ⑥ 资料卡/乘员栏载具大图（可选，缺失时自动回退占位图）
```

### 关键核对要点

1. **保持三处载具内部 ID 完全一致**：`tankmodels/us_mbt_demo.blk` 文件名（或空军 `flightmodels/us_jet_demo.blk`）、`wpcost.blk` 块名、`shop.blk` 块名与 `unittags.blk` 块名必须一字不差。
2. **`ui/atlases.vromfs.bin` 图标路径必须全小写**：原版图标包内部键名统一为全小写，请命名为 `gameuiskin/<全小写载具id>_ico.svg`（本地网页商店的商品卡片也会自动读取这张 SVG 图标！）。
3. **验证 `.blk` 里的模型资产名与 `.grp` 一致**：`gamedata/units/tankmodels/us_mbt_demo.blk` 顶部的 `model:t="..."` 名称必须与你在 CDK 中导出 `.grp` 时的资产名完全一致。

---

## 3. 银狮研发车 vs `gift` 商城礼包车（以及 AI 机器人池准入规则）

在 `wpcost.blk.patch.blk` 和 `shop.blk.patch.blk`（或 `.patch.jsonc`）中，你可以自由决定这辆新车是走**常规银狮研发线**还是走**本地网页商城礼包**：

### 方式 A：常规银狮科技树研发车（推荐希望 AI 也能开这辆车出战时使用）

- 在 `wpcost.blk` 中设置常规 `value`（银狮售价）与 `reqExp`（研发点），**不要设置** `gift`、`premPackAir`、`costGold`、`event` 或 `researchType`（联队车标记），也不要在 `shop.blk` 设置 `showOnlyWhenBought:b=yes`；
- **自动进入对局 AI 机器人池**：本地服务器的分房机器人选择器（`battle-ranks.ts`）会自动把已挂入科技树（`shop.blk`）且**不含** `gift`、`premPackAir`、`event`、`researchType`、`showOnlyWhenBought` 标记的常规银狮科技树载具纳入对应国家与分房权重的 AI 出战池！这意味着你在单机对局里也能遇到驾驶你自制新车的友军和敌军 AI。

### 方式 B：本地网页商城礼包车（`gift:t="msi_notebook"`）

很多模组作者在翻看原版 `wpcost.blk` / `shop.blk` 时会好奇：**为什么满地都是 `gift:t="msi_notebook"`？**

- 在原版战雷中，只要载具块带有任意非空的 `gift:t="..."` 字符串（官方历史遗留常填 `"msi_notebook"` 等推广代号），客户端就会把该车识别为“需通过商店礼包购买解锁的礼品车”，点击「购买」按钮时会拉起商店页面而非扣除银狮/金鹰；
- **WTOffline 自动生成本地商店商品**：构建器扫描 `wpcost.blk` 时，会自动为每一辆带 `gift` 参数的载具注册确定性的本地商城商品 ID **`wto_pack_<载具ID>`**（例如 `wto_pack_us_mbt_demo`）与对应 GUID：
  - 哪怕你一行服务端配置都不写，本地网页商店也会按该车的 `rank` 等级自动套用默认档位定价与金鹰/高账赠品，玩家点开游戏内置商店就能直接购买解锁！
  - 如果想给它单独定 GJN 售价和附赠金鹰/高账天数，只需在 `server/tuning/store.jsonc` 的 `vehiclePacks.byVehicle` 下加一行即可（详见第 05 章）。
- **注意 AI 机器人池边界**：带 `gift`、`premPackAir`、`event`、`researchType` 或 `showOnlyWhenBought` 标记的特殊载具**不会**自动混入常规 AI 机器人池，避免稀有礼包原型车在普通对局满街跑。

---

## 4. 配套涂装、瞄具、音效与原生目录的边界

- **独立涂装 / 瞄具 / 单人任务**：玩家照旧直接放进游戏目录原生的 `UserSkins/`、`UserSights/`、`UserMissions/` 即可，启动器完全不会干预或清理这些原生文件夹，**无需**封装成模组；
- **大型新车整合包顺带附赠的配套资源**：如果你的新车模组配套做好了专属涂装、现代火控瞄具或专属火炮音效包，可以放进 `client/files/` 随模组一起启停：
  - `client/files/UserSkins/mod_us_mbt_demo_camo/...`（单模组独占子目录 → 自动走跨盘 NTFS Junction 零拷贝秒挂）
  - `client/files/UserSights/us_mbt_demo/...`（单模组独占子目录 → 自动走跨盘 NTFS Junction 零拷贝秒挂）
  - `client/files/sound/mod/my_cannon.bank`（多模组共享的平铺目录散文件 → 依次尝试文件符号链接 → 同盘硬链接 → 按大小与修改时间比对的增量缓存复制）
- **玩家原生文件保护**：如果 `client/files/` 中的目标路径在游戏目录里已经作为玩家手动放置的原生文件/文件夹存在，启动器会自动跳过该项并在日志中输出冲突告警，不会覆盖或删除玩家的自有文件。
