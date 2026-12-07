from "nestdb" import ndbTryRead
from "%rGui/globalState.nut" import isInFlight
from "%rGui/hudState.nut" import isPlayingReplay, isSpectatorMode
from "%rGui/utils/cacheDasScriptForView.nut" import getDasScriptByPath
from "%rGui/globals/ui_library.nut" import *

return function() {
  let watch = [isInFlight, isPlayingReplay, isSpectatorMode]
  if (!isInFlight.get() || isPlayingReplay.get() || isSpectatorMode.get()
      || ndbTryRead(["wto", "activeBattle"])?.modeName != "air_realistic")
    return { watch }

  local script = null
  try {
    script = getDasScriptByPath("%rGui/wto/airrealisticenemyids.das")
  }
  catch (_error) {
    // Leave the native nameplates and tactical map available if the canvas fails to load.
  }
  if (script == null)
    return { watch }

  return {
    watch
    size = FLEX
    rendObj = ROBJ_DAS_CANVAS
    script
    drawFunc = "draw"
    setupFunc = "setup_data"
    textColor = Color(255, 139, 129, 255)
    backColor = Color(24, 8, 8, 220)
    fontSize = 16
  }
}
