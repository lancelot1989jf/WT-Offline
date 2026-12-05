    if (this.isKivuPlaytest()) {
      if (wtoKivuDeployingHandler?.ref() != null)
        return
      if (!doRespawnPlayer()) {
        this.showKivuSpawnFailure()
        return
      }
      wtoKivuDeployingHandler = this.weakref()
      this.doRespawnCalled = true
      return
    }

    log("doRespawnPlayer called")
    this.doRespawnCalled = doRespawnPlayer()
    if (!this.doRespawnCalled) {
      this.onApply()
      showInfoMsgBox(loc("msg/error_when_try_to_respawn"), "error_when_try_to_respawn", true)
      return
    }
    this.completeWtoRespawn()
  }

  function completeWtoRespawn() {
    if (respawnWndState.beforeFirstFlightInSession)
