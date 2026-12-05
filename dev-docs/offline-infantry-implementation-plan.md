# 离线步兵模式实施计划

当前源码候选和 Windows 手测步骤见[离线步兵 Windows 手测](offline-infantry-playtest.md)。玩家控制、AI 和完整对局由人类在工程交付后统一验收。

首个可玩版本定为 **从机库进入 Kivu，以一名固定步兵出生，和至少一名敌方 AI 争夺据点，阵亡后能复活，一局结束能返回机库并再开一局**。第一个可单独交付的成果是原版步兵训练场。训练场能用，说明本机引擎可以把士兵交给玩家。Kivu 还需要单独证明匹配、选兵、AI 和结算都能工作。

## 当前开发基线

步兵开发从本地合并提交 `106423f` 开始。它保留 fork 的 `4c2b876`，并纳入上游 `main` 的 `f932ef0`。启动器版本是 `0.1.5`，源码还包含该发布标签之后的占点和命中反馈修复。此前抽查有差异的任务、排队和结算等服务端文件已对齐，12 个受检文件的摘要全部与 Windows 随装 `0.1.5` 的核查记录一致。[本次合并和验收记录](../ChangeLog/上游同步与步兵开发基线-20261205-124907.md)

用 `2.61.0.58` 的副本资源复跑，仍有 49 个步兵单位、5 个双边步兵任务，现有 19 个模式均未注册它们。Kivu 开局消息仍缺嵌套的 `allowedHumans`。上游调整了对局中的地面载具 AI。步兵 AI 能否生成、玩家能否接管士兵，仍需实测。首项验收是在原版训练场控制 `soldier_01_1`。后续验证 Kivu 占点时，应记录实际加载的补丁集版本。[游戏模式目录](../apps/server/src/game-modes/game-modes.ts) · [地面 AI 入口](../game-ai/ground/wto_ai_runtime.das)

## 2026-12-05 的 Windows 资源检查

通过项目固定主机公钥的 SSH 连接核对了 Windows 启动器当前登记的离线副本。副本登记、`win64/aces.exe`、主内容版本和步兵内容版本均为 `2.61.0.58`。最终复核的 Windows 启动器应用版本为 `0.1.5`，文件版本为 `0.1.5.0`。这次在 Windows 使用随装的 Node `24.22.3` 调用项目的归档解析、模式目录和开局序列化代码。游戏内的账号可用性、资源挂载、玩家输入和 AI 行为仍待实机验收。

### 地图和角色确实在副本中

| 用途 | 副本相对路径 | 文件字节数 | 现场 SHA-256 前 12 位 |
| --- | --- | ---: | --- |
| 单兵训练场 | `levels/hvg_training_ground.bin` | 37,591,200 | `482cddc2b6f4` |
| Kivu | `levels/hvg_africa_large.bin` | 70,285,416 | `381181083abf` |
| Granitograd | `levels/hvg_granitograd.bin` | 72,348,064 | `c0c0ad74212c` |
| Al‑Massa | `levels/hvg_al_massa.bin` | 57,829,605 | `c10e658e21a5` |

`content/pkg_infantry` 实有 **782 个文件、4,719,922,337 字节**，其中角色子目录 53 个文件，装备子目录 422 个文件。两个子目录均未发现零字节文件。`content/infantry.ver` 和 `infantry.rq2` 都记为 `2.61.0.58`。另外从活动副本取回了 `mis`、`char`、`gui`、`aces`、`game` 五个 VROMFS 包，比对两端的 SHA-256 后在开发机复核。任务包摘要为 `6d2146fb33f30897cfdb4b26b5083243c6fe45e5088a5bb4e07b1733e84f2d89`。这些摘要供同一安装复查使用。

核查期间，除任务包外的四个整包摘要发生了变化。重新从 Windows 读取最终快照后，抽查的 30 个包内条目中 28 个逐字节相同，差异为商店树 `config/shop.blk` 和出生界面 `scripts/respawn/respawn.nut`。在最终快照上重跑，49 名步兵、科技树计数、模式目录和 Kivu 开局字段的结果均相同，最终出生界面也保留了 Human 和步兵 HUD 的处理分支。施工时从目标版本的 stock 和配套补丁集构建，再对照最终生效的出生脚本核验结果。

