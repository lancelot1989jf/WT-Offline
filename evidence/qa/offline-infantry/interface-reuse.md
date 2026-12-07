# 离线步兵界面复用核查

用户确认「本次没有前端设计需求，复用现有界面」。Windows 实机由人类在全部施工完成后统一执行。本次核对仓库基线 `9097d05`、启动器清单 `0.1.5`、Windows 副本 `2.61.0.58` 的最终归档及同版本 stock 参考归档。开发机用 Node `24.22.3` 读取归档并调用真实本地服务处理器，复查范围见[实施计划](../../../dev-docs/offline-infantry-implementation-plan.md)。

| 场景 | 最小交付 | 当前证据 |
| --- | --- | --- |
| 机库试用 | 选择符合资格的 AK-12 步兵，使用现有单位试用入口。经人工验证确实缺少可达入口时，再复用机库顶栏菜单追加一项训练动作 | 找到原生试用链、权限和单位条件、任务及玩家翼。普通科技树找不到士兵。合法账号实际可达性、入场和玩家控制待人工确认 |
| Kivu 活动与排队 | 复用活动列表和原生排队。本地服务提供活动、判定资格、确定阵营并提供士兵 | 真实活动目录请求返回 19 个模式，所含步兵模式为 0。现有活动的展示契约可复用。无档案乘员时，单独清空 `requiredCrafts` 并将 `minCraftsToPlay` 置零仍会在原生入口被拒绝 |
| 临时出生槽 | 用同一局的阵容驱动现有出生列表、基地选择和确认。对局结束或取消后清除会话数据 | 已有临时槽和原生 Human 处理分支。现有槽可展示的条件已定位，实际士兵接管、美苏出生和复活待人工确认 |

## 机库试用

- `char.vromfs.bin/config/unittags.blk` 中 49 个单位指向同一训练任务，含 `ak_12`。实包商店树扫描中这 49 个单位均无普通科技树引用。训练任务位于 `mis.vromfs.bin` 的 `gamedata/missions/training/testflight/human/testflight_human_training_ground_mission.blk`，玩家翼为 `soldier_01_1`。不依赖给档案购买、研发、占用乘员槽或预置试用士兵。
- 原单位菜单 `scripts/unit/unitcontextmenu.nut` 依据 `isTestFlightAvailable(unit)` 决定展示试用动作。机库单位面板 `scripts/slotinfopanel.nut` 的 `onUnitInfoTestDrive` 使用原生 `checkQueueAndStart` 包裹 `guiStartTestflight({ unit })`。此处传客户端解析出的单位对象，保留排队中的取消确认，也保留取消操作后留在当前界面的行为。按钮应在点击时重新核对资格。试飞处理器由 `scripts/missionbuilder/testflightstate.nut` 打开并记录前一界面参数。
- `isTestFlightAvailable` 先由 `isUnitAvailableForGM` 检查 Human 类型可用性，再检查单个单位的可试用状态。对应资源为 `scripts/unit/unitstatus.nut`、`scripts/unit/unitinslotbarstatus.nut` 和 `scripts/unit/baseunittypes.nut`。Human 类型读取 `HumanEventAccess`，GUI 默认值为 `false`。`config/game_settings.blk` 同时包含有条件的 `HumanEventAccess`、`HumanOfllineMissions`，后者用档案原拼写。此次在 GUI 包内未找到后者的直接引用。项目默认开放列表未包含两者。账号有效登录、Human 类型可用、单位试用可用和机库可选中单位均需满足，真实持权账号能否满足整条路径留给人工验证。[离线默认特性](../../../packages/patcher/src/features/offline-features.ts)
- 若有真实资格的账号能试用但缺少选中士兵的入口，最小挂点候选是 `scripts/mainmenu/topmenubuttonsconfigs.nut` 中现有机库顶栏菜单，参照 `TUTORIAL` 项的 `onClickFunc` 和 `isHidden`，复用原菜单组件。由原生单位查询取得 `ak_12`，在展示和触发时检查该对象、`HumanEventAccess` 及 `isTestFlightAvailable(unit)`，再调用上述机库面板路径。工程确认时用目标 stock 核对菜单聚合、重登与资格变化时的刷新、补丁匹配及编译，并确认从训练窗和局内退出均能返回机库。当前保留为候选，未追加菜单项。
- 试用入口条件失败通常先体现为试用动作不出现。已经进入试用窗且类型锁定时，`getCantFlyText` 走 `mainmenu/unitTypeLocked`，其键在 stock `lang/menu.csv` 中可查。单个单位不可用时使用单位类型原有的试用提示。确认试用时仍检查可用性和内容包，`startTestFlight` 找不到任务元数据会断言并提前返回。返回条件检查应记录动作缺失、原版弹窗、无法开始、载入报错或只可旁观的首个现象，并保留看到的原文。正常启动走 `GM_TEST_FLIGHT` 和 `select_training_mission`，再用游戏原有退出流程返回。试用设置可能写客户端设置，人工回归应单独比较档案中的乘员、拥有及研发字段。

