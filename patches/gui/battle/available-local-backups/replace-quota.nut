function getDailyFreeSparesLeftCount() {
  let { ndbTryRead } = require("nestdb")
  let daily = ndbTryRead(["wto", "activeBattle"])?.backups?.daily
  if (daily == null)
    return getNumFreeSparesPerDay() - getNumFreeSparesUsed()
  let used = ndbTryRead(["wto", "battleLog", "dailyBackupsUsed"]) ?? 0
  return max(0, daily - used)
}
