// null means stock slot handling. An empty string means the local slot cannot use a backup.
function getWtoBackupSource(slot, unit) {
  let vehicles = require("nestdb").ndbTryRead(["wto", "activeBattle"])?.backups?.vehicles
  if (vehicles == null || unit == null || !(unit.name in vehicles) || !is_bit_set(getBrokenSlotsMask(), slot))
    return null
  if (isSpareAircraftInSlot(slot) || is_bit_set(getDisabledByMatchingSlotsMask(), slot))
    return ""
  if (hasDailyFreeSpares())
    return "daily"
  if (vehicles[unit.name] > 0)
    return "vehicle"
  return getUniversalSparesForUnit(unit).len() > 0 ? "item" : ""
}

function canRespawnWithUniversalSpares(crew, unit) {
  let wtoSource = getWtoBackupSource(crew.idInCountry, unit)
  if (wtoSource != null)
    return wtoSource != ""
  if (!hasFeature("ActivateUniversalSpareInBattle"))
