/**
 * Local GJN Marketplace web service (`/trade.gaijin.net` and `trade.gaijin.net` host). Lets players browse and buy all 466 stock marketplace coupons
 * (vehicles, skins, decals, attachables, pilot/unlocks) with GJN, depositing coupons into
 * `extInventory` and pushing `mrpc.generic_notify` (`inventory.changed`) to active game clients.
 */
import { gjnText } from '../store/redeem-codes.ts';
import { DEFAULT_FREE_PAYMENT_LABEL } from '../store/store-tuning.ts';
import type { BlkBlock } from '@wto/blk';
import type { AccountStore } from '../accounts/account-store.ts';
import type { LocalizedText } from '../game-data/datasets/unit-names.ts';
import type { PlayerProfiles } from '../profile/player-profiles.ts';
import { balanceOf } from '../profile/profile-currency.ts';
import { externalInventoryItems } from '../profile/profile-external-inventory.ts';
import { ownsVehicle } from '../profile/profile-hangar.ts';
import { ownsResource } from '../profile/profile-resources.ts';
import { earnedUnlocks } from '../profile/profile-unlocks.ts';
import type { Service, ServiceRequest, ServiceResponse } from '../transport/exchange.ts';
import {
  createStaticWebSite,
  jsonResponse,
  parseJsonBody,
  requireWebActionAccount,
  selectWebViewAccount,
} from '../web-ui/web-helpers.ts';
import { buyFreeMarketplaceCoupon, buyMarketplaceCoupon } from './inventory-rules.ts';
import type { InventoryCatalogue } from './itemdef-catalogue.ts';
import type { MarketplaceListing } from './itemdef-types.ts';
import { sellMarketplaceCoupon, sellProceedsCents, type MarketSellOutcome } from './marketplace-sell.ts';
import type { MarketplaceTuning } from './marketplace-tuning.ts';

const MARKET_WEB = createStaticWebSite(new URL('./web/', import.meta.url));

export class MarketplaceService implements Service {
  readonly name = 'marketplace';
  readonly #accounts: AccountStore;
  readonly #profiles: PlayerProfiles;
  readonly #catalogue: InventoryCatalogue;
  readonly #notifyInventoryChanged: () => void;
  readonly #maxPerPurchase: number;
  readonly #sellFeeRate: number;
  readonly #freePaymentLabel: LocalizedText;

  constructor(
    accounts: AccountStore,
    profiles: PlayerProfiles,
    catalogue: InventoryCatalogue,
    notifyInventoryChanged: () => void,
    tuning: Pick<MarketplaceTuning, 'maxPerPurchase' | 'sellFeeRate'>,
    freePaymentLabel: LocalizedText = DEFAULT_FREE_PAYMENT_LABEL,
  ) {
    this.#accounts = accounts;
    this.#profiles = profiles;
    this.#catalogue = catalogue;
    this.#notifyInventoryChanged = notifyInventoryChanged;
    this.#maxPerPurchase = tuning.maxPerPurchase;
    this.#sellFeeRate = tuning.sellFeeRate;
    this.#freePaymentLabel = freePaymentLabel;
  }

  accepts(request: ServiceRequest): boolean {
    return request.originalHost === 'trade.gaijin.net'
      || request.path === '/trade.gaijin.net'
      || request.path.startsWith('/trade.gaijin.net/');
  }

  handle(request: ServiceRequest): ServiceResponse {
    const subPath = request.path.startsWith('/trade.gaijin.net')
      ? (request.path.slice('/trade.gaijin.net'.length) || '/')
      : request.path;

    if (subPath === '/api/state' && request.method === 'GET') return this.#state(request);
    if (subPath === '/api/buy' && request.method === 'POST') return this.#buy(request);
    if (subPath === '/api/sell' && request.method === 'POST') return this.#sell(request);

    return MARKET_WEB.serve(subPath, `marketplace web (${request.query.get('n') ?? 'index'})`)
      ?? { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: 'Not found', logNotes: { summary: `marketplace 404: ${subPath}` } };
  }

