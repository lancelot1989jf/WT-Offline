// Periodic telemetry and sample logging for the ground AI runtime.
options indenting = 2
options no_global_heap = true
module wto_ai_diag_common shared

require ecs
require math
require pathfinder
require %appGame.wtoai.wto_ai_types_common
require %appGame.wtoai.wto_ai_world_common

[never_inline]
def private wto_log_bot_and_cap_samples(world : WtoWorldSnap const&; bots : WtoBotSlot[64])
  var sampled = 0
  for i in range(WTO_MAX_BOTS)
    if !bots[i].used || sampled >= 2
      continue
    assume b = bots[i]
    print("WTO_AI|BOT_SAMPLE|eid={uint(b.eid)}|role={b.spec.role}|stab={b.spec.hasVertStab}|v0={b.fire.activeSpeedMps}|st={b.tactics.state}|allyD={b.crowd.nearestAllyDistM}|clust={b.crowd.clusterAllyCount}|ridge={b.tactics.onExposedRidge}|los={b.perceive.hasClearLos}|fc={b.fire.gunReady}/{b.fire.reloading}/{b.fire.lastAligned}|err={b.fire.lastAimErrDeg}|drift={b.fire.aimDriftDegSec}|mode={b.driveCmd.mode}|v={b.drive.lastVFwd}|clr={b.nav.frontClearM}/{b.nav.rearClearM}|wp={b.route.corridorIdx}/{b.route.corridorLen}|proj={b.route.lastStartOk}/{b.route.lastGoalOk}\n")
    sampled++
  for c in range(world.capCount)
    assume z = world.caps[c]
    print("WTO_AI|CAP|idx={c}|owner={z.ownerArmy}|rad={z.radius}|prog={z.progress}\n")

[never_inline]
def public wto_diag_log_telemetry(world : WtoWorldSnap const&; now : float;
                                  bots : WtoBotSlot[64]; crowd : WtoCrowdSummary const&)
  var active = 0
  var routeB = 0
  var revNow = 0
  var engNow = 0
  var dispNow = 0
  var ridgeNow = 0
  var revEvents = 0
  var ridgeWithdraws = 0
  var detours = 0
  var shots = 0
  var errSum = 0.0
  var maxErr = 0.0
  var roles : int[5]
  for r in range(5)
    roles[r] = 0
  for i in range(WTO_MAX_BOTS)
    if !bots[i].used
      continue
    assume b = bots[i]
    active++
    roles[clamp(b.spec.role, 0, 4)]++
    routeB += b.drive.routeBOwned ? 1 : 0
    revNow += b.driveCmd.mode == WTO_DRIVE_REVERSE ? 1 : 0
    engNow += b.tactics.state == WTO_STATE_SHORT_HALT ? 1 : 0
    dispNow += b.tactics.state == WTO_STATE_DISPERSE ? 1 : 0
    ridgeNow += b.tactics.onExposedRidge ? 1 : 0
    revEvents += b.nav.reverseCount
    ridgeWithdraws += b.nav.ridgeWithdrawEvents
    detours += b.route.detourCount
    shots += b.fire.shotCount
    errSum += b.fire.shotErrSumDeg
    maxErr = max(maxErr, b.fire.maxShotErrDeg)
  let avgErr = shots > 0 ? (errSum / float(shots)) : 0.0
  let jams = wto_world_active_jams(world, now)
  let nm1 = pathfinder_is_loaded_ex(1)
  print("WTO_AI|STAT|t={now}|bots={active}|roles={roles[0]}/{roles[1]}/{roles[2]}/{roles[3]}/{roles[4]}|crowd={crowd.crowdedBotCount}|maxClust={crowd.maxClusterSize}|minAllyD={crowd.minPairDistM}|dispNow={dispNow}|dispEv={crowd.disperseEvents}|ridgeNow={ridgeNow}|ridgeRevEv={ridgeWithdraws}|eng={engNow}|revNow={revNow}|revEv={revEvents}|jams={jams}|detours={detours}|shots={shots}|avgAimErr={avgErr}|maxAimErr={maxErr}|routeB={routeB}|caps={world.capCount}|nm1={nm1}\n")
  wto_log_bot_and_cap_samples(world, bots)