## 活动列表和排队

- 保留现有的 `wtmm_static.fetch_game_modes_digest` → `match.fetch_game_modes_info` → 原生活动列表 → `match.enqueue` 路径。基线对 31 号活动的真实查询返回 `displayType=regular`、`chapter=special_events`，`requiredCrafts` 含坦克。新增活动按方案以稳定 ID、现有标题展示字段和唯一的 `infdom/kivu_infdom` 资源接入。真实解析结果为 Kivu 每侧各 64 个地图预置翼。可用资源不足时，向本地维护输出缺失项，并从目录移除此活动。已经打开的旧列表仍可能排队，服务端按未知模式拒绝，玩家可重新进入活动列表刷新。[活动示例](../../../apps/server/src/game-modes/catalogue/special-events.ts) · [目录处理器](../../../apps/server/src/matching/game-modes-requests.ts) · [匹配处理器](../../../apps/server/src/matching/battle-queue-requests.ts)
- 当前 `buildModeDefinition` 会从 `requiredClass` 固定生成各队 `requiredCrafts`。`eventsmanager.nut` 的 `getCantJoinReasonData` 即使收到 `minCraftsToPlay=0` 仍调用 `checkPlayersCrafts`。后者默认检查 `checkPlayerCountryCrafts`，只有遇到符合当前队伍规则的现有乘员槽单位才比较数量；没有合格单位会走 `events/no_allowed_crafts`。空 `requiredCrafts` 可以影响 `checkRequiredUnits`，前一个检查仍在。因此活动可见和可排队需分别验收。[模式定义](../../../apps/server/src/game-modes/mode-definition.ts)
- `scripts/events/eventinfo.nut` 的 `canJoinWithoutRequireCrafts` 读取顶层 `requireCrafts`，省略时要求自备单位。对于通过真实资格检查、本局提供阵容的 Kivu 活动，可用此原生字段表达 `requireCrafts=false`。原生入口还检查可选队伍、当前单位分支、平台和资源包、活动状态等。实现须以当前模式和合格账号为范围，并确认剩余当前单位检查是否仍阻挡正常排队。界面和 `match.enqueue` 应以同一份资格和本局阵容为依据，保持匹配会话认证、活动 ID、阵营及士兵合法性检查。当前服务端仍从账号的国家乘员栏读单位，原生展示字段不改变这一点。用本局提供的阵容更新服务端 Kivu 路径，并验证不改持久化乘员栏即可开局。[排队入口](../../../apps/server/src/matching/battle-queue-requests.ts) · [匹配规则](../../../apps/server/src/battle/battle-matchmaker.ts)
- 没有认证、模式未知、已知模式缺国家时，真实处理器分别返回 `AUTH_REQ_ERROR`、`UNKNOWN_GAME_MODE`、`BAD_PARAMS`。原生排队脚本通过 `scripts/matching/api.nut` 的 `checkMatchingError` 生成错误对话框，包含本地化查询及错误消息处理。当前已证的是协议错误和 GUI 分支。Windows 实际显示的文本或回退文案仍需记录。排队离开复用原入口，确认取消后不会收到过时开局。

## 局内出生与返库

