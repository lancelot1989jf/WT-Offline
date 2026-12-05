  let appendWtoExtraBattleCrews = function(baseCrews) {
    let extraSlots = wtoBattle?.extraBattleSlots
    if (extraSlots == null || extraSlots.len() == 0)
      return baseCrews
    if ((wtoBattle?.country ?? "") != "" && wtoBattle.country != curCountry)
      return baseCrews
    let merged = [].extend(baseCrews)
    foreach (idx, slot in extraSlots) {
      if (merged.len() >= 32)
        break
      let unitName = slot?.unitName ?? ""
      if (unitName == "")
        continue
      merged.append(makeWtoBattleCrew(unitName, curCountry, -1 - idx, merged.len()))
    }
    return merged
  }
  let res = crewInfo.filter(@(v) v.country == curCountry)
  if (res.len() == 1)
    return res.map(
      @(countryInfo) countryInfo.__merge({
        crews = appendWtoExtraBattleCrews(
          countryInfo.crews.map(@(crew) crew.__merge({idCountry = 0}))
        )
      })
    )
