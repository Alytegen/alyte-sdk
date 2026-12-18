import { Transport, type MerchantClientOptions } from './http.js';
import { MerchantAccessRules,MerchantMemberships } from './access.js';
import type {
  BuyerSessionMint,
  CatalogMerchant,
  Merchant,
  EventItem,
  MerchantPspLink,
  Tier,
  TierKind,
  FeeBearer,
  Scheme,
  PaymentRow,
  WebhookEndpoint,
  MerchantInsights,
  MerchantBuyerWatchList,
  SeatingProvider,
  SeatingProviderInput,
  SeatingProviderTest,
  InventoryCatalog,
  InventoryLocation,
  InventoryLocationBinding,
  InventoryOccurrence,
  InventoryPool,
  PurchaseLimit,
  PurchaseLimitReadiness,
  SetPurchaseLimitInput,
  PartnerLinkStatus,
  PartnerMerchantCreateInput,
  PartnerMerchantCreateResult,
  PartnerMerchantList,
  PartnerMerchantSummary,
} from './types.js';

/**
 * Merchant integration client — drives the `/v1/integration/*` surface with a
 * console-minted API token (`merchant:read` / `merchant:write` scopes; `merchant:admin` for
 * creating or deleting shops and linking a PSP — the "full" console preset).
 *
 * SERVER-SIDE ONLY: the API token is a secret. Never ship it to a browser.
 *
 * Auth integration (the primary path): your customer is already signed in on
 * YOUR site with YOUR auth — attest them via `buyerSessions.mint()` and redirect
 * to the returned redeem link. No email round-trip; same buyer identity as the
 * magic-link fallback.
 */
export class AlyteMerchant {
  private readonly t: Transport;
  private readonly clientOpts: MerchantClientOptions;
  readonly accessRules:MerchantAccessRules;
  readonly memberships:MerchantMemberships;
  constructor(opts: MerchantClientOptions) {
    this.clientOpts = { ...opts };
    this.t = new Transport(opts);
    this.accessRules=new MerchantAccessRules(this.t);
    this.memberships=new MerchantMemberships(this.t);
  }

  /**
   * Return a delegated client acting on a linked sub-merchant account using your own partner API
   * token (`X-Alyte-Partner-Tenant` header on allowlisted `/v1/integration/*` routes).
   * Refuses chaining when called on an already-delegated client.
   */
  asPartner(merchantTenantId: string): AlyteMerchant {
    if (this.t.partnerTenantId) {
      throw new Error('Cannot chain asPartner() on an already-delegated partner client');
    }
    const target = (merchantTenantId ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(target)) {
      throw new Error('merchantTenantId must be a valid non-empty tenant identifier');
    }
    return new AlyteMerchant({ ...this.clientOpts, partnerTenantId: target });
  }

  /**
   * Partner-tier sub-merchant onboarding & management (`/v1/partner/merchants*`).
   * Runs as your own enrolled partner organization (cannot be called on an `asPartner()` client).
   */
  readonly partner = {
    merchants: {
      /**
       * Onboard a new sub-merchant account linked to your partner organization (`POST /v1/partner/merchants`).
       * Requires a key-bound API token with `merchant:admin` scope and an active partner enrolment with
       * merchant creation enabled. Idempotent on `externalRef`.
       */
      create: (input: PartnerMerchantCreateInput): Promise<PartnerMerchantCreateResult> => {
        if (this.t.partnerTenantId) {
          throw new Error('partner.merchants.create() cannot be called on a delegated asPartner() client');
        }
        return this.t.request('POST', '/v1/partner/merchants', input);
      },
      /**
       * List sub-merchant accounts linked to your partner organization (`GET /v1/partner/merchants`).
       * Requires a key-bound API token with `merchant:read` scope.
       */
      list: (opts: { status?: PartnerLinkStatus; limit?: number } = {}): Promise<PartnerMerchantList> => {
        if (this.t.partnerTenantId) {
          throw new Error('partner.merchants.list() cannot be called on a delegated asPartner() client');
        }
        const q = new URLSearchParams();
        if (opts.status) q.set('status', opts.status);
        if (opts.limit !== undefined) q.set('limit', String(opts.limit));
        const qs = q.toString();
        return this.t.request('GET', `/v1/partner/merchants${qs ? `?${qs}` : ''}`);
      },
      /**
       * Read one sub-merchant account linked to your partner organization (`GET /v1/partner/merchants/:merchantTenantId`).
       */
      get: (merchantTenantId: string): Promise<{ merchant: PartnerMerchantSummary }> => {
        if (this.t.partnerTenantId) {
          throw new Error('partner.merchants.get() cannot be called on a delegated asPartner() client');
        }
        return this.t.request('GET', `/v1/partner/merchants/${encodeURIComponent(merchantTenantId)}`);
      },
    },
  };