- `wto_battle/launch` 的 `battle` 字段携带 `sessionId`、`country`、`selectedSlot`（若有）及 `extraBattleSlots`。现有启动补丁将其写入 `wto.activeBattle`，并刷新乘员列表。附加槽补丁要求当前国家匹配已有国家行，按该行已有槽位追加并派发 `idInCountry`，上限为 32，空单位跳过。测试须包括当前国家和原有或空的国家槽位，避免只在能正常显示既有载具的测试档里得到通过结论。计划的两侧固定士兵分别为苏方 `ak_12`、美方 `m4a1`。进入错误阵营、会话失效或消息单位与阵容不符时，应保持拒绝且不让持久化乘员或上局临时槽补位。[开局消息](../../../apps/server/src/matching/battle-launch-notify.ts) · [客户端开局](../../../patches/gui/battle/launch-local-battle-from-queue/replace.nut) · [临时出生槽](../../../patches/gui/battle/append-extra-battle-slots/replace.nut)
- 最终 GUI 和 stock 的抽查脚本只有 `crewslist.nut` 和 `respawn.nut` 存在内容差异。最终出生脚本包含 Human 类型和步兵地图样式分支。原生 `getSelectedRequestData` 及项目的 `requestAircraftAndWeaponWithSlots` 可传当前单位、槽和基地，LocalMP 装载处理器读取单位、槽、基地和请求元数据。验收要把显示、实际完整出生请求、原生换装结果和可控制的实体关联起来。既有代码关闭单槽模式的普通附加槽生成，并会根据 `selectedSlot` 限制列表，活动若沿该配置接入，应同步验证固定士兵的槽号仍可选择。[附加槽选择](../../../apps/server/src/battle/battle-extra-slots.ts) · [单槽掩码](../../../patches/gui/battle/lock-single-slot-lineup/replace-mask.nut) · [出生请求](../../../patches/gui/battle/pass-spawn-modifications-blk/replace.nut) · [LocalMP 装载](../../../native/wto-net/src/local_mp_loadout.c)
- 出生界面已有无可用基地 `multiplayer/noRespawnBasesLeft` 和尝试出生失败 `msg/error_when_try_to_respawn` 等分支。临时槽缺失也可能表现为列表无该单位、未选中或无法提交。记录原生界面反应、当前国家、会话是否有效、槽和基地的脱敏摘要，再退出到现有活动列表重新排队。退出应删去会话展示数据。正常结算若修改档案，继续沿现有持久化事务，写盘成功后才能返回成功。临时士兵的身份、次数、选择状态只随当前会话。[结算和清理](../../../patches/gui/battle/report-local-battle-settlement/replace.nut) · [服务会话](../../../apps/server/src/battle/battle-session-store.ts)

## Windows 人工验收表

在登记的独立 WTOffline 副本和测试账号里完成。登记客户端、启动器、构建补丁集和模组版本。资料只保留脱敏摘要和必要的验收画面。所有行目前均待执行。

| 步骤 | 操作 | 通过所需观察 |
| --- | --- | --- |
| 1. 资格与入口 | 在相同隔离副本分别用具备正常步兵资格和不具备资格的本地测试账号，从机库检查现有单位试用入口 | 合格账号可选择正确士兵和试用动作。缺资格账号看不到可用动作或收到原版提示，普通载具试用仍可用。若账号合格而无选中入口，记录实际看到的菜单和当前单位，先确认候选挂点再动工程 |
| 2. 训练与恢复 | 打开 AK-12 试用，确认开始。移动、转动视角、操作装备并击中靶标。退出，返回机库后再进一次。在已排队时调用同一入口并取消退出排队 | 确认 `soldier_01_1` 可控制、命中有反馈、两次能进入及返库，取消后停留原排队。比较测试档的拥有、研发、乘员字段。异常时记录动作、资源名、报错或旁观状态 |
| 3. 活动与队列 | 分别仅启用步兵模组、组合启用和关闭后重建。按活动列表查看 Kivu。以具备步兵资格但档案未装备士兵的测试账号选择支持的阵营、排队、取消和重新排队，再用无资格账号检查 | 单开和组合只增加一个 Kivu，关闭恢复基线。合格账号可以排队，原生提示与服务结果一致。取消不触发迟到的旧开局；无资格路径不产生会话。另在缺资源的测试配置核对活动缺失、原因及普通活动可用 |
| 4. 双边出生 | 一次选苏方，一次选美方。在原生出生界面点本方士兵、固定基地和确认，阵亡后返回界面并复活 | 核对名称、队色、国家、会话、槽号、基地和实际可控制实体完全对应。若只有图标，保留请求摘要和引擎结果。记录无基地、关闭活动或会话失效时的界面结果，不把错误动作计为成功 |
| 5. 终局与回归 | 按计划观察敌方 AI、占点和两场完整对局，覆盖中途退出和正常结算。返回机库再开一局普通陆战或空战 | 临时槽与当前 Kivu 会话同生同灭，战报只结算一次。返库后持久化乘员栏正常，普通排队与出生可用。关闭模组并重建可以恢复活动列表 |

## 可复查的只读探针

