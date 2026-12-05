  function getSlotbarParams() {
    let playerCountry = get_local_player_country()
    let wtoBattle = require("nestdb").ndbTryRead(["wto", "activeBattle"])
    let suppliedSoldiers = this.isKivuPlaytest() && wtoBattle?.country == playerCountry
      ? (wtoBattle?.extraBattleSlots ?? []).map(@(slot) slot.unitName)
          .filter(@(unitName) getAircraftByName(unitName)?.isHuman() ?? false)
      : null
    if (suppliedSoldiers != null)
      log($"WTOffline Kivu infantry lineup: {", ".join(suppliedSoldiers)}")
    return {
      singleCountry = playerCountry
      wtoKivuSuppliedSoldiers = suppliedSoldiers
