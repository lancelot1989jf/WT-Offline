  matchingApiFunc("match.enqueue", cb, params)
}

// WTOffline: rebuild a DataBlock sent by the local server as { p = [[name, type, value]], b = [[name, node]] }.
// The type ("t", "i", "r", "b") travels with each value because the engine reads ints and reals with typed getters.
function wtoBlkFromWire(blk, node) {
  foreach (param in (node?.p ?? [])) {
    let [name, kind, value] = param
    // Aircraft loadouts can send several native addModification entries in one block.
    if (kind == "t")
      blk.addStr(name, value.tostring())
    else
      blk[name] <- kind == "i" ? value.tointeger()
        : kind == "r" ? value.tofloat()
        : value == true
  }
  foreach (child in (node?.b ?? []))
    wtoBlkFromWire(blk.addNewBlock(child[0]), child[1])
  return blk
}

// WTOffline: start a local battle pushed by the local server (mrpc.generic_notify, from = "wto_battle").
// The service sends the complete mission settings; the client hosts the battle as a LocalMP session.
function onWtoBattleNotify(ev) {
  if (ev?.func != "launch" || isInFlight())
    return
  let DataBlock = require("DataBlock")
  let { ndbWrite, ndbExists, ndbDelete } = require("nestdb")
  let guiMis = require("guiMission")
  let { set_game_mode } = require("mission")
  let { GM_DOMINATION } = require("%globalScripts/gameModeNativeConsts.nut")
  let { reset_cur_mission_mode } = require("%appGlobals/ranks_common_shared.nut")
  let { notifyQueueLeave } = require("%scripts/queue/queueManager.nut")
  let destroySessionScripted = require("%scripts/matchingRooms/destroySessionScripted.nut")
  let { invalidateCrewsList } = require("%scripts/slotbar/crewsList.nut")
  let { guiStartFlight } = require("%scripts/missions/startMissionsList.nut")
  let { currentCampaignMission } = require("%scripts/missions/missionsStates.nut")
  let lobbyStates = require("%scripts/matchingRooms/lobbyStates.nut")
  let { setSessionLobbySettings, switchSessionLobbyStatus } = require("%scripts/matchingRooms/sessionLobbyManager.nut")

  notifyQueueLeave({})
  let providedUnit = ev.battle?.providedUnit
  if (providedUnit != null) {
    let { isUnitAvailableForGM } = require("%scripts/unit/unitInSlotbarStatus.nut")
    let unit = getAircraftByName(providedUnit)
    let localKivu = ev.battle?.kivuPlaytest == true && ev.battle?.modeName == "wto_offline_infantry_kivu_combined"
    let canUseUnit = localKivu ? (unit?.isHuman() ?? false) : isUnitAvailableForGM(unit, GM_DOMINATION)
    if (!canUseUnit) {
      scene_msg_box("wto_infantry_unavailable", null, loc("mainmenu/unitTypeLocked"), [["ok", @() null]], "ok")
      return
    }
  }
  destroySessionScripted("on start wto local battle")
  ndbWrite(["wto", "activeBattle"], ev.battle)
  if (ndbExists(["wto", "battleLog"]))
    ndbDelete(["wto", "battleLog"])
  invalidateCrewsList(true)

  let misBlk = wtoBlkFromWire(DataBlock(), ev.mission)
  misBlk._gameMode = GM_DOMINATION
  let lobby = ev.lobby
  lobby.mission._gameMode <- GM_DOMINATION

  currentCampaignMission.set(misBlk.name)
  set_game_mode(GM_DOMINATION)
  setSessionLobbySettings(lobby, true, false)
  switchSessionLobbyStatus(lobbyStates.IN_SESSION)
  reset_cur_mission_mode()
  guiMis.select_training_mission(misBlk)
  reset_cur_mission_mode()
  guiStartFlight()
}

// WTOffline: forget the battle record when the session ends outside a battle (left before loading).
require("%sqStdLibs/helpers/subscriptions.nut").addListenersWithoutEnv({
  SessionDestroyed = function(_p) {
    if (!isInFlight()) {
      let { ndbExists, ndbDelete } = require("nestdb")
      if (ndbExists(["wto", "activeBattle"])) {
        ndbDelete(["wto", "activeBattle"])
        require("%scripts/slotbar/crewsList.nut").invalidateCrewsList(true)
      }
    }
  }
})

require("%scripts/matching/serviceNotifications/mrpc.nut").mnSubscribe("wto_battle", onWtoBattleNotify)

matchingRpcSubscribe("match.notify_clusters_changed", onClustersChanged)