### 玩家和 AI 的入口已有具体证据

| 检查项 | 实测结果 | 对实施的影响 |
| --- | --- | --- |
| 单兵训练 | 49 个 `exp_human` 均指向 `testFlight_human_training_ground_mission`，0 个列入普通科技树。训练场玩家槽为 `army=1 / wing=soldier_01_1`，实体类型为 `humans`，单位为 `ak_12`，另有三个靶标。对方有 0 个玩家槽 | 从原生单位试用进入，能独立验证玩家控制。现有双边匹配会滤掉这张训练图 |
| 试用可用性 | 当前 GUI 的 `isTestFlightAvailable` 调用 `isUnitAvailableForGM`，后者先检查单位类型是否可用。Human 类型读取 `HumanEventAccess`。配置还单列了拼写为 `HumanOfllineMissions` 的条件项 | 先测当前本地账号实际看到的入口和提示。已找到训练场调用链中的前一项，后一项对这条路径的影响尚未证实 |
| 正式任务 | 调试分类 `infdom` 有 Granitograd、Al‑Massa、Kivu 三个任务，`infctr` 有前两地的两个任务。每个任务双方各列 64 个 wing，都声明步兵 HUD、AI 和 human 寻路，都未声明 `isHumansAllowed` | 活动按确切分类和任务名选图。64 是地图预留位置，实际人数另设并实测 |
| Kivu 出生 | 三个直接导入的任务模板均在包内。玩家模板中两队的首个位置 `t1_player01`、`t2_player01` 均为 `armada / dummy_plane`。任务声明 `country_allies=ussr`、`country_axis=usa`，同时有 `randomSpawnTeams` | 正式对局必须验证“玩家位置 → 本局阵容 → 实际受控士兵”，并分别核对美苏两边的出生点 |
| Kivu AI | 原任务在 `customRules/customBots/allowedHumans` 内写了六个重复的 `human` 子块，美苏各三项，均带名称、国家、权重。六个名称均能关联到本机步兵单位资源、标签和经济条目。其他四个任务文件未发现同样的内嵌名单 | Kivu 可以逐项对照原始名单。其他地图各自调查导入模板及默认来源，再决定如何适配 |
| 局内逻辑 | `aces` 包内有 `ai_soldier_capture.blk` 和 human 寻路配置。`game` 包内有士兵出生、占点及 `offline_ai_respawner.das`。后者带服务端执行标签，且会先登记已有小队成员 | 分别观测首名 AI 的创建和它阵亡后的再生成。脚本随客户端安装，LocalMP 是否运行它仍需在对局中证明 |

复查时从 `mis.vromfs.bin` 读取 `gamedata/missions/training/testflight/human/testflight_human_training_ground_mission.blk` 和 `gamedata/missions/cta/humans/kivu_infdom.blk`。在 `gui.vromfs.bin` 对照 `scripts/unit/baseunittypes.nut`、`scripts/unit/unitinslotbarstatus.nut`、`scripts/unit/unitstatus.nut` 和 `scripts/missionbuilder/testflight.nut`，可以分别查到类型可用性、单位试用检查和实际启动路径。

### 合并前的源码对照

首次检查使用旧提交 `4c2b876`，当时启动器清单为 `0.1.3`。以统一换行的源码摘要对照 Windows `0.1.5`，抽查的 12 个文件中当时有 7 个不同，涉及任务索引、排队、类别映射、匹配、任务设置、开局通知和结算。两端分别运行解析器和模式目录，均得到 **19 个现有模式，引用这五个步兵任务的有 0 个**。两端的匹配函数也都无法把 `exp_human` 或该层的类型码 `5` 映射成步兵匹配类别。[任务索引](../apps/server/src/game-data/datasets/multiplayer-missions.ts) · [匹配类别](../apps/server/src/battle/battle-ranks.ts)

在两端把同一份 Kivu 任务头送入 `battleLaunchNotify` 做内存对照。默认输出中 `useHumanBots`、`customHUD`、`loadExtraNavMeshes`、`enableLoneFightersMode`、`enableSpawnOnSquadMode` 五项均缺失。通过已有 `missionRuleKeys` 指定这五项后，五个标量均以正确类型出现，但嵌套名单仍缺失。当前生成器只创建坦克、飞机和舰船三个池。此项复现到开局消息序列化，尚未发送游戏内开局请求。[任务设置生成](../apps/server/src/battle/battle-mission-settings.ts) · [开局通知](../apps/server/src/matching/battle-launch-notify.ts)

