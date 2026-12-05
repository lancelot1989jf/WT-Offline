    wtoBlk.isSilentPreview = isSilent ? "1" : "0"
    if (wtoBattle?.kivuPlaytest == true && !isSilent)
      wtoBlk.wtoKivuSpawnReject = ERR_REJECT_AIRCRAFT_NOT_READY.tostring()
