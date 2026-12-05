  function isKivuPlaytest() {
    return require("nestdb").ndbTryRead(["wto", "activeBattle"])?.kivuPlaytest == true
  }

  function showKivuSpawnFailure(restored = true) {
    this.lastRequestData = null
    this.wtoLastBackup = null
    this.doRespawnCalled = false
    this.requestInProgress = false
    this.isApplyPressed = false
    this.respawnRecallTimer = -1
    this.checkReady()
    let message = restored ? "wto/offlineInfantry/spawnFailed" : "wto/offlineInfantry/spawnRestorePending"
    showInfoMsgBox(loc(message), "wto_kivu_spawn_failed", true)
  }

  function requestChangeUnitSilent() {
    // The slot and weapon selectors already update the on-screen preview.
    if (this.isKivuPlaytest()) {
      this.isSilentRequestPending = false
      return
    }
    let unit = this.getCurSlotUnit()
