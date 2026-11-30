/**
 * Hand-typed mirrors of the Alyte API's response shapes. Money is ALWAYS integer
 * minor units (`…Minor`) — never floats. Format for display only.
 */

export type Scheme = 'visa' | 'mastercard' | 'amex';
export type TierKind = 'general' | 'seated';
export type FeeBearer = 'buyer' | 'merchant';
export type * from './inventoryTypes.js';
export type { BasketLineInput, ReserveBasketInput, ReservationStatus, ReservationLine,
  Reservation, BasketQuoteLine, BasketQuote, ConfirmReservationInput, ConfirmReservationOutcome } from './baskets.js';

export type TierRole = 'primary' | 'addon';
/** A server-enforced add-on rule. Qualifying parent tickets must be in the same event and basket. */
export interface TierLinkRule {
  parentScope: 'any_primary_in_event' | 'specific_tiers';
  parentTierIds?: string[];
  scaling: 'per_basket' | 'per_parent_unit';
  minQty?: number;
  maxQty?: number;
  minPerParent?: number;
  maxPerParent?: number;
  parentGroupSize?: number;
}

export interface Merchant {
  id: string;
  name: string;
  geo: string;
  currency: string;
  /** 'api' = in-flow reserve/confirm; 'hosted' = discovery-only, redirect to checkoutUrl. */
  checkout?: 'api' | 'hosted';
  checkoutUrl?: string;
  allowedSchemes?: Scheme[];
  feeBearer?: FeeBearer;
  taxRateBps?: number;
  /** Public discovery opt-in (default false) — see AlyteMerchant.updateShopDiscovery. */
  discoverable?: boolean;
  imageUrl?: string;
  /** Up to three partner origins (space- or comma-separated) allowed to embed the authorize page and call the buyer API from a browser (G14, L2). */
  embedOrigin?: string;
  /** Buyer-facing wording style on the authorize page: 'tickets' (default) or 'goods'. */
  shopType?: 'tickets' | 'goods';
}

export interface EventItem {
  id: string;
  merchantId: string;
  title: string;
  /** 'dated' (default) for a scheduled event, or 'product' for a dateless product. */
  kind?: 'dated' | 'product';
  /** ISO-8601 start time, or null for a dateless product. */
  startsAt: string | null;
  /** Per-customer ticket limit on this event, when set. */
  purchaseLimit?: { maxPerCustomer: number; maxHeldPerCustomer?: number };
}

/** Per-event customer ticket limit record (`GET/PUT /v1/integration/events/:id/purchase-limit`). */
export interface PurchaseLimit {
  eventId: string;
  merchantId: string;
  maxPerCustomer: number;
  maxHeldPerCustomer?: number;
  /** Whether queued purchases count toward the limit while waiting; null when not chosen, which counts. */
  countWaitingWatches: boolean | null;
  revision: number;
  updatedBy?: string;
  updatedAt: string;
}

/** How an event's per-customer ticket limit recognises customers and how many tickets it covers. */
export interface PurchaseLimitReadiness {
  identifiers: string[];
  ticketsCounted: number;
  ticketsNotCounted: number;
}

/** Body for `AlyteMerchant.setEventPurchaseLimit`. Whole numbers only (`1..1000`); PUT replaces the whole limit. */
export interface SetPurchaseLimitInput {
  maxPerCustomer: number;
  maxHeldPerCustomer?: number;
  countWaitingWatches?: boolean;
}

export interface Tier {
  id: string;
  eventId: string;
  title: string;
  /** Integer minor units (cents). NEVER a float. */
  priceMinor: number;
  currency: string;
  kind: TierKind;
  availableCount?: number;
  /** When present, availability comes from this shared pool. Restock the pool. */
  poolId?: string;
  role?: TierRole;
  category?: string;
  categoryLabel?: string;
  countsTowardPartySize?: boolean;
  linkRule?: TierLinkRule;
  // Restrictions — all enforced server-side; undefined = unrestricted.
  maxQtyPerPurchase?: number;
  sellable?: boolean;
  onSaleStart?: string;
  onSaleEnd?: string;
  allowedGeos?: string[];
  allowedSchemes?: Scheme[];
}

/** Temporal availability, derived server-side at discovery time. */
export type AvailabilityState =
  | 'on_sale'
  | 'not_yet_on_sale'
  | 'sale_ended'
  | 'sold_out'
  | 'not_sellable';

