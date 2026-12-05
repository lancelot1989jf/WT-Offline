register_gui_handler("RespawnHandler", RespawnHandler)

function wtoKivuSpawnResult(data) {
  let handler = wtoKivuDeployingHandler?.ref()
  wtoKivuDeployingHandler = null
  if (handler == null || !handler.isValid())
    return
  if (data?.success == 1)
    handler.completeWtoRespawn()
  else
    handler.showKivuSpawnFailure(data?.restored == 1)
}

function wtoSubscribeKivuSpawn() {
  let { g_hud_event_manager } = require("%scripts/hud/hudEventManager.nut")
  g_hud_event_manager.subscribe("wtoLocalMpKivuSpawn", wtoKivuSpawnResult)
}

wtoSubscribeKivuSpawn()
require("%sqStdLibs/helpers/subscriptions.nut").add_event_listener("HudEventManagerReset",
  @(_) wtoSubscribeKivuSpawn())
eventbus_subscribe("on_mission_started_mp", function(_) { wtoKivuDeployingHandler = null })