  /** Your tenant's full catalog: shops → events → tiers (with restriction fields). */
  catalog(): Promise<{ catalog: CatalogMerchant[] }> {
    return this.t.request('GET', '/v1/integration/catalog');
  }

  createShop(input: {
    name: string;
    geo: string;
    currency: string;
    checkout?: 'api' | 'hosted';
    checkoutUrl?: string;
    allowedSchemes?: Scheme[];
    feeBearer?: FeeBearer;
    taxRateBps?: number;
    shopType?: 'tickets' | 'goods';
  }): Promise<{ merchant: Merchant }> {
    return this.t.request('POST', '/v1/integration/merchants', input);
  }

  /**
   * Public discovery is OPT-IN and off by default. Flipping `discoverable: true`
   * publishes the shop window (events, tiers, prices, availability states — never
   * counts or PSP data) at `/v1/discovery/merchants/:id` and the ACP product feed
   * at `…/feed.jsonl`. `imageUrl` is the shop image the feed requires.
   */
  updateShopDiscovery(
    merchantId: string,
    input: { discoverable?: boolean; imageUrl?: string | null; embedOrigin?: string | null; shopType?: 'tickets' | 'goods' },
  ): Promise<{ merchant: Merchant }> {
    return this.t.request('PATCH', `/v1/integration/merchants/${encodeURIComponent(merchantId)}`, input);
  }

  /** Optional location is metadata owned by this shop; the merchant may operate it. */
  createEvent(input: { merchantId: string; title: string; kind?: 'dated' | 'product'; startsAt?: string | null; location?: { id: string; expectedRevision: number } }): Promise<{ event: EventItem }> {
    return this.t.request('POST', '/v1/integration/events', input);
  }

  /** `priceMinor` is integer minor units (cents) — the server refuses floats. */
  createTier(input: {
    eventId: string;
    title: string;
    priceMinor: number;
    currency: string;
    kind: TierKind;
    availableCount?: number;
    /** Shared counter; omit availableCount when attaching a pool. */
    poolId?: string | null;
    maxQtyPerPurchase?: number | null;
    sellable?: boolean;
    onSaleStart?: string | null;
    onSaleEnd?: string | null;
    allowedGeos?: string[] | null;
    allowedSchemes?: Scheme[] | null;
  }): Promise<{ tier: Tier }> {
    return this.t.request('POST', '/v1/integration/tiers', input);
  }

  updateTier(
    tierId: string,
    patch: {
      priceMinor?: number;
      availableCount?: number;
      poolId?: string | null;
      /** Guard sale-window edits against a concurrent location-binding change. */
      expectedOccurrenceRevision?: number;
      maxQtyPerPurchase?: number | null;
      sellable?: boolean;
      onSaleStart?: string | null;
      onSaleEnd?: string | null;
      allowedGeos?: string[] | null;
      allowedSchemes?: Scheme[] | null;
    },
  ): Promise<{ tier: Tier }> {
    return this.t.request('PATCH', `/v1/integration/tiers/${encodeURIComponent(tierId)}`, patch);
  }

