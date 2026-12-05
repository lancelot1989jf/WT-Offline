    let wtoBattle = require("nestdb").ndbTryRead(["wto", "activeBattle"])
    let supplied = this.isKivuPlaytest() && wtoBattle?.country == country ? wtoBattle?.providedUnit : null
    let unit = supplied ?? this.getFirstSessionUnit(country)
    if (unit == null)
      return -1
    let crewsList = getCrewsListByCountry(country)
