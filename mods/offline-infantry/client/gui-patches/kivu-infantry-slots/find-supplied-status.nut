  function getUnitStatus(unit, crew, country, customGameMode = null) {
    let isUnlocked = (!this.needCheckUnitUnlock || !isRequireUnlockForUnit(unit))
