from "%appGlobals/login/loginState.nut" import isProfileReceived
from "%scripts/clientState/clientStates.nut" import isMatchingOnline
from "%scripts/matching/api.nut" import matchingApiFunc
from "chard" import getProfileCountry
from "gameplayBinding" import isInFlight

local sent = false
local hangar = null

function requestWhenReady() {
  if (sent || hangar == null || !isProfileReceived.get() || !isMatchingOnline.get() || isInFlight())
    return

  hangar.doWhenActive(function() {
    if (sent || !isMatchingOnline.get() || isInFlight())
      return
    sent = true
    hangar = null
    matchingApiFunc("wto_battle.start_kivu_playtest", @(_response) null, { country = getProfileCountry() ?? "" })
  })
}

isMatchingOnline.subscribe(@(_value) requestWhenReady())
isProfileReceived.subscribe(@(_value) requestWhenReady())

return {
  function requestAfterHangarLoad(handler) {
    if (sent)
      return
    hangar = handler
    requestWhenReady()
  }
}