  deleteTier(tierId: string): Promise<{ ok: boolean }> {
    return this.t.request('DELETE', `/v1/integration/tiers/${encodeURIComponent(tierId)}`);
  }

  deleteEvent(eventId: string): Promise<{ ok: boolean }> {
    return this.t.request('DELETE', `/v1/integration/events/${encodeURIComponent(eventId)}`);
  }

  /**
   * Set or replace the per-customer ticket limit for an event (`merchant:write`).
   * `maxPerCustomer` (`1..1000`) caps the tickets one customer can hold or buy;
   * `maxHeldPerCustomer` optionally caps unpaid tickets held at once;
   * `countWaitingWatches` decides whether queued purchases count while waiting.
   * `policy` chooses what the limit recognises a customer by, and `policyPatch` changes
   * only the identifiers it names (send one or the other).
   * PUT replaces the whole limit, and the first PUT counts the event's earlier sales.
   */
  setEventPurchaseLimit(
    eventId: string,
    input: SetPurchaseLimitInput,
  ): Promise<{ purchaseLimit: PurchaseLimit; readiness: PurchaseLimitReadiness }> {
    return this.t.request('PUT', `/v1/integration/events/${encodeURIComponent(eventId)}/purchase-limit`, input);
  }

  /**
   * Read an event's per-customer ticket limit (`null` when it has none) and how many
   * of its tickets the limit can count against a customer (`merchant:read`).
   */
  getEventPurchaseLimit(
    eventId: string,
  ): Promise<{ purchaseLimit: PurchaseLimit | null; readiness: PurchaseLimitReadiness }> {
    return this.t.request('GET', `/v1/integration/events/${encodeURIComponent(eventId)}/purchase-limit`);
  }

  /**
   * Remove an event's per-customer ticket limit (`merchant:write`).
   */
  clearEventPurchaseLimit(
    eventId: string,
  ): Promise<{ cleared: boolean }> {
    return this.t.request('DELETE', `/v1/integration/events/${encodeURIComponent(eventId)}/purchase-limit`);
  }

