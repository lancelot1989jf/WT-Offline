# 离线步兵候选独立评审

## 首轮结论

`infantry-engineering-review-1` 对候选 `9097d05+b22bc51638ea` 的结论为 **要求修订**。下列三项均可在游戏外定位，应在交给玩家进行 Windows 验收前复核。此轮开工时重新计算了清单文件 SHA-256 和所列 34 个文件的 SHA-256，清单摘要为 `b22bc51638ea78e4bae008b6a9465254f6d7e7486354d6ac4374b4269c7857f1`，34 项全部相符，基线提交为 `9097d056b829b75bb12603a943d4e08fc4f5a673`。记录内的源码行号指该轮冻结时刻。宿主在收到反馈后开始修改工作区，后续候选需另行核对。[候选清单](candidate-manifest.json) · [实施计划](../../../dev-docs/offline-infantry-implementation-plan.md) · [验证者登记](reviewer-model.json)

| 影响 | 首轮复核结果 | 修订验收条件 |
| --- | --- | --- |
| Kivu 账号及本方士兵资格 | 原生 GUI 读取事件的 `reqFeature=HumanEventAccess`。`requireCrafts=false` 使该 GUI 的 `checkPlayersCrafts`、`checkRequiredUnits` 直接通过，`multiSlot=true` 跳过 `checkCurrentCraft`。服务端处理队列先认证账号，再按本方国家是否有活动士兵筛选，没有账号级步兵资格或本方士兵资格输入。回环脚本 96、136–142 行使用新注册的临时账号得到开局，未建立合法资格前提。 | 在会话建立前，以可信的正常账号和本方单位条件决定能否排队。用缺资格、过期或未知资格及本单位不可用作负例，覆盖有效资格和取消排队。持权账号的游戏内表现最终由人类执行。[模式定义](../../../apps/server/src/game-modes/mode-definition.ts) · [匹配](../../../apps/server/src/battle/battle-matchmaker.ts) · [回环脚本](verify-loopback.mjs) |
| 缺步兵内容时仍登记活动 | 首轮注册条件检查 Kivu 地图和非空 `content/infantry.ver`。只读检查实际回环输入时，`content/` 中只有 9 字节版本标记，整个 `pkg_infantry` 缺失。同一输入中再次执行正式模组 `setup`、目录生成与 `GameModes`，得到 20 个活动，包含 Kivu。单独移除地图或标记均得到 19 个，两种情况的诊断相同。 | 从目标版本核对步兵角色和装备的必要资源。保留地图和版本标记，单独缺失必要内容时，目录应恢复 19 项并报告缺失项。正例实际提供所核对的资源。[活动登记](../../../apps/server/src/game-modes/infantry-events.ts) · [版本证据](windows-baseline.json) |
| 单国家行或缺少本国行时丢失临时出生槽 | 直接读取该轮生成的 `gui.vromfs.bin`。`scripts/slotbar/crewslist.nut` 19–20 行在 `crewInfo.len() <= 1` 时返回原列表，63–75 行只有恰好匹配一个国家行才插入本局士兵。因而单国家行、空列表及缺失本国行等输入会返回普通阵容或空列表；两边匹配通知正确也无法消除这个 GUI 分支。 | 对已确定国家的 Kivu 会话，在零行、单行、缺本国行和一般多国家行都生成唯一的正确临时士兵槽；普通模式和退出后的阵容仍按既有规则。双边可控制实体与复活由人类确认。[出生槽补丁](../../../patches/gui/battle/append-extra-battle-slots/patch.jsonc) · [出生请求](../../../patches/gui/battle/pass-spawn-modifications-blk/replace.nut) |

## 其余工程证据

- 使用 Node `24.22.3` 运行 `tsc -p tsconfig.json --noEmit`，退出码 0。独立调用正式 `setup`、`multiplayerMissions.extract`、活动目录生成和 `GameModes`。单开返回 20 项，新增模式 `80001` 仅有 `infdom/kivu_infdom`；关闭返回 19 项，重复注册只保留一个并输出冲突原因。缺地图、缺标记、缺任务的分支均保持 19 项。数据集版本由 5 升至 6，通用缓存读取器按版本决定重新提取。[步兵模组入口](../../../mods/offline-infantry/server/index.ts) · [任务提取](../../../apps/server/src/game-data/datasets/multiplayer-missions.ts) · [缓存](../../../apps/server/src/game-data/datasets/dataset-cache.ts)
- 对 `2.61.0.58` 任务包逐项比较原始 `allowedHumans` 和数据集，完整块相等。Kivu 每侧 64 个翼，三个直接导入均存在。名单顺序为美方 `m4a1`、`m16a4`、`sig_xm5`，苏方 `ak_12`、`ak_74m`、`ak_15`。每项均为独立的 `human` 子块，权重为 `real 1`。序列化保留子块顺序及类型，GUI 以 `addNewBlock` 逐个重建。已有回环逐项断言 `maxPlayers=2`、`maxBots=1`、`scoreTicketBleed=30`、步兵 HUD、human 寻路、AI 标志和两国阵容；它收到的开局通知与这些断言相符。[开局生成](../../../apps/server/src/battle/battle-mission-settings.ts) · [客户端重建](../../../patches/gui/battle/launch-local-battle-from-queue/replace.nut) · [回环结果](loopback-candidate.json)
- 在生成的单开、组合及关闭三份 GUI 包核查机库入口。前两份有训练模块及菜单项，关闭后两者均消失。训练模块在展示、点击和队列回调中重查 `HumanEventAccess`、地图和原生 `isTestFlightAvailable`，最终调用 `guiStartTestflight({unit})`。单开语言包内两个新键均可读取。Kivu 的 `providedUnit`、队伍、唯一附加槽均来自会话配置，出生请求会核对当前单位名。[训练模块](../../../mods/offline-infantry/client/packs/gui.vromfs.bin/scripts/wto/offlineinfantrytraining.nut) · [会话通知](../../../apps/server/src/matching/battle-launch-notify.ts)
- 审查已有回环的登录、真实匹配与二进制结算断言，并独立解析它生成的临时测试档。胜、负、中退三场各有一份战报，分别记录 1 次占点、1 次步兵击杀，经济奖励均为 0。脚本对每场重复送达两次并比对除 `userlogs` 外的档案编码。正式结算在档案事务中核对 `roomId`，落盘后再标记会话完成。关闭模式的已有回环收到旧陆、空活动 1 和 3 的开局通知。该轮检查没有启动 Windows 游戏。[结算入口](../../../apps/server/src/char/actions/battle-actions.ts) · [步兵结算](../../../apps/server/src/battle/infantry-settlement.ts) · [回环结果](loopback-candidate.json)

## 交由 Windows 实机验证

Windows 只读记录为客户端和步兵内容 `2.61.0.58`，启动器文件版本 `0.1.5.0`。新候选的工程阻断关闭后，用具备真实资格的隔离测试账号核对训练与再次返库、美苏的实际士兵和基地、阵亡与复活、首名敌方 AI 的出现与移动、占点和票数、两局胜负及停用后普通陆空对局。原回环中的生命、击杀、占点和胜负均来自合成输入；该轮没有观察到玩家键鼠控制、AI 行为、实际对局或 Windows 回退动作。[Windows 记录](windows-baseline.json) · [人工验收表](interface-reuse.md)
