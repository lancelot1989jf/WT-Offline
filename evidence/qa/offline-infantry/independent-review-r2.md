# 离线步兵第二轮独立复验

**第二轮工程复验通过。** `infantry-engineering-review-2` 复核候选 `9097d05+d258930a7c31`。首轮列出的账号资格、步兵包缺失和临时出生槽三项均已关闭，可以交给人类在隔离 Windows 副本统一实测。复验时 `HEAD` 为 `9097d056b829b75bb12603a943d4e08fc4f5a673`，清单 SHA-256 为 `d258930a7c3123d67acc5e2de32644102e9122c105509d37f1c3eacedaf33050`，所列 39 个文件逐一相符。Node `24.22.3` 根目录 TypeScript 类型检查退出码为 0。[本轮清单](candidate-manifest-r2.json) · [首轮问题](independent-review.md) · [验证者登记](reviewer-model-r2.json)

## 账号与本方单位资格

从 `2.61.0.58` 的参考包和三种构建的生效归档读取 `HumanEventAccess`，均保留四个发行方角色条件和两个可由本地档案验证的权益条件。生产服务从该版本 `char` 包读取权益条件，在建立对局会话前，用已认证账号的档案核对权益数量和有效期。原生事件列表继续检查 `HumanEventAccess`。在此版本的 `GM_DOMINATION` 下，原生 `isUnitAvailableForGM` 检查本方士兵能否解析以及 Human 类型是否可用，后者读取同一特性。新 GUI 在写入客户端的本局状态、选择任务之前调用这项检查；训练入口沿用原生的单个单位试用检查。本地档案无法证明的发行方角色仍会被服务端拒绝。当前范围只覆盖可信档案权益这条授权路径。[资格数据集](../../../apps/server/src/game-data/datasets/infantry-access.ts) · [队列入口](../../../apps/server/src/matching/battle-queue-requests.ts) · [客户端开局](../../../patches/gui/battle/launch-local-battle-from-queue/replace.nut)

独立执行正式匹配处理器、匹配器和会话存储，使用实包目录及内存临时档案。空档案及仅含无关合成权益的档案在生产规则下都返回 `AUTH_REQ_ERROR`，均无开局通知。隔离的合成规则下，过期返回 `AUTH_REQ_ERROR`，错误国家返回 `BAD_PARAMS`，有效样例分别收到苏方 `ak_12`、美方 `m4a1`。已有真实回环以普通测试账号在单开和组合下各得到一次 `AUTH_REQ_ERROR`；配套组件探针对合成资格验证取消队列、六个 AI 条目和三场幂等结算。以上检查未向任何档案添加真实步兵资格。本轮未观察持权账号的 Windows 开局。[回环结果](loopback-candidate-r2.json) · [回环探针](verify-loopback-r2.mjs) · [正例探针](verify-supplied-lineup.mjs)

## 缺失步兵内容的行为

独立检查完整样本的地图、`infantry.ver`、`infantry.rq2`、角色 `game_logic.grp` 和装备 `items.dxp.bin` 都是非空文件。后两项实测分别为 97,058 和 14,616 字节。用目标实包逐一遮蔽上述五项，并执行正式模组登记和活动目录生成。完整时有 20 个活动，任意缺一项时均恢复 19 个，诊断逐项指出对应路径。缺步兵包的回环样本中地图和两个版本文件确实存在，角色和装备文件均缺失。对应回环返回 19，旧陆、空活动在停用场景正常发出开局通知。这里验证的是代表性必需文件存在，完整内容挂载与游戏加载仍由 Windows 检查。[登记逻辑](../../../apps/server/src/game-modes/infantry-events.ts) · [回环结果](loopback-candidate-r2.json)

## 当前会话的临时出生槽

从本轮单开构建的 GUI 包独立读取完整 `getCrewInfo`，与 Quirrel 探针实际编译的函数逐字比较，相同。入口先保留机库原阵容，然后为带 `providedUnit` 的已确认国家生成本局唯一士兵，处理顺序已移至原版国家行数量判断之前。用所提供的 Quirrel `4.41.0` 重新执行探针，返回成功。空国家列表、一条外国行和多条外国行三种输入均输出本局苏方的一条士兵槽，槽位 `0`、临时 ID `-1`。机库模式仍返回原行，清除本局状态后单行普通阵容也恢复。探针为引擎提供合成乘员输入，双边真实出生、所在基地、实体接管以及复活仍需实机观察。[出生槽修订](../../../patches/gui/battle/append-extra-battle-slots/replace-supplied-lineup.nut) · [构建及 Quirrel 记录](candidate-precheck.json)

## 人工验收范围

目标客户端和步兵包为 `2.61.0.58`，启动器为 `0.1.5.0`。人类需验证持权本地测试账号的训练场操作、美苏实际出生与复活、首名敌方 AI 的生成及移动、占点与票数、两局胜负以及关闭后普通陆空对局。开发机检查证明了受测资格、资源和 GUI 分支的结果。Windows 的玩家输入、AI 行为和完整对局尚无观察记录。[Windows 版本核查](windows-baseline.json) · [人工验收表](interface-reuse.md)
