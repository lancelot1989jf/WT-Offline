from "%appGlobals/login/loginState.nut" import isProfileReceived
from "%scripts/clientState/clientStates.nut" import isMatchingOnline
from "%scripts/matching/api.nut" import matchingApiFunc
from "%scripts/user/playerCountry.nut" import profileCountrySq, switchProfileCountry
from "chard" import getProfileCountry
from "gameplayBinding" import isInFlight

const DEFAULT_KIVU_COUNTRY = "country_usa"

local sent = false
local hangar = null

function isKivuCountry(country) {
  return country == DEFAULT_KIVU_COUNTRY || country == "country_ussr"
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
    matchingApiFunc("wto_battle.start_kivu_playtest", @(_response) null, { country })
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
