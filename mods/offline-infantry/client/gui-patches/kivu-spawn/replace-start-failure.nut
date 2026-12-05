    let _taskId = this.sendWtoAircraftAndWeaponRequest(requestData, false)
    if (_taskId < 0) {
      set_aircraft_accepted_cb(null, null);
      if (this.isKivuPlaytest())
        this.showKivuSpawnFailure()
    }
    else {
