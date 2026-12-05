    debugTableData(this.lastRequestData)
    if (this.isKivuPlaytest()) {
      this.showKivuSpawnFailure()
      return
    }
    this.lastRequestData = null
    if (!checkObj(this.guiScene["char_connecting_error"]))
