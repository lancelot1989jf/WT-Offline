# 离线步兵 Windows 手测

## 0.3.0 本地账号直达 Kivu

在 Windows 打开 `D:\wtoff\WTOffline-Infantry-Playtest\launcher\WTOffline Launcher.exe`，确认首页选中「Kivu 128」，点击 **启动步兵测试**。用原来 WTOffline 的本地账号登录游戏。机库和匹配服务就绪后，客户端会自动请求一次 **Kivu 全兵种（128 席测试）**。当前阵营为美国或苏联时沿用该阵营。自模组 `0.3.1` 起，其他国家会先通过机库的国家切换流程切到美国，并确认切换成功后再请求开局。要重测一局，退出游戏后再点启动器的测试按钮。

独立测试副本的 `data` 目录已在 Windows 上准备好本地账号和档案副本。项目的本地测试许可由这次启动提供，绑定该独立副本和选中的本地账号。普通启动、原版活动与内测资格继续走各自的原流程。

对局目标仍是敌方 64 个 AI、友方 63 个 AI 与一名玩家。回环已验证开局请求及美苏全兵种配置。游戏实际人数、出生、换装与装备相容性按下方验收表实测。

若启动器显示「无法生成游戏文件」，可在「设置 → 诊断 → 打开日志目录」查看 `launcher.log`。2026-12-05 这次故障的日志包含 `game/main.das already contains load_optional_folder`。独立副本的 `wtoffline/stock` 已恢复同版本的 `game.vromfs.bin`、`lang.vromfs.bin` 和 `mis.vromfs.bin`。这三个文件是每次生成的输入。验收构建应写入临时副本，普通玩法继续通过常规 WTOffline 启动器进入。

## 0.2.0 启动器预览

在 Windows 打开 `D:\wtoff\WTOffline-Infantry-Playtest\launcher\WTOffline Launcher.exe`。首页已登记名为「Kivu 128」的 `2.61.0.58` 独立副本。点 **启动步兵测试**，登录后在游戏的 **活动** 列表直接选择 **Kivu 全兵种（128 席测试）**。启动器会为这次启动加载附带的离线步兵模组。对局仍要求本地档案具备可验证、未过期的步兵资格。有合格的旧离线档案时，可以用原启动器导出 ZIP，再到测试启动器的存档页从 ZIP 导入。

