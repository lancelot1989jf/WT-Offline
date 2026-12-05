  wtoKivuSuppliedSoldiers = null

  function isWtoKivuSuppliedSoldier(unit) {
    return (unit?.isHuman() ?? false)
      && (this.wtoKivuSuppliedSoldiers?.contains(unit.name) ?? false)
  }

  function getUnitStatus(unit, crew, country, customGameMode = null) {
    let supplied = this.isWtoKivuSuppliedSoldier(unit)
    let isUnlocked = (supplied || !this.needCheckUnitUnlock || !isRequireUnlockForUnit(unit))