## 按依赖顺序施工

### 1. 原版训练场和玩家控制

- 在独立测试副本和本地测试账号上，先走机库原有的单位试用。当前 GUI 中的正常路径为 `guiStartTestflight` → 可用性检查 → 按 `unit.testFlight` 读任务元数据 → `GM_TEST_FLIGHT` 下调用 `select_training_mission`。训练场固定先测 `ak_12`。如果单位可试用但机库没有可达入口，试作一个只在该条件成立时显示的“步兵训练场”按钮，复用同一条路径。
- **验收**　玩家以 `soldier_01_1` 出生，能移动、转动视角、操作装备，靶标有命中反馈。退出后返回机库，第二次仍可进入，普通载具试用也能打开。保留一段从入口到返库的实机记录。
- **失败怎么分**　入口不可用时记录是 Human 类型检查、单个单位试用条件，还是任务元数据查找失败。账号条件受限则记录实测并在具备正常访问资格的环境继续。加载时报错时核对报错中的资源名、步兵包挂载和地图。能看到场景却只能旁观时核对玩家翼名、实体和输入归属。此阶段可以独立交付。

### 2. 在本地活动列表注册一个 Kivu 事件

- 以 `106423f` 上实测的 19 个既有模式和 Kivu 开局消息作为改动前的对照。核心运行时或补丁集再次更新时，重跑同一组检查。
- 为独立模组预留一个稳定的事件 ID，注册时检查 ID 和名称冲突。沿已有 `GameModes` 构造器的可选目录参数，在服务创建目录前收集已启用模组的活动声明。模组提供标题、阵容策略和任务选择，核心继续负责创建会话。首版仅选择 `infdom/kivu_infdom`，沿用已有 `regular / special_events` 展示位置。
- 地图识别依据任务分类、双方槽位和所需步兵资源。五个任务都缺 `isHumansAllowed`，现有选图钩子也只会过滤已注册模式的候选集。现有索引遇到已列名却找不到的任务文件会抛错，选装步兵资源要在索引或注册阶段单独处理缺失项。活动界面应显示本局提供的士兵，避免在进队前要求档案乘员栏先装备士兵。[模式目录构造](../apps/server/src/game-modes/game-modes.ts) · [服务初始化](../apps/server/src/server.ts) · [活动示例](../apps/server/src/game-modes/catalogue/special-events.ts) · [模组接口](../packages/mods/src/server-api.ts)
- **验收**　在本次基线上，单独启用时目录从 19 变 20，新增活动仅有 Kivu，机库能显示且可选择。关闭后恢复 19 个。缺少 Kivu 或必需资源的测试配置只影响该活动，给出具体缺失项。

### 3. 让 Kivu 的玩家真正以步兵出生并复活

- 增加步兵匹配类别，在此活动选择“本局提供阵容”。苏方首次使用 `ak_12`，美方使用 `m4a1`，均取自 Kivu 名单。排队资格、阵营、选择槽、出生请求和开局通知共用这一份阵容。服务端按活动及阵营核对单位，试用士兵只保存在当前会话。普通玩法继续按国家乘员栏取车。[排队入口](../apps/server/src/matching/battle-queue-requests.ts) · [匹配与开局计划](../apps/server/src/battle/battle-matchmaker.ts) · [现有阵营分配](../apps/server/src/battle/battle-coalitions.ts)
- 对照现有临时出生槽的 GUI 接口，只在当前步兵会话提供士兵选择。核对展示的单位名、提交的单位名、槽号、阵营、出生点和实际实体。两方分开跑，先用固定基地复活。队友附近复活、据点复活和载具支援留到基本流程跑通后分别测试。[临时出生槽](../patches/gui/battle/append-extra-battle-slots/replace.nut) · [本地对局启动](../patches/gui/battle/launch-local-battle-from-queue/replace.nut)
- **验收**　美苏两次测试均能从出生界面选定正确士兵，出生位置和队色一致，阵亡后能再以本方士兵出生。中途退出并进入普通陆战后，原乘员栏可正常使用。若现有临时槽只能使图标出现，保留出生请求及结果，定位占位单位在何处未被替换。

