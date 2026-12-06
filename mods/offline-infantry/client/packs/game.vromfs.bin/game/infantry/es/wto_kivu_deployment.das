require ecs
require DagorDataBlock
require Mission
require Unit
require %game.events
require %appGame.wt_events

// The host must receive the stock spawner in its initialization frame.
[es(tag=server, on_appear, on_event=EventUnitSpawned, after=unit_init_completed_es)]
def wto_infantry_actor_ready(evt : Event;
                             eid : EntityId;
                             unit__ref : UnitRef;
                             wto_kivu_waiting_for_spawn : bool)
  let unit = unit__ref.unit
  if !wto_kivu_waiting_for_spawn || unit == null || !unit.isDelayed
    return
  using() <| $(var blk : DataBlock)
    add(blk, "eid", "{uint(eid)}")
    call_mission_action("wtoInfantryActorReady", blk)

[es(tag=server, track=isAlive, on_event=(EventUnitRespawn, EventUnitDelayedStatusChanged))]
def wto_kivu_finish_deployment(evt : Event;
                               unit__ref : UnitRef;
                               var wto_kivu_waiting_for_spawn : bool&)
  let unit = unit__ref.unit
  if !wto_kivu_waiting_for_spawn || unit == null || !unit.isAlive || unit.isDelayed
    return
  wto_kivu_waiting_for_spawn = false

// Summarize the stock navigator and capture system without driving either one.
[es(tag=server, no_order)]
def wto_kivu_capture_monitor_es(act : UpdateStageInfoAct; var wto_kivu_capture_log_at : float&)
  if act.curTime < wto_kivu_capture_log_at
    return
  wto_kivu_capture_log_at = act.curTime + 10.0
  var active : int[3]
  var moving : int[3]
  var assigned : int[3]
  var inZone : int[3]
  var owned : int[3]
  query() <| $ [es(REQUIRE=human)] (team : int; isAlive : bool; active aka unit_active : bool;
                                   ownedByPlr : EntityId;
                                   squad_member__playerEid : EntityId = INVALID_ENTITY_ID;
                                   unit__ref : UnitRef const?;
                                   human_net_phys__velocity : float3 = float3(0.0);
                                   beh_tree__capzoneOfInterest : EntityId = INVALID_ENTITY_ID)
    let owner = squad_member__playerEid != INVALID_ENTITY_ID ? squad_member__playerEid : ownedByPlr
    if team < 1 || team > 2 || !isAlive || !unit_active || !has(owner, "playerIsBot")
      return
    if unit__ref != null && (*unit__ref).unit != null && (*unit__ref).unit.isDelayed
      return
    active[team]++
    let v = human_net_phys__velocity
    if v.x * v.x + v.z * v.z >= 0.25
      moving[team]++
    if beh_tree__capzoneOfInterest != INVALID_ENTITY_ID
      assigned[team]++
    if unit__ref != null && (*unit__ref).unit != null && (*unit__ref).unit.capture_.cz != null
      inZone[team]++

  query() <| $ [es(REQUIRE=capzone__progress)] (active aka zone_active : bool; capzone__owningTeam : int)
    if zone_active && capzone__owningTeam >= 1 && capzone__owningTeam <= 2
      owned[capzone__owningTeam]++

  for team in range(1, 3)
    print("WTOffline infantry capture team={team} living={active[team]} moving={moving[team]} target={assigned[team]} inZone={inZone[team]} ownedZones={owned[team]}")
