from "dagor.fs" import file_exists
from "%scripts/dagui_library.nut" import getAircraftByName
from "%scripts/missionBuilder/testFlightState.nut" import guiStartTestflight
from "%scripts/queue/queueManager.nut" import checkQueueAndStart
from "%scripts/unit/unitStatus.nut" import isTestFlightAvailable
from "%scripts/user/features.nut" import hasFeature

function findTrainingUnit() {
  if (!hasFeature("HumanEventAccess") || !file_exists("levels/hvg_training_ground.bin")
      || !file_exists("content/pkg_infantry/res/pkg_infantry_characters/game_logic.grp")
      || !file_exists("content/pkg_infantry/res/pkg_infantry_equipment/items.dxp.bin"))
    return null
  let unit = getAircraftByName("ak_12")
  return unit != null && isTestFlightAvailable(unit) ? unit : null
}

function openTraining() {
  if (findTrainingUnit() == null)
    return
  checkQueueAndStart(function() {
    let unit = findTrainingUnit()
    if (unit != null)
      guiStartTestflight({ unit })
  }, null, "isCanNewflight")
}

return { isAvailable = @() findTrainingUnit() != null, openTraining }
