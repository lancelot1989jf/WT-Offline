  let { ndbTryRead } = require("nestdb")
  let wtoBattle = ndbTryRead(["wto", "activeBattle"])
  let makeWtoBattleCrew = @(unitName, country, id, slot) {
    id
    idCountry = 0
    idInCountry = slot
    country
    aircraft = unitName
    isEmpty = 0
    trainedSpec = { [unitName] = 2 }
    trained = [unitName]
    skillPoints = 0
    lockedTillSec = 0
    isLocked = 0
  }
  let wtoCountry = wtoBattle?.country ?? ""
  let localKivu = wtoBattle?.kivuPlaytest == true && wtoBattle?.modeName == "wto_offline_infantry_kivu_combined"
  if (wtoBattle?.providedUnit != null && wtoCountry != "") {
    let countryInfo = crewInfo.findvalue(@(row) row.country == wtoCountry) ?? { country = wtoCountry }
    let crews = []
    foreach (slot in (wtoBattle?.extraBattleSlots ?? [])) {
      if (crews.len() >= 32)
        break
      let unit = getAircraftByName(slot.unitName)
      if ((unit?.unitType.isAvailable() ?? false) || (localKivu && (unit?.isHuman() ?? false)))
        crews.append(makeWtoBattleCrew(slot.unitName, wtoCountry, -1 - crews.len(), crews.len()))
    }
    return [countryInfo.__merge({ crews })]
  }

  if (crewInfo.len() <= 1)
