        let isAllowedByLockedSlots = this.isWtoKivuSuppliedSoldier(unit)
          || isUnitForcedVisible || needShowLockedSlots
          || status == bit_unit_status.owned || status == bit_unit_status.empty
