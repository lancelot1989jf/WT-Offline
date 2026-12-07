from "blkGetters" import get_game_params_blk

// Keep a shared contact through a full local sortie.
const contactRetentionSeconds = 86400.0

function applyAirRealisticMarkers(mission, modeName) {
  if (modeName != "air_realistic" || mission?.difficulty != "realistic" || mission?.localMP != true)
    return

  // MissionSettings uses netDifficultyBlk for this session. Copy the effective preset
  // so other client mods can still adjust the base Air Realistic settings.
  local difficulty = mission?.netDifficultyBlk
  if (difficulty == null) {
    let baseDifficulty = get_game_params_blk()?.difficulty_presets?.realistic
    if (baseDifficulty == null)
      return
    difficulty = mission.addNewBlock("netDifficultyBlk")
    difficulty.setFrom(baseDifficulty)
    difficulty.setDifficulty = baseDifficulty.baseDifficulty
  }

  // Option values from 2.61.0.58 config/gameparams.blk, difficulty_settings.
  difficulty.hudMarkers = 2
  difficulty.hudAircraftMarkersMaxDist = 3
  difficulty.hudMarkerArrows = true
  difficulty.hudMarkersBlink = false
  difficulty.hudMapAircraftMarkers = 2
  difficulty.forceAircraftVisibleOnMap = true
  difficulty.hudMapProjectileMarkers = true
  difficulty.rocketSpotting = true
  difficulty.collectiveDetection = true
  difficulty.distDetection = 2

  // These mission rules also appear in the stock Nuclear Escalation missions.
  mission.isAlwaysShowCollectiveDetectedUnits = true
  mission.useAIForCollectiveDetection = true
  mission.showUnitTooltipOnMap = true
  mission.timeToLoseInstantDetection = contactRetentionSeconds
}

return applyAirRealisticMarkers