export interface DiscoveredTier extends Tier {
  state: AvailabilityState;
  /** Seconds until worth retrying, present when the sale hasn't opened. */
  retryAfter?: number;
  /** Present when a future purchase could still serve (drop CTA). */
  authorizeUrl?: string;
}

export interface DiscoveredEvent extends EventItem {
  /** Pinned venue display metadata. Null = unknown; absent on older servers. */
  location?: { name: string; timeZone: string } | null;
  tiers: DiscoveredTier[];
}

/** A price snapshot locked at quote time; the charge must match it. */
export interface Quote {
  id: string;
  tierId: string;
  quantity: number;
  unitPriceMinor: number;
  subtotalMinor: number;
  taxMinor: number;
  processingFeeMinor: number;
  /** Alyte's fee — INVOICED to the merchant, never part of the buyer's charge. */
  agentFeeMinor: number;
  /** What the buyer's card is authorised for (depends on feeBearer). */
  chargeMinor: number;
  pspId?: string;
  feeBearer: FeeBearer;
  currency: string;
  /** ISO-8601; re-quote after this. */
  expiresAt: string;
  createdAt: string;
}

/** A perishable, oversell-proof reservation. */
export interface Hold {
  id: string;
  tierId: string;
  seatId?: string;
  quantity: number;
  status: 'held' | 'confirmed' | 'released' | 'expired';
  expiresAt: string;
  createdAt: string;
  /** Present on a partial fill (allowPartial: true). */
  requestedQuantity?: number;
  partialReason?: string;
}

/** Verified purchase authentication facts; never an assertion of liability shift. */
export type PurchaseAuthentication = (
  | { provider: 'stripe'; paymentIntentId: string; chargeId?: string }
  | { provider: 'adyen'; pspReference: string }
) & { result: string; flow?: string; version?: string; eci?: string; transactionId?: string; observedAt: string };

export interface PaymentResult {
  purchaseId?: string;
  authentication?: PurchaseAuthentication;
  intentId: string;
  status: string;
  psp?: string;
  amountMinor?: number;
  currency?: string;
  [k: string]: unknown;
}

export type ConfirmOutcome =
  | { status: 'payment_pending'; result: PaymentResult; holdStatus: 'reconcile' }
  | { status: 'settled'; result: PaymentResult; holdStatus: string }
  | { status: 'sca_required'; purchaseId: string; challenge: { expiresAt: string }; holdStatus: 'reconcile' }
  | { status: 'sca_required'; challenge: { continueToken: string; [k: string]: unknown }; holdStatus: 'held' }
  | { status: 'sca_failed'; holdStatus: 'released' };

export interface MerchantPspLink {
  pspId: string;
  name: string;
  isDefault: boolean;
  rateBps: number;
  /** Opaque reference to the merchant's vaulted PSP secret — never the secret. */
  credentialRef?: string;
  publishableKey?: string;
}

export interface CatalogMerchant extends Merchant {
  events: Array<EventItem & { tiers: Tier[] }>;
}

export interface BuyerSessionMint {
  ok: boolean;
  /** Deterministic buyer identity (byr_…) — stable across mint & magic-link logins. */
  buyerId: string;
  expiresAt: string;
  /** RELATIVE single-use redeem path — compose with your Alyte base URL and
   *  redirect your user there to drop them into the shop's authorize page. */
  redeemPath: string;
}

/** A row on the merchant payments feed (`GET /v1/integration/payments`). */
export interface PaymentLineSeat {
  seatId: string;
  section?: string;
  row?: string;
  number?: string;
  label?: string;
}

/** One priced line on a settled payment (basket or single-tier). */
export interface PaymentLine {
  lineNo: number;
  holdId?: string;
  tierId: string;
  quantity: number;
  unitPriceMinor?: number;
  subtotalMinor?: number;
  seats?: PaymentLineSeat[];
}