  #state(request: ServiceRequest): ServiceResponse {
    const account = selectWebViewAccount(this.#accounts, request.query.get('userId'));
    const profile = account ? this.#profiles.profileOf(account.userId) : undefined;
    const balance = profile ? balanceOf(profile) : { silverLions: 0, goldenEagles: 0, gjnCents: 0 };

    const heldCounts = new Map<number, number>();
    if (profile) {
      for (const item of externalInventoryItems(profile)) {
        heldCounts.set(item.itemDefId, (heldCounts.get(item.itemDefId) ?? 0) + item.quantity);
      }
    }
    const unlockedSet = profile ? earnedUnlocks(profile) : new Set<string>();

    const listings = this.#catalogue.marketplaceListings().map((listing) => ({
      ...listing,
      sellCents: sellProceedsCents(listing.gjnCostCents, this.#sellFeeRate),
      couponCount: heldCounts.get(listing.itemdefId) ?? 0,
      alreadyActivated: profile ? isListingAlreadyActivated(profile, listing, unlockedSet) : false,
    }));

    return jsonResponse({
      accounts: this.#accounts.all().map((a) => ({ userId: a.userId, login: a.login, nick: a.nick })),
      currentUserId: account?.userId ?? '',
      balance,
      sellFeeRate: this.#sellFeeRate,
      freePaymentLabel: this.#freePaymentLabel,
      listings,
    }, `marketplace state (${account?.userId ?? 'no-account'})`);
  }

  #sell(request: ServiceRequest): ServiceResponse {
    const body = parseJsonBody(request.body);
    const account = requireWebActionAccount(this.#accounts, body.userId);
    if (!account) {
      return jsonResponse({ ok: false, message: { zh: '没有找到这个账号，请先在右上角选择账号。', en: 'Account not found. Pick an account at the top right first.' } }, 'marketplace sell: unknown account');
    }
    const itemdefId = Number(body.itemdefId ?? 0);
    const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
    let outcome: MarketSellOutcome = { ok: false, reason: 'NOT_FOUND' };
    this.#profiles.updateWhen(account.userId, (saved) => {
      outcome = sellMarketplaceCoupon(saved, this.#catalogue, itemdefId, quantity, this.#sellFeeRate);
      return outcome.ok;
    });
    const result = outcome as MarketSellOutcome;
    if (!result.ok) {
      return jsonResponse({ ok: false, message: { zh: '库存里没有足够的这张兑换券。', en: 'Not enough of this coupon in your inventory.' } }, `marketplace sell ${itemdefId}: ${result.reason}`);
    }
    this.#notifyInventoryChanged();
    const amount = gjnText(result.creditedCents);
    return jsonResponse({
      ok: true,
      message: { zh: `已卖给系统 ×${quantity}，到账 ${amount} GJN（已扣 ${Math.round(this.#sellFeeRate * 100)}% 手续费）。`, en: `Sold ${quantity} to the system for ${amount} GJN (after the ${Math.round(this.#sellFeeRate * 100)}% fee).` },
    }, `marketplace sell ${itemdefId} x${quantity} (+${amount} GJN)`);
  }

  #buy(request: ServiceRequest): ServiceResponse {
    const body = parseJsonBody(request.body);
    const account = requireWebActionAccount(this.#accounts, body.userId);
    if (!account) {
      return jsonResponse({ ok: false, message: { zh: '没有找到这个账号，请先在右上角选择账号。', en: 'Account not found. Pick an account at the top right first.' } }, 'marketplace buy: unknown account');
    }

    const itemdefId = Number(body.itemdefId ?? 0);
    const rawQuantity = body.quantity === undefined ? 1 : Number(body.quantity);
    if (!Number.isSafeInteger(itemdefId) || itemdefId <= 0 || !Number.isSafeInteger(rawQuantity) || rawQuantity < 1 || rawQuantity > this.#maxPerPurchase) {
      return jsonResponse({ ok: false, message: { zh: `请求无效：每次购买 1～${this.#maxPerPurchase} 张。`, en: `Invalid request: buy 1 to ${this.#maxPerPurchase} coupons at a time.` } }, 'marketplace buy: bad params');
    }
    if (body.payMethod !== undefined && body.payMethod !== 'gjn' && body.payMethod !== 'free') {
      return jsonResponse({ ok: false, message: { zh: '不支持这种支付方式。', en: 'Unsupported payment method.' } }, 'marketplace buy: bad payMethod');
    }
    const isFree = body.payMethod === 'free';
    const quantity = rawQuantity;
    const listing = this.#catalogue.marketplaceListing(itemdefId);
    if (!listing) return jsonResponse({ ok: false, message: { zh: '没有找到这张兑换券。', en: 'Coupon not found.' } }, `marketplace buy: unknown ${itemdefId}`);

    let errorReason: 'NOT_FOUND' | 'NOT_ENOUGH_GJN' | undefined;
    this.#profiles.updateWhen(account.userId, (saved) => {
      const res = isFree
        ? buyFreeMarketplaceCoupon(saved, this.#catalogue, itemdefId, quantity, this.#maxPerPurchase)
        : buyMarketplaceCoupon(saved, this.#catalogue, itemdefId, quantity, this.#maxPerPurchase);
      if (!res.ok) {
        errorReason = res.reason;
        return false;
      }
      return true;
    });

    if (errorReason === 'NOT_ENOUGH_GJN') {
      return jsonResponse({
        ok: false,
        message: {
          zh: `GJN 不够。可直接点「${this.#freePaymentLabel.zh}」，或在商店的"兑换码"页用 GJN 充值码补充。`,
          en: `Not enough GJN. Use "${this.#freePaymentLabel.en}" or a GJN code on the Redeem tab of the store.`,
        },
      }, `marketplace buy ${itemdefId}: NOMONEY`);
    }
    if (errorReason) {
      return jsonResponse({ ok: false, message: { zh: '购买失败。', en: 'Purchase failed.' } }, `marketplace buy ${itemdefId}: ${errorReason}`);
    }

    this.#notifyInventoryChanged();
    const costSummary = isFree ? 'free' : `${gjnText(listing.gjnCostCents * quantity)} GJN`;
    return jsonResponse(
      { ok: true, message: buySuccessMessage(listing, quantity, isFree, this.#freePaymentLabel) },
      `marketplace buy ${itemdefId} x${quantity} (${costSummary})`,
    );
  }
}

function buySuccessMessage(
  listing: MarketplaceListing,
  quantity: number,
  isFree: boolean,
  freePaymentLabel: LocalizedText,
): LocalizedText {
  return isFree
    ? {
        zh: `已通过「${freePaymentLabel.zh}」获得「${listing.title.zh}」兑换券 ×${quantity}，已放进游戏库存，可在机库的"道具 → 库存"里使用。`,
        en: `Claimed ${quantity} × "${listing.title.en}" coupon via "${freePaymentLabel.en}". It is in your inventory (Items → Inventory in the hangar).`,
      }
    : {
        zh: `已购买「${listing.title.zh}」兑换券 ×${quantity}，已放进游戏库存，可在机库的"道具 → 库存"里使用。`,
        en: `Bought ${quantity} × "${listing.title.en}" coupon. It is in your inventory (Items → Inventory in the hangar).`,
      };
}

function isListingAlreadyActivated(profile: BlkBlock, listing: MarketplaceListing, unlockedSet: ReadonlySet<string>): boolean {
  switch (listing.category) {
    case 'vehicle':
      return ownsVehicle(profile, listing.targetKey);
    case 'skin':
    case 'decal':
    case 'attachable':
      return ownsResource(profile, listing.targetKey);
    case 'unlock':
      return unlockedSet.has(listing.targetKey);
  }
}
