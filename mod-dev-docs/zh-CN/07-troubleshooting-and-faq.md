# 07 · 排错、日志、热重载与打包发布规范

## 1. 模组出错了去哪里看日志？

启动器的所有模组构建与运行日志都会汇入标准日志目录，可在 **「设置 › 诊断 › 打开日志目录」** 或 **「关于 › 导出诊断日志」** 直接打开：

1. **启动器主日志（`launcher.log`）**：
   - 搜索 `[build]`：查看本轮启用了哪些模组、各 `.vromfs.bin` 数据包叠加统计、以及哪条 `gui-patches` 或 `exe-patches` 被跳过与具体原因；
   - 搜索 `[mods]`：查看跨盘 Junction 挂载结果、被跳过的玩家原生文件重名告警、以及自动还原的按需备份数据包；
   - 搜索 `[server]` 或 `[mod:<你的modId>]`：查看服务端 `tuning` 校验错误、脚本加载报错堆栈、以及你在脚本里调用 `ctx.logger.info/warn/error` 打印的全部输出。
2. **游戏客户端运行日志（`<游戏副本目录>/.game_logs/*.clog`）**：
   - 若客户端 GUI 脚本运行报错或卡死在「正在加载」，查看最新的 `.clog`（并配合第 04 章的 `sq.exe` 完整字节码检查快速定位）；
   - 若新增 3D 模型未渲染，搜索 `.clog` 中的 `[PACK]`、`pkg_user` 或模型资产名确认是否被引擎挂载。

---

## 2. 常见报错与疑难杂症速查表

| 现象 / 日志报错 | 常见原因 | 解决方法 |
| --- | --- | --- |
| 启动器提示某模组目录读取失败 | `mod.jsonc` 存在 JSON 语法错误、拼错了未知字段名、`id` 含大写或非法字符、或声明的 `server.entry` 文件不存在 | 对照第 01 章第 5 节字段表核对 `mod.jsonc` |
| 点启动提示「存在阻塞性模组错误」 | 启用的模组缺少 `requires` 前置、前置未勾选启用，或同时勾选了声明 `conflicts` 互斥的两个模组 | 按「模组」页顶部的红色错误列表补齐前置或关闭其中一个互斥项 |
| 模组里的 `server/tuning/*.jsonc` 修改似乎没生效 | 测试客户端曾在启动器「数值」页手动改过同一字段（`<数据目录>/tuning/*.jsonc` 优先级高于模组），或 `store.jsonc` 把 `vehiclePacks` 内部字段写到了根级 | 在启动器「数值」页将该项重置为默认，并核对第 05 章的字段层级与 `"gjn"` 字段名 |
| 服务端加载 `.ts` 报语法错或找不到模块 | 在 `.ts` 中写了 `enum`/`namespace`，或写了运行时值导入 `import { ... } from '@wto/mods'` | 改用 `as const` 对象 + 联合类型；类型提示一律写成 `import type { ... } from './server-api.ts'` |
| `gui-patches` 报错 `the data pack has no script ...` | `patch.jsonc` 里的 `variant.file` 含有大写字母（如 `scripts/gameModes/...`） | 将 `variant.file` 改为**全小写**（如 `scripts/gamemodes/gamemodeselect.nut`） |
| 新增的独立 `.css` 样式完全没生效 | 只把 `.css` 放进了 `client/packs/gui.vromfs.bin/`，未在根样式表 `gui/css.css` 中注册 | 在 `client/gui-patches/` 给 `gui/css.css` 增加一条 `@import "目录\文件名.css"` 补丁（见第 04 章 2.2 节） |
| 客户端 `matchingApiFunc` 回调不触发或服务端收到空 `params` | 把 `matchingApiFunc` 的第 2、第 3 个参数顺序写反了 | 记住签名是 `matchingApiFunc(methodName, callback, params)`——`callback` 在第 2 位，`params` 在第 3 位！ |
| 进机库一直卡在「正在加载」 | 新增或修补后的完整 `.nut` 存在词法作用域重名、未声明标识符、保留字 `base` 误用或反引号字符串 `` `...` `` | 用 `sq.exe` 对**完整 `.nut` 文件**跑 `compilestring` 字节码校验，插值字符串统一用 `$"..."` |
| 日志提示 `overlaps protected core patch` | 模组的 `client/exe-patches/` 试图修改离线版核心隔离补丁锁定的字节区间 | 核心隔离区段受保护不可覆盖，请改用非重叠地址或服务端方案 |
| 日志提示 `target already exists as a native/player file` | `client/files/` 中的某文件与玩家自己在 `UserSkins/` 或 `UserSights/` 手动放的文件重名 | 给模组附带的配套子目录加上专属前缀（如 `mod_<你的id>_...`）避免撞名 |

---

## 3. 开发调试热重载循环（改完文件怎么最快看到效果？）