已在 Windows 核对首页按钮可用，并只读检查原离线副本登记的 1 份当前档案和 10 份备份，均缺少有效步兵资格。普通在线设置备份可导入设置和阵容。步兵内测资格由发行方发放，可通过已含有效资格的离线档案恢复。[官方步兵内测报名](https://warthunder.com/en/infantry)

在机库选择美国或苏联。活动会借用默认阵容，其中有步兵、地面载具、直升机、固定翼、近岸艇和大型舰船。想换其他型号时，在进活动之前把该国的可用载具放进机库乘员栏。局内从出生界面选择单位及与其兼容的装具和武器，复活时可换兵种。受客户端 32 个乘员槽限制，本局加载默认阵容和选入的自带载具。测试启动器为这个独立档案准备两国的常规科技树载具，以及随队提供或已拥有载具的适用配件、改装件和武器。互斥配件及挂架限制沿用原生界面。

| 手测项 | 通过条件 |
| --- | --- |
| 满编 | 进入活动后按双方分别核对玩家和 AI 数量，目标为敌方 64 AI、友方 63 AI 与 1 名玩家。记录出生后实际人数、AI 移动和占点情况。 |
| 同局换兵种 | 在同一场对局内分别用步兵、地面载具、直升机、固定翼和舰船出生。固定翼检查空中出生，舰船检查在水上生成并能正常航行。 |
| 装备 | 分别检查步兵瞄具、枪口配件与主副武器，以及地面载具的弹药和改装、飞机的挂载、舰船的武器选项。选择两种互斥配置并分别复验。 |
| 结算 | 用至少两种兵种完成一局，检查两者均有记录，战报只生成一次，之后能再次开局。 |

128 席是已验证的开局请求值。可见人数、船舶航行、固定翼垂直高度、实际的换装及结算表现以实机为准。使用测试副本首页的常规 **启动** 可按原样加载该副本自己的模组配置。

## 0.1.0 归档手测流程

本轮候选以本地 `main` 的 `9097d05` 为基线，源码候选为 `9097d05+d258930a7c31`。适配客户端 `2.61.0.58`，配套启动器 `0.1.5` 和离线步兵模组 `0.1.0`。实机按本表集中验收。工程记录见 [候选文件摘要](../evidence/qa/offline-infantry/candidate-manifest-r2.json) 和 [出包前检查](../evidence/qa/offline-infantry/candidate-precheck.json)。

## 准备独立副本

1. 解压当时生成的 Windows 手测包 `out/offline-infantry-0.1.0-windows-playtest.zip`。在 Windows PowerShell 运行包内的 `Prepare-OfflineInfantry.ps1`。默认读取已安装的 WTOffline Launcher `0.1.5` 并在 `%LOCALAPPDATA%\WTOffline-InfantryQA` 下准备一个独立启动器和数据目录。非默认安装位置可用脚本的 `-InstalledLauncher` 参数指定。
2. 打开脚本输出的 `Start-InfantryPlaytest.cmd`，在测试启动器里登记一个同为 `2.61.0.58` 的独立离线游戏副本。选择新测试目录，保留主副本的存档和启用配置。
3. 在测试启动器的模组页启用「离线步兵」，重建并启动游戏。单独的模组包 `out/offline-infantry-0.1.0.zip` 供同一候选运行时使用。该阶段需要配套的活动注册接口。

本次 Windows 环境已准备好一份临时测试启动器，可以打开 `%TEMP%\wto-infantry-native-mx9z0cr8\prepared-r2\Start-InfantryPlaytest.cmd` 并从第 2 步继续。包内运行时已在该机启动，健康接口返回 HTTP 200，登记了 20 个模式。[Windows 运行时回执](../evidence/qa/offline-infantry/windows-playtest-runtime.json)

进入步兵玩法需要客户端原版 `HumanEventAccess`。训练也要通过原生的 AK-12 试用检查。Kivu 排队会核验本地档案里可验证且未过期的步兵资格。普通新建离线账号没有该资格。原版发布方角色单独存在时，本地服务无法验证该角色。若没有可用的合格测试档，请先记录界面是否显示入口、账号资格状态和客户端提示。

## 验收顺序

| 场景 | 操作和通过条件 |
| --- | --- |
| 训练场 | 在机库顶栏打开「步兵训练场」，使用 AK-12 进入。确认可控制 `soldier_01_1`，可以移动和转动视角，有正常的装备及动作反馈。退出返回机库，再进入一次。 |
| 活动与阵容 | 在活动列表打开「离线步兵（Kivu）」。先选苏联，核对只能以 AK-12 出生。返库后选美国，核对只能以 M4A1 出生。检查出生点和队色，阵亡后仍可在本方基地复活。 |
| 敌方 AI 与终局 | 观察首名敌方 AI 是否实际出现、移动、参与占点及改变票数。结束后检查胜负、占点、步兵统计和战报条目。连续完成两局，再测试中途退出和重新开局。 |
| 组合与恢复 | 与选图、历史点亮、台风强化和硫磺石工作机制同时启用后，重复进入步兵活动。停用步兵模组并重建，确认训练和 Kivu 入口移除，并用一场普通陆战和一场普通空战完成返库回归。 |

每组只需记录客户端与启动器版本、是否看到入口、实际阵营和士兵、首次失败位置以及原始提示。对局时记录双方出生、AI 出现、占点和战报次数。Kivu 战报保存胜负与局内统计，和普通玩法分开的练习规则会将步兵对局奖励及费用记为零。

## 0.3.0 工程复验

回环探针使用 Node 24、同版本 stock、临时本地账号和测试副本。按 [工程检查](contributing.md#checks) 用 `scripts/build-game-copy.ts` 生成 `copy-only`、`copy-combo` 和 `copy-off`，均放在临时验收根目录。根目录内的 `game` 包含同版本只读资源，`mods` 包含待验证的模组组合。探针会给试验副本补充数据包、地图与内容标记的链接，并在临时根下创建测试档案。

```sh
node --input-type=module - /path/to/test-root < evidence/qa/offline-infantry/verify-loopback-r2.mjs
node --input-type=module - /path/to/test-root < evidence/qa/offline-infantry/verify-supplied-lineup.mjs
node --input-type=module - /path/to/test-root/copy-only /path/to/test-root/combined-data < evidence/qa/offline-infantry/verify-combined-playtest.mjs
```

第一项通过本地登录和匹配检查两个 Kivu 活动的普通排队权限、单开与组合的 21 个模式，以及缺地图、缺角色装备包或停用时的 19 个模式。第二项用合成资格验证美苏临时阵容与重复结算。第三项检查 Kivu 满编通知、美苏全兵种出生槽和装备准备。游戏引擎是否接管士兵、AI 是否参加占点，以及战报在原版 GUI 的表现以人类实测为准。[0.1.0 回环记录](../evidence/qa/offline-infantry/loopback-candidate-r2.json) · [0.2.0 满编核验](../evidence/qa/offline-infantry/combined-launcher-verification.json)