### 4. 保留 Kivu 规则，验证首名敌方 AI

- 在任务数据集为步兵活动提取所需的标量及 `customRules/customBots/allowedHumans`。数据结构保留重复子块、字段类型、顺序、国家和权重。同步提高数据集缓存版本。生成开局包时把名单合并进同一个 `customBots`，与现有的本地主机字段共存。用真实 Kivu 文件验证“原任务 → 数据集 → 匹配计划 → 通知 → 客户端 DataBlock”每一层。对照原任务逐项验证占点扣票和时间规则，包括 `scoreTicketBleed`。[数据集及缓存](../apps/server/src/game-data/datasets/dataset-cache.ts) · [任务设置生成](../apps/server/src/battle/battle-mission-settings.ts) · [客户端还原 DataBlock](../patches/gui/battle/launch-local-battle-from-queue/replace.nut)
- 给该事件单独设人数，首轮为一名玩家与一名敌方 AI。每层的自动检查要求六个候选条目完整保留。游戏内先确认实际出现的 AI 属于敌方名单，再观察它能否在地图上移动、进入目标区、改变占点或票数。然后检查 AI 阵亡后的行为和复活，再逐步增加人数，记录双方实际人数及帧时间。
- **失败怎么分**　无 AI 时先确认消息里有名单，再查 LocalMP 是否创建了首个小队成员。只有首名 AI 出生成功才验证复活系统。静止时核对 human 寻路数据和占点目标。能进入据点但票数不变时，对照双方阵营、任务规则、占点事件和计分记录。分别保存最早断开的那一步。

### 5. 完成整局、重复开局和可回退交付

- 沿已有 `cln_wto_finish_battle` 和会话结算验证两种结局、返回机库和再次开局。用临时档分别测试正常打完、中途退出、同一场结算重复送达。记录一局的胜负、占点、步兵计分和结算次数。首版先验收单局结果，长期士兵研发、经济奖励和装备进度另行定标。现有计分实现已有 `human` 分组。[局内计分](../native/wto-net/src/local_mp_scores.c) · [战后入口](../apps/server/src/char/actions/battle-actions.ts)
- 建议将可分发内容放在拟建的 `mods/offline-infantry/`，包括清单、入口、活动声明和本地规则。服务器通用接口随配套运行时交付。Windows 实机验收应记录运行时源码提交、实际补丁集及模组版本，便于复现发布标签之后的变化。只分发增量和引用，地图、角色、任务原文均取自玩家的同版本副本。
- **整体验收**　连续完成两局，覆盖胜负，单局只结算一次。分别测试仅启用步兵、与现有四个模组同时启用、关闭步兵并重建。现有组合为选图、历史模式街机点亮、台风强化和硫磺石工作机制。回归普通陆战和空战的排队、出生、结算。后续再逐图扩展 Granitograd、Al‑Massa 的 `infdom` 和 `infctr`。

## 验证和回退

| 改动或现象 | 检查方法与留下的证据 |
| --- | --- |
| TypeScript、数据集和模组接口 | Node 24 下运行根目录 `npm run typecheck`，以临时数据目录启动服务。用本次版本的实包断言目录、阵容、六个 AI 条目和旧缓存重建。保存字段摘要 |
| 界面补丁和客户端组合 | 用目标 stock GUI 及 Quirrel 编译器检查修改过的 GUI，再实际构建隔离副本。对照单独启用、组合启用和停用后的结果。保存补丁匹配与构建摘要 |
| 游戏行为 | 记录客户端、启动器、补丁和模组版本，关联同一次测试的会话标识，保留脱敏的排队、开局、出生、AI、占点及结算摘要。玩家输入、阵营和胜负以实机画面及会话记录交叉确认 |
| 回退 | 测试前保留模组启用顺序、运行时及补丁版本和测试档备份。先停用步兵模组并从 stock 重建测试副本。若切换过服务端或补丁集，一并恢复配套版本。用原有活动完成一次普通对局确认恢复 |

阶段通过后，将实际运行版本、实机观察和回退结果记入该次实现的 ChangeLog。此次记录的是实施前基线。[工程检查](contributing.md#checks) · [Windows 副本核对方法](windows-offline-ssh.md)