在本地编写与调试模组时，了解客户端与服务端各自的加载时机能省下大量时间：

1. **修改客户端内容（`client/packs/`、`client/gui-patches/`、`client/exe-patches/`、`client/addon/`、`client/files/`、`config-blk.patch.blk` / `.jsonc`）**：
   - 先正常退出游戏客户端；
   - 保存你修改的模组源文件后，直接在启动器点击 **「启动游戏」**：启动器会自动比对所有启用模组源文件的大小与修改时间指纹（Fingerprint），一旦发现任一补丁或包内文件有改动，就会自动从 `wtoffline/stock/` 重新叠加生成最新数据包并启动游戏！
   - 提示：如果只是微调已通过 NTFS Junction 挂载的 `client/addon/res/` 或 `client/files/UserSkins/<子目录>/` 内部贴图，文件本身已经是零拷贝直连的，重启游戏（或游戏内点刷新涂装）即可直接读取最新文件。
2. **修改服务端内容（`server/index.ts` 与 `server/tuning/*.jsonc`）**：
   - 每次退出游戏并在启动器重新点击 **「启动游戏」**拉起新一轮本地服务器会话时，服务器都会重新合并全部 `server/tuning/*.jsonc`，并通过带时间戳的 ESM 动态导入（`?wto_mod=<timestamp>`）全新加载 `server/index.ts`，无需重启启动器本身。

---

## 4. 模组打包与发布分享规范（`.zip` 结构）

当你完成测试准备把模组分享给其他玩家时，请遵循统一的压缩包目录约定，让玩家解压即用、不踩套娃目录坑：

1. **压缩包内保留且仅保留一层顶层模组文件夹**：
   假设你的模组目录叫 `my-awesome-mod`，打包后的 `my-awesome-mod.zip` 内部结构应当是：

```text
my-awesome-mod.zip
└─ my-awesome-mod/          <-- 唯一顶层文件夹（玩家直接解压到 mods/ 即可得到 mods/my-awesome-mod/mod.jsonc）
   ├─ mod.jsonc
   ├─ client/
   └─ server/
```

   - **不要**把 `mod.jsonc` 裸放在 `.zip` 根目录（玩家直接“解压到当前文件夹”会把散文件撒满 `mods/` 根目录导致无法识别）；
   - 也**不要**套两层文件夹（如 `my-awesome-mod/my-awesome-mod/mod.jsonc`），启动器只扫描 `mods/` 下的一级子目录！
2. **打包前清理无关开发垃圾文件**：
   请剔除 `.git/`、`node_modules/`（若用第三方库请预打包进单文件 `server/index.mjs`）、`.DS_Store`、`Thumbs.db`、编辑器备份文件（`*.bak`、`*.swp`）以及临时解包参考用的原版大文件。

---

## 5. 跨盘与非 NTFS 磁盘行为说明

- **NTFS 硬盘（绝大多数 Windows 电脑）**：`client/addon/`（3D 模型与贴图）和单模组独占子目录（如 `UserSkins/<子目录>`）全部通过 **NTFS Directory Junction** 挂载——**跨盘可用、免管理员权限、0 额外空间、约 1 毫秒完成**；
- **平铺共享目录散文件（如 `sound/mod/*.bank`）**：依次尝试文件符号链接（开启 Windows 开发者模式时跨盘零拷贝）→ 同盘硬链接 → 按文件大小与修改时间比对的增量缓存复制（未改动文件下次启动自动跳过）；
- **exFAT 移动硬盘**：因文件系统不支持 Junction 和硬链接，自动退化为按大小与修改时间比对的增量缓存复制，功能照常可用。

---

## 6. 开发与发布建议

1. **命名空间隔离**：模组 ID 用 `<作者>.<模组名>`；新增载具 ID、武器、涂装子目录、自定义匹配 RPC（`wto_mod.<模组名>.*`）、自定义 Char 动作均加上专属前缀，避免与其他模组撞名；
2. **公共表优先使用增量补丁而非整文件覆盖**：修改 `shop.blk`、`wpcost.blk`、`unittags.blk`、`units.csv`、`menu.csv` 时使用 `.patch.blk`（或 `.patch.jsonc`）/ `.patch.csv`，多车礼包与抽卡箱数组使用 `$listOps`；
3. **只读原版，不污染玩家主存档**：模组自定数据一律写进 `ctx.storage.forPlayer(userId)`，卸载模组后玩家主存档干干净净；
4. **界面大逻辑拆独立文件**：新弹窗放 `client/packs/gui.vromfs.bin/`，`client/gui-patches/` 里只留几行挂入口按钮与 `@import` 样式的最小补丁，游戏大版本更新时几乎不用重写；
5. **发布前做一次完整的「启用 → 进游验证 → 关闭 → 再进游还原」测试循环**：确认启用时功能正常、关闭后彻底无痕还原，且能与其他常用模组同时勾选共存。
