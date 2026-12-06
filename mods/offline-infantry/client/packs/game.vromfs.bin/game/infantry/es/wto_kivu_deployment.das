require ecs
require Unit
require %appGame.wt_events

// Arm the stock capture AI after the host has actually placed this soldier.
[es(tag=server, on_appear, on_event=EventUnitDelayedStatusChanged, after=unit_init_completed_es)]
def wto_kivu_finish_deployment(evt : Event;
                               unit__ref : UnitRef;
                               var wto_kivu_waiting_for_spawn : bool&;
                               var wto_kivu_spawn_position : float3&;
                               var beh_tree__enabled : bool&;
                               wto_kivu_infantry_bot : bool = false)
  let unit = unit__ref.unit
  if !wto_kivu_waiting_for_spawn || unit == null || !unit.isAlive || unit.isDelayed
    return
  wto_kivu_waiting_for_spawn = false
  wto_kivu_spawn_position = unit.pos
  if wto_kivu_infantry_bot
    beh_tree__enabled = true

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
  query() <| $ [es(REQUIRE=wto_kivu_infantry_bot)] (unit__ref : UnitRef;
                                                   team : int;
                                                   wto_kivu_waiting_for_spawn : bool;
                                                   wto_kivu_spawn_position : float3;
                                                   beh_tree__capzoneOfInterest : EntityId = INVALID_ENTITY_ID)
    let unit = unit__ref.unit
    if team < 1 || team > 2 || wto_kivu_waiting_for_spawn || unit == null || !unit.isAlive || unit.isDelayed
      return
    active[team]++
    let travel = unit.pos - wto_kivu_spawn_position
    if travel.x * travel.x + travel.z * travel.z >= 25.0
      moving[team]++
    if beh_tree__capzoneOfInterest != INVALID_ENTITY_ID
      assigned[team]++
    if unit.capture_.cz != null
      inZone[team]++

  query() <| $ [es(REQUIRE=capzone__progress)] (active aka zone_active : bool; capzone__owningTeam : int)
    if zone_active && capzone__owningTeam >= 1 && capzone__owningTeam <= 2
      owned[capzone__owningTeam]++

  for team in range(1, 3)
    print("WTOffline Kivu capture team={team} living={active[team]} leftSpawn={moving[team]} target={assigned[team]} inZone={inZone[team]} ownedZones={owned[team]}")