在仓库根目录，使用项目 Node 24 环境，将 `WT_FINAL` 指到同版本最终五包归档的只读目录，将 `WT_STOCK` 指到同版本 stock 目录。探针只输出识别结果及协议错误，素材原文无需导出。也可按[补丁指南](../../../dev-docs/patches.md#zh-cn)在同版本包中定位上文提及的脚本和符号。

```sh
WT_FINAL=/path/to/final WT_STOCK=/path/to/stock node --input-type=module <<'NODE'
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
registerHooks({ resolve(specifier, context, next) {
  const m = /^@wto\/(\w+)$/.exec(specifier);
  return next(m ? pathToFileURL(resolve('packages', m[1], 'src/index.ts')).href : specifier, context);
}});
const { GamePack } = await import('./apps/server/src/game-data/game-pack.ts');
const { multiplayerMissions } = await import('./apps/server/src/game-data/datasets/multiplayer-missions.ts');
const { shopCountries } = await import('./apps/server/src/game-data/datasets/shop-countries.ts');
const { vehicleCatalogue } = await import('./apps/server/src/game-data/datasets/vehicle-catalogue.ts');
const { GameModes } = await import('./apps/server/src/game-modes/game-modes.ts');
const { gameModeRequests } = await import('./apps/server/src/matching/game-modes-requests.ts');
const { battleQueueRequests } = await import('./apps/server/src/matching/battle-queue-requests.ts');
const { OFFLINE_FEATURES } = await import('./packages/patcher/src/features/offline-features.ts');
const pack = (dir, name) => GamePack.open(resolve(dir, name + '.vromfs.bin'));
const final = Object.fromEntries(['char', 'mis', 'gui'].map(n => [n + '.vromfs.bin', pack(process.env.WT_FINAL, n)]));
const stockGui = pack(process.env.WT_STOCK, 'gui');
const source = { readBlk: (p, f) => final[p].readBlk(f), listFiles: p => final[p].paths() };
const blk = (b, name) => b?.blocks.find(x => x.name === name);
const value = (b, name) => b?.params.find(x => x.name === name)?.value.value;
const missions = multiplayerMissions.extract(source);
const modes = new GameModes(missions, shopCountries.extract(source), () => {}, 17);
const handlers = new Map(gameModeRequests(modes));
const call = (fn, params, userId) => fn({ params }, { authenticatedUserId: () => userId, note: () => {} });
const digest = call(handlers.get('wtmm_static.fetch_game_modes_digest'), {});
const [event] = JSON.parse(call(handlers.get('match.fetch_game_modes_info'), { byId: [31], asString: true }).modes_str);
const queue = new Map(battleQueueRequests({ gameModes: modes })).get('match.enqueue');
const features = blk(source.readBlk('char.vromfs.bin', 'config/game_settings.blk'), 'features');
const tags = source.readBlk('char.vromfs.bin', 'config/unittags.blk');
const trainingUnits = new Set(tags.blocks.filter(x => value(x, 'testFlight') === 'testFlight_human_training_ground_mission').map(x => x.name));
const training = source.readBlk('mis.vromfs.bin', 'gamedata/missions/training/testflight/human/testflight_human_training_ground_mission.blk');
function* blocks(root) {
  yield root;
  for (const child of root.blocks) yield* blocks(child);
}
const playerWing = [...blocks(training)].filter(x => x.name === 'player').flatMap(x =>
  x.params.filter(p => p.name === 'wing').map(p => p.value.value));
const vehicleFacts = vehicleCatalogue.extract(source);
const gui = final['gui.vromfs.bin'];
const testFlight = gui.readText('scripts/missionbuilder/testflight.nut');
const eventInfo = gui.readText('scripts/events/eventinfo.nut');
const events = gui.readText('scripts/events/eventsmanager.nut');
console.log({
  node: process.version, modes: digest.modes.length,
  infantryModes: digest.modes.filter(id => modes.byId(id).missions.some(x => x.path.includes('/cta/humans/'))).length,
  kivuSlots: missions.missions.kivu_infdom.playerSlots,
  event: [event.displayType, event.chapter, event.teamA.requiredCrafts[0].class],
  queueErrors: [call(queue, { game_mode_id: 31 }).error,
    call(queue, { game_mode_id: -1 }, 'fixture').error, call(queue, { game_mode_id: 31 }, 'fixture').error],
  featureChecks: ['HumanEventAccess', 'HumanOfllineMissions'].map(name => ({
    name, conditional: !!value(blk(features, name), 'condition'), offlineDefault: OFFLINE_FEATURES.includes(name),
  })),
  training: [trainingUnits.size, vehicleFacts.filter(x => x.inTechTree && trainingUnits.has(x.name)).length, playerWing],
  guiSignals: [testFlight.includes('mainmenu/unitTypeLocked'),
    /canJoinWithoutRequireCrafts[^\n]*requireCrafts/.test(eventInfo),
    events.includes('events/no_allowed_crafts')],
  changedGuiEntries: ['scripts/unit/baseunittypes.nut', 'scripts/missionbuilder/testflight.nut',
    'scripts/user/features.nut', 'scripts/events/eventsmanager.nut', 'scripts/queue/queue/queueevent.nut',
    'scripts/slotbar/crewslist.nut', 'scripts/respawn/respawn.nut']
    .filter(path => gui.fileDigest(path) !== stockGui.fileDigest(path)),
});
NODE
```

本次是归档、源码和处理器的本地探针。登录、Quirrel 编译、目标新构建、画面中的文本、实体输入和 Windows 对局仍由实施及人工验收补证。
