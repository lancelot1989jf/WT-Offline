  WTO_INFANTRY_TRAINING = {
    text = @() "#wto/offlineInfantry/training"
    isHidden = @(...) !require("%scripts/wto/offlineinfantrytraining.nut").isAvailable()
    onClickFunc = @(_obj, _handler) require("%scripts/wto/offlineinfantrytraining.nut").openTraining()
  }
  TUTORIAL = {
