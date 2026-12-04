  let { isChineseVersion, isChineseHarmonized } = require("%scripts/langUtils/language.nut")
  let { getShopPriceBlk } = require("%scripts/onlineShop/onlineShopState.nut")
  let isChinese = isChineseVersion() || isChineseHarmonized()
  let priceBlk = getShopPriceBlk()
  let customFreePayName = isChinese ? priceBlk?.wtoFreePaymentLabelZh : priceBlk?.wtoFreePaymentLabelEn
  let freePayName = (type(customFreePayName) == "string" && customFreePayName != "")
    ? customFreePayName
    : (isChinese ? "直接获取" : "Direct Claim")
  items.append({
    name = freePayName
    icon = ""
    callback = @() onYuplayPurchase(product, YU2_PAY_NONE, freePayName)
  })

  let name = "yuNetwork/payMethod/other"
  items.append({
