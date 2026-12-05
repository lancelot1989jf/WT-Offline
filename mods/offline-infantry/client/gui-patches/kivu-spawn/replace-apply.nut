    else if (this.canChangeAircraft && !this.isApplyPressed) {
      if (canRequestAircraftNow())
        this.doSelectAircraft()
      else if (this.isKivuPlaytest() && !this.requestInProgress)
        showInfoMsgBox(loc("wto/offlineInfantry/spawnNotReady"), "wto_kivu_spawn_not_ready", true)
    }
