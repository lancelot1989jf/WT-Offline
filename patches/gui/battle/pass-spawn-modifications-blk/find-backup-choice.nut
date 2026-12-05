  function openRespawnSpareWndIfNeeded(requestData) {
    if (requestData.spareUid != "")
      return false

    let crew = this.getCurCrew()
    if (crew == null)
      return false

    let unit = getAircraftByName(requestData.name)
    let canUseOnlyDailySpares = canUseOnlyDailyFreeSpares(crew.idInCountry)
    if (!canUseOnlyDailySpares && !isRespawnWithUniversalSpare(crew, unit))
      return false
