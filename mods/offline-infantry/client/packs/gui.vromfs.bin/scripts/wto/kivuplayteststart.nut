from "%appGlobals/login/loginState.nut" import isProfileReceived
from "%scripts/clientState/clientStates.nut" import isMatchingOnline
from "%scripts/matching/api.nut" import matchingApiFunc
from "%scripts/user/playerCountry.nut" import profileCountrySq, switchProfileCountry
from "%scripts/sqDagui/framework/msgbox.nut" import scene_msg_box
from "chard" import getProfileCountry
from "gameplayBinding" import isInFlight

const DEFAULT_KIVU_COUNTRY = "country_usa"

local sent = false
local hangar = null

function isKivuCountry(country) {
  return country == DEFAULT_KIVU_COUNTRY || country == "country_ussr"
}

local showMapPicker = null
showMapPicker = function(maps) {
  if (maps.len() == 0 || isInFlight())
    return

  let buttons = []
  foreach (map in maps) {
    let modeId = map.modeId
    buttons.append([$"#{map.locName}", function() {
      let country = getProfileCountry()
      matchingApiFunc("wto_battle.start_kivu_playtest", function(response) {
        if (response?.available && (response?.error ?? 0) == 0)
          return
        scene_msg_box("wto_infantry_map_failed", null, loc("wto/offlineInfantry/mapStartFailed"),
          [["#mainmenu/btnRetry", @() showMapPicker(maps)], ["cancel", @() null]], "cancel")
      }, { modeId, country })
    }])
  }
  buttons.append(["cancel", @() null])
  scene_msg_box("wto_infantry_map", null, loc("wto/offlineInfantry/chooseMap"), buttons, buttons[0][0])
}

function requestWhenReady() {
  if (sent || hangar == null || !isProfileReceived.get() || !isMatchingOnline.get() || isInFlight())
    return

  hangar.doWhenActive(function() {
    if (sent || !isProfileReceived.get() || !isMatchingOnline.get() || isInFlight())
      return

    // The respawn screen looks up crews for the client's selected country.
    if (!isKivuCountry(getProfileCountry()))
      switchProfileCountry(DEFAULT_KIVU_COUNTRY)

    let country = getProfileCountry()
    if (sent || !isKivuCountry(country))
      return
    sent = true
    hangar = null
    matchingApiFunc("wto_battle.list_infantry_playtests", function(response) {
      if (response?.available)
        showMapPicker(response?.maps ?? [])
    }, {})
  })
}

isMatchingOnline.subscribe(@(_value) requestWhenReady())
isProfileReceived.subscribe(@(_value) requestWhenReady())
profileCountrySq.subscribe(@(_value) requestWhenReady())

return {
  function requestAfterHangarLoad(handler) {
    if (sent)
      return
    hangar = handler
    requestWhenReady()
  }
}