  /** Observed stock and base prices for one shop; not a reserved or quoted offer.
   * Read scope does not grant writes. A read/write key can also manage this inventory.
   * Fails with catalog_too_large if any source relation exceeds 2,000 rows. */
  inventoryCatalog(merchantId: string): Promise<{ catalog: InventoryCatalog }> {
    return this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/inventory`);
  }

  listLocations(merchantId: string): Promise<{ locations: InventoryLocation[] }> {
    return this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/locations`);
  }

  createLocation(merchantId: string, input: { name: string; timeZone: string }): Promise<{ location: InventoryLocation }> {
    return this.t.request('POST', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/locations`, input);
  }

  /** Existing occurrences keep their pinned version until explicitly rebound. */
  updateLocation(merchantId: string, locationId: string, input: { name: string; timeZone: string; expectedRevision: number }): Promise<{ location: InventoryLocation }> {
    return this.t.request('PATCH', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/locations/${encodeURIComponent(locationId)}`, input);
  }

  getSlot(merchantId: string, slotId: string): Promise<{ slot: InventoryOccurrence }> {
    return this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/slots/${encodeURIComponent(slotId)}`);
  }

  /** Metadata only; does not change the occurrence's start instant or inventory. */
  setSlotLocation(merchantId: string, slotId: string, input: InventoryLocationBinding): Promise<{ slot: InventoryOccurrence }> {
    return this.t.request('PUT', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/slots/${encodeURIComponent(slotId)}/location`, input);
  }

  /** Create a shared pool. With `externalRef` (your stable id, unique per tenant) the create is
   * idempotent: a repeat returns the existing pool untouched with `existing: true`. */
  createPool(input: { merchantId: string; eventId?: string | null; title: string; capacity: number; externalRef?: string }): Promise<{ pool: InventoryPool; existing?: boolean }> {
    return this.t.request('POST', '/v1/integration/pools', input);
  }

  listPools(merchantId: string): Promise<{ pools: InventoryPool[] }> {
    return this.t.request('GET', `/v1/integration/pools?merchantId=${encodeURIComponent(merchantId)}`);
  }

  /** availableCount sets remaining units, not an increment; capacity must cover holds. */
  updatePool(poolId: string, patch: { title?: string; capacity?: number; availableCount?: number }): Promise<{ pool: InventoryPool }> {
    return this.t.request('PATCH', `/v1/integration/pools/${encodeURIComponent(poolId)}`, patch);
  }

  listPsps(merchantId: string): Promise<{ psps: MerchantPspLink[] }> {
    return this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/psps`);
  }

  /**
   * Link a PSP. `secret` (your PSP secret key) is captured straight into Alyte's
   * secret store — only an opaque `credentialRef` is ever persisted or returned.
   * `publishableKey` (pk_…) is public material for the card-capture iframe.
   */
  linkPsp(
    merchantId: string,
    input: {
      psp: { id: string; name: string };
      rateBps?: number;
      isDefault?: boolean;
      secret?: string;
      publishableKey?: string;
    },
  ): Promise<{ ok: boolean; pspId: string; credentialRef?: string }> {
    return this.t.request('POST', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/psps`, input);
  }

  /**
   * The payments feed, newest first. Poll with `since` = the newest `createdAt`
   * you have seen and dedupe by `intentId`. FULFIL on `status === 'authorized'`
   * using `tierId` + `quantity` — never by price-matching. Do not advance your
   * cursor past a row that is still `pending` (it becomes `authorized` seconds
   * later and `since` would skip it) — or use webhooks, which only fire on
   * authorized and have no such race.
   */
  listPayments(opts?: { limit?: number; since?: string } | number): Promise<{ payments: PaymentRow[] }> {
    const o = typeof opts === 'number' ? { limit: opts } : (opts ?? {});
    const q = new URLSearchParams();
    if (o.limit) q.set('limit', String(o.limit));
    if (o.since) q.set('since', o.since);
    const qs = q.toString();
    return this.t.request('GET', `/v1/integration/payments${qs ? `?${qs}` : ''}`);
  }

  getPayment(intentId: string): Promise<unknown> {
    return this.t.request('GET', `/v1/integration/payments/${encodeURIComponent(intentId)}`);
  }

  /**
   * ONE buyer's queued purchases at your shops, newest first. `buyerRef` is the `byr_…` id the
   * buyer-session mint returned. Only your account is searched: the same buyer's purchases at
   * another merchant never appear. `status: 'active'` (default) returns queued, paused, firing and
   * awaiting_sca; `'all'` adds the history. Read only — cancelling stays with the buyer on Alyte's
   * page. Lets you show a signed-in buyer their waiting agents without minting a buyer session.
   */
  buyerWatches(buyerRef: string, opts: { status?: 'active' | 'all'; merchantId?: string; limit?: number; cursor?: string } = {}): Promise<MerchantBuyerWatchList> {
    const q = new URLSearchParams({ buyerRef });
    if (opts.status) q.set('status', opts.status);
    if (opts.merchantId) q.set('merchantId', opts.merchantId);
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.cursor) q.set('cursor', opts.cursor);
    return this.t.request('GET', `/v1/integration/watches?${q.toString()}`);
  }

  /** Agent adoption + per-tier watch demand for a shop (counts only — the
   *  "N in line" number; never buyer identities). */
  insights(merchantId: string): Promise<MerchantInsights> {
    return this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/insights`);
  }

  readonly webhooks = {
    /**
     * Register a payment.settled push endpoint (https; ≤3 active per account).
     * The returned `secret` (whsec_…) is shown ONLY here — store it like a
     * password and verify every delivery with `verifyWebhookSignature`.
     */
    create: (input: { url: string; description?: string }): Promise<{ webhook: WebhookEndpoint; secret: string }> =>
      this.t.request('POST', '/v1/integration/webhooks', input),
    list: (): Promise<{ webhooks: WebhookEndpoint[] }> =>
      this.t.request('GET', '/v1/integration/webhooks'),
    /** Disable an endpoint — delivery (including queued retries) stops immediately. */
    delete: (id: string): Promise<{ ok: boolean }> =>
      this.t.request('DELETE', `/v1/integration/webhooks/${encodeURIComponent(id)}`),
  };

  /**
   * The shop's seating system: the URLs Alyte calls to allocate and release seats, plus the optional
   * venue chart, seat offers and partial allocation. Every Alyte call is signed like a webhook; verify it with
   * `verifyWebhookSignature` and the signing secret.
   */
  readonly seatingProvider = {
    /** Connect or change it (admin key). `signingSecret` is returned ONCE, on the first call or with
     *  `rotateSecret`. A changed URL or secret, or enabling `partialAllocate`, needs `test()` again. */
    put: (merchantId: string, input: SeatingProviderInput): Promise<{ seatingProvider: SeatingProvider; signingSecret?: string }> =>
      this.t.request('PUT', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/seating-provider`, input),
    get: (merchantId: string): Promise<{ seatingProvider: SeatingProvider }> =>
      this.t.request('GET', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/seating-provider`),
    /** Pings every configured URL. Resolves only when all answer 2xx; otherwise throws
     *  `AlyteApiError` 409 `seating_provider_unverified` with the per-URL results in `details`. */
    test: (merchantId: string): Promise<SeatingProviderTest> =>
      this.t.request('POST', `/v1/integration/merchants/${encodeURIComponent(merchantId)}/seating-provider/test`, {}),
  };

  readonly buyerSessions = {
    /**
     * Attest YOUR authenticated user → a single-use redeem link (15-min TTL).
     * Redirect the user to `baseUrl + redeemPath`; the buyer-session cookie and
     * the shop's authorize page take over from there.
     * Unknown fields are rejected with 400 and error.details.fields.
     */
    mint: (input: {
      merchantId: string;
      email: string;
      /** The tier the buyer chose — opens the authorize page as a checkout for it. */
      tierId?: string;
      /** Ticket count hint (1–10), requires tierId; permission and tier limits still govern. */
      quantity?: number;
      /** Open Alyte's page on this event's instruction form. Must be an event of this shop. */
      eventId?: string;
      /** Seed a basket for ONE event (1–20 lines, no repeated ticket type); cannot be combined with
       *  tierId/quantity. A hint only: the buyer reviews and confirms on Alyte's page. */
      lines?: Array<{ tierId: string; quantity: number; minQuantity?: number; required?: boolean }>;
      /** Back-to-shop link, not an automatic redirect. HTTPS (local HTTP allowed);
       *  restricted to registered embed origins when configured. */
      returnUrl?: string;
      /** The buyer's language on YOUR site (BCP-47, e.g. "de" or "de-AT"), so Alyte's
       *  pages open in the same language. Presentation only. */
      lang?: string;
      /** Attest this customer's consent yourself: the session may then create a permission
       *  without Alyte's emailed code, within your account's limits. Requires a key with the
       *  `mandates:attest` scope and merchant-attested consent enabled for your account by Alyte
       *  (a contract is in place). The permission records that YOU attested it. */
      merchantAttested?: true;
      /** Your own customer for this buyer. `ref` is YOUR customer ID (1–200 characters, not blank).
       *  Alyte keeps only a keyed hash of it, scoped to this shop, and uses it to recognise the same
       *  customer for an event's purchase limit: two buyer accounts under one customer ID share
       *  one allowance. Every limit counts it unless its policy sets `customer_id: 'off'`. Send
       *  it from your server; never take it from an agent. */
      customer?: { ref?: string };
    }): Promise<BuyerSessionMint> =>
      this.t.request('POST', '/v1/integration/buyer-sessions', input),
  };
}