export interface PaymentRow {
  intentId: string;
  tenantId: string;
  merchantId: string;
  amountMinor: number;
  currency: string;
  /** 'pending' | 'authorized' | 'declined' | 'error' — FULFIL on 'authorized'
   *  (terminal for ticketing: the seat is sold and the charge is captured). */
  status: string;
  pspId?: string;
  scheme?: string;
  source?: string;
  createdBy: string;
  createdAt: string;
  /** The paid ticket tier — fulfil on THIS, never by price-matching. Absent only
   *  on legacy rows. */
  tierId?: string;
  quantity?: number;
  /** Set on a basket payment (one charge for several items/tiers). Fulfil each entry of `lines`. */
  reservationId?: string;
  /** Set when a seating provider allocated seats (Alyte's reservation id). */
  allocationId?: string;
  /** Priced lines paid for by this payment (from the quote the charge matched). */
  lines?: PaymentLine[];
  /** Stable opaque buyer reference (byr_…) — never an email. Map it to your own
   *  customer record at buyer-session mint time if you need contact details. */
  buyerRef?: string;
}

/** A registered webhook endpoint (secret is returned ONCE, at create). */
export interface WebhookEndpoint {
  id: string;
  url: string;
  status: 'active' | 'disabled';
  description?: string;
  createdAt: string;
}

/** One buyer's queued purchase at your shops (`GET /v1/integration/watches`). */
export interface MerchantBuyerWatch {
  id: string;
  /** `firing` = being bought right now; `awaiting_sca` = waiting for the buyer's bank approval;
   *  `paused` = needs the buyer on Alyte's page. Active = queued | paused | firing | awaiting_sca. */
  status: 'queued' | 'paused' | 'firing' | 'awaiting_sca' | 'fired' | 'failed' | 'cancelled' | 'expired';
  merchantId: string;
  /** The Alyte tier id, as in the integration catalogue. */
  tierId: string;
  /** Absent when the tier or event no longer exists. */
  tierTitle?: string;
  eventTitle?: string;
  quantity: number;
  fillPolicy?: 'single' | 'keep_waiting';
  minQuantity?: number;
  filledQuantity?: number;
  remainingQuantity?: number;
  cumulativeChargeMinor?: number;
  agentId: string;
  createdAt: string;
  expiresAt?: string;
  /** Why a queued purchase is waiting, as the dispatcher last decided. */
  waitingReason?: 'access_window' | 'price_target' | 'stock' | 'whole_party' | 'purchase_limit';
  /** When the buyer's next opening starts (with `access_window`). */
  nextEligibleAt?: string;
}

/** A page of one buyer's queued purchases; pass `nextCursor` back as `cursor` for the next page. */
export interface MerchantBuyerWatchList {
  watches: MerchantBuyerWatch[];
  nextCursor?: string;
}

/** Agent adoption + per-tier watch demand for one shop (counts only). */
export interface MerchantInsights {
  agents: { total: number; alyte: number; byoa: number; readyToBuy: number };
  watches: Array<{
    tierId: string;
    tierTitle: string;
    eventTitle: string;
    queued: number;
    paused: number;
    fired: number;
    failed: number;
    cancelled: number;
    expired: number;
    /** Why queued requests wait, as the dispatcher last decided. Absent on older servers. */
    waiting?: { stock: number; whole_party: number; price_target: number; access_window: number };
  }>;
}

/** The shop's seating-system connection. The signing secret is never part of it. */
export interface SeatingProvider {
  merchantId: string;
  allocateUrl: string;
  releaseUrl: string;
  /** Venue chart: enables seat requests (sections, rows, traits). */
  chartUrl?: string;
  /** Held seat offers the agent chooses from. */
  offersUrl?: string;
  /** Whether a seated basket may come back reduced or with a line dropped. */
  partialAllocate: boolean;
  status: 'pending' | 'verified';
  verifiedAt?: string;
  lastTestError?: string;
  updatedAt: string;
}

export interface SeatingProviderInput {
  allocateUrl: string;
  releaseUrl: string;
  /** `null` removes it. */
  chartUrl?: string | null;
  offersUrl?: string | null;
  partialAllocate?: boolean;
  rotateSecret?: boolean;
}

export interface SeatingProviderPing { ok: boolean; status?: number; error?: string }

export interface SeatingProviderTest {
  verified: true;
  seatingProvider: SeatingProvider;
  allocate: SeatingProviderPing;
  release: SeatingProviderPing;
  chart?: SeatingProviderPing;
  offers?: SeatingProviderPing;
  /** Chart problems that do not block verification (e.g. a group no ticket type can fill). */
  chartWarnings?: string[];
}
