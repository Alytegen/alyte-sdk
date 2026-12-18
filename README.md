# @alytegen/sdk

TypeScript client for [Alyte](https://alytegen.com) — the authority layer that lets a buyer
hand an AI agent a bounded mandate (spend cap, shop, expiry) and lets a merchant sell to that
agent on the merchant's **own** payment provider. Alyte never holds funds: money settles
between the buyer and the merchant's Stripe or Adyen account.

- Zero runtime dependencies. Node ≥ 18 (built-in `fetch`). ESM.
- Hand-typed against the server's own schemas; every refusal is an `AlyteApiError` with a
  stable `code`.
- Money is **integer minor units** everywhere (`4900` = €49.00). Floats are refused.

```bash
npm install @alytegen/sdk
```

## Entry points

| Export | Credential | Runs where | Does |
|---|---|---|---|
| `AlyteMerchant` | API token (console → API keys) | your server only | shops, events, tiers, PSP links, buyer-session mint, payments visibility, partner sub-merchant onboarding & `asPartner()` delegation |
| `AlyteAgent` | agent JWT | your agent runtime | discover → quote → hold → confirm |
| `createWebhookHandler` / `verifyWebhookSignature` | webhook secret | your server | signed, at-least-once purchase & partner volume-band events with typed dispatch |
| `exchangeBuyerSession` / `createBuyerClient` / `openConsent` / `openChallenge` from `@alytegen/sdk/browser` | bounded buyer bearer | partner browser/chat | isolated consent and challenge continuation, then buy/watch/list/revoke within existing authority |

The browser entry arrived in 0.4.0; **0.10.0** is the current release (see [New in 0.10.0](#new-in-0100)). See [the chat integration](./BROWSER.md) for setup,
cookie-independent consent, reconnecting and handling uncertain purchases.

## Merchant: onboard in four calls

```ts
import { AlyteMerchant } from '@alytegen/sdk';

const alyte = new AlyteMerchant({ baseUrl: ALYTE_URL, token: API_TOKEN });

const { merchant } = await alyte.createShop({ name: 'Nova Live', geo: 'DE', currency: 'EUR' });
await alyte.linkPsp(merchant.id, {                 // YOUR Stripe — money settles to YOU
  psp: { id: 'stripe', name: 'Stripe' }, isDefault: true,
  secret: MY_STRIPE_SK,                            // vaulted; only an opaque reference persists
  publishableKey: MY_STRIPE_PK,                    // powers the buyer's card-capture frame
});
const { event } = await alyte.createEvent({ merchantId: merchant.id, title: 'Warsaw', startsAt: '2026-11-04T19:00:00Z' });
const { tier }  = await alyte.createTier({ eventId: event.id, title: 'GA', priceMinor: 4900, currency: 'EUR', kind: 'general', availableCount: 500 });
```

## Partner platforms: onboard and operate sub-merchants

Enrolled platform and reseller partners can onboard sub-merchant accounts (when `PARTNER_ONBOARDING_ENABLED`
is enabled on the deployment) and act on linked sub-merchants with their own key-bound partner API token
(when `PARTNER_ACCESS_ENABLED` is enabled):

```ts
const partner = new AlyteMerchant({ baseUrl: ALYTE_URL, token: PARTNER_ADMIN_API_TOKEN });

// 1. Idempotently create a linked sub-merchant account (starts with liveEnabled: false)
const { tenant, link } = await partner.partner.merchants.create({
  externalRef: 'venue-42',
  displayName: 'Festival Tickets Berlin',
  ownerEmail: 'owner@festival-berlin.example',
});

// 2. List or read your linked sub-merchants
const { merchants } = await partner.partner.merchants.list({ status: 'active' });

// 3. Operate allowlisted catalog/webhook/limit endpoints on a linked sub-merchant
const sub = partner.asPartner(tenant.id); // sends X-Alyte-Partner-Tenant
const { catalog } = await sub.catalog();
await sub.setEventPurchaseLimit(eventId, { maxPerCustomer: 4, policyPatch: { customer_id: 'off' } });
```

`asPartner()` clients cannot be chained and cannot call `partner.merchants.*`. Delegation covers
allowlisted catalog, inventory, purchase-limit, and webhook routes (subject to the sub-merchant's
granted access role — `integrator` or `operator`). Each sub-merchant keeps its own isolated tenant,
shops, and PSP credentials; Alyte never holds or routes funds. Advisory annual volume-band notices
(`partner.volume_band` at 80% `warning` and 100% `reached`) dispatch through `onPartnerVolumeBand`
in `createWebhookHandler`. See [`examples/partner-platform.ts`](./examples/partner-platform.ts).

## Inventory management

Available since SDK 0.6.0.

The merchant can operate the venue and own its inventory. One API credential with
`merchant:read` and `merchant:write` manages both. A location is optional place and
time-zone metadata under the shop, not a separate account.

```ts
const { location } = await alyte.createLocation(merchant.id, {
  name: 'Our theatre', timeZone: 'Europe/London',
});
const { event: show } = await alyte.createEvent({
  merchantId: merchant.id, title: 'Evening show', startsAt: '2027-05-01T20:00:00+01:00',
  location: { id: location.id, expectedRevision: location.revision }, // optional
});
const { pool } = await alyte.createPool({
  merchantId: merchant.id, eventId: show.id, title: 'General admission', capacity: 100,
});
await alyte.createTier({
  eventId: show.id, title: 'Adult', kind: 'general', priceMinor: 2500, currency: 'EUR', poolId: pool.id,
});
await alyte.createTier({
  eventId: show.id, title: 'Child', kind: 'general', priceMinor: 1500, currency: 'EUR', poolId: pool.id,
});
const { catalog: observation } = await alyte.inventoryCatalog(merchant.id);
// Both prices draw from one counter. The observation is not a reservation or quote.
```

Use `listPools` and `updatePool` to inspect or edit shared capacity. `availableCount`
sets remaining stock; it is not an increment. Omit it when only renaming a pool.
Pooled tiers cannot be restocked individually, and the server refuses capacity below
outstanding holds. `updateTier` still controls price, sale windows and sellability.

`listLocations`, `updateLocation`, `getSlot` and `setSlotLocation` manage optional
place metadata. Location changes require the revision you read. Existing occurrences
keep their pinned location version until explicitly rebound. Rebinding or clearing
a location does not reschedule the event. Pass `expectedOccurrenceRevision` to
`updateTier` when a sale-window edit depends on the slot's location; stale edits
return `commerce_schedule_conflict` and should be refreshed before retrying.

`inventoryCatalog` reports current base prices and stock, with no private buyer or
agent allow-lists. Its disabled generic transaction capabilities describe that
observation; they do not disable the merchant's stock-management methods. It fails
with `catalog_too_large` if any source relation exceeds 2,000 rows, including private
eligibility rows. `listLocations` has a separate 2,000-row bound. Neither returns a
truncated result.

Use `setEventPurchaseLimit`, `getEventPurchaseLimit` and `clearEventPurchaseLimit` to
cap the tickets one customer can hold or buy across an event (`maxPerCustomer`, optional
`maxHeldPerCustomer` for unpaid holds, and optional `countWaitingWatches` for queued
purchases). `PUT` replaces the whole limit, and the first `PUT` counts earlier sales on
the event. `policy` chooses what the limit recognises a customer by; to change one
identifier of an existing limit, send `policyPatch` (for example
`{ customer_id: 'off' }`) and not the whole policy a read returned.

## Access rules and membership

Available since SDK 0.7.0; requires a server at or after sandbox revision
`alyte-sandbox-00133-v77`. Use a backend credential with `merchant:read` and
`merchant:write`. The console exposes the same flow to account owners.

An access rule grants an early window before a tier's general-sale opening. Create a
draft, review its current impact, then schedule it:

```ts
const { program } = await alyte.memberships.createProgram(merchant.id, {
  requestId: crypto.randomUUID(), name: 'Members', levels: ['Gold', 'Platinum'],
});
const { rule } = await alyte.accessRules.createDraft(merchant.id, {
  requestId: crypto.randomUUID(), offerId: tier.id, name: 'Member presale',
  audience: { kind: 'membership', programId: program.id, levels: ['Gold', 'Platinum'] },
  opensAt: '2027-05-01T09:00:00+01:00',
  closesAt: '2027-05-01T10:00:00+01:00', // must end by the tier's general-sale opening
});
const preview = await alyte.accessRules.preview(merchant.id, rule.id);
// Show preview.impact, preview.timeZone and the window to the operator for review.
const publication = {
  requestId: crypto.randomUUID(), expectedRevision: rule.revision, previewId: preview.id,
};
// Persist publication before dispatch; reuse exactly this input after an uncertain response.
const scheduled = await alyte.accessRules.schedule(merchant.id, rule.id, publication);
```

Persist **each** mutation's request UUID and input before dispatch. Exact replays are safe;
changed input requires a new UUID. `access_conflict` means refresh and review again.
Drafts remain inactive. To cancel, call `preview(shopId, ruleId, 'cancel')`, then
`cancel` with that preview ID, the current rule revision and a new request UUID.
Published rules cannot be edited.

The merchant supplies verified membership for the **Alyte buyer ID** returned as
`buyerId` by `buyerSessions.mint`. Store a mapping from your authenticated customer's
internal ID to this returned value, scoped to the Alyte account. Passing your own customer
ID directly will not match the buyer's Alyte agent. Obtain the identity during your existing
signed-in hand-off; never derive or guess it from an email address.

```ts
const session = await alyte.buyerSessions.mint({
  merchantId: merchant.id, email: user.email,
});
const evidence = {
  requestId: crypto.randomUUID(), sourceRevision: 1, level: 'Gold',
  validFrom: '2027-01-01T00:00:00Z', validUntil: '2028-01-01T00:00:00Z',
  evidenceRef: 'membership-system:record-123', revoked: false,
};
await alyte.memberships.upsert(merchant.id, program.id, session.buyerId, evidence);
// Revoke using a new requestId, a strictly greater sourceRevision, and revoked: true.
```

Levels are explicit, with no implied hierarchy. Membership does not grant payment permission.
Other audiences are `{ kind: 'everyone' }` and
`{ kind: 'scheme', schemes: ['amex'] }`; card eligibility uses the actual saved instrument.
Issuer claims and free-text loyalty claims are not accepted. All times require explicit offsets.
Impact counts are observations of access, not stock forecasts or guaranteed queue positions.

Deleting an offer archives its rules in the read API. `accessRules.list` omits them, so
they do not consume the active list's limit. `accessRules.get` still returns their historical
definition and revision with `status: 'archived'`; archived rules cannot be edited or published.

## Hand a signed-in customer to their agent

Your users already have accounts with you. Your server attests one of them and redirects;
they land authenticated on the shop's authorize page and grant their agent a mandate that
Alyte enforces on every purchase.

```ts
const s = await alyte.buyerSessions.mint({ merchantId: merchant.id, email: user.email });
res.redirect(ALYTE_URL + s.redeemPath);            // single-use, 15-minute link
```

Two kinds of session, decided by how you mint:

- **Ordinary** (above): the buyer can act inside permission they already granted. Creating or
  widening permission asks them to confirm a 6-digit code Alyte emails them, typed into Alyte's
  own screen — never into yours.
- **Merchant-attested** — for merchants Alyte staff have enabled under contract — lets the buyer
  create a permission **without the code**, within the ceilings staff set for your shop, because
  you vouch for your signed-in, email-verified customer. It needs a key holding only
  `mandates:attest` (the console offers **attest verified customers only** once enabled):

  ```ts
  const attesting = new AlyteMerchant({ baseUrl: ALYTE_URL, token: process.env.ALYTE_ATTEST_KEY! });
  const s = await attesting.buyerSessions.mint({ merchantId: merchant.id, email: user.email, merchantAttested: true });
  ```

  The buyer sees "Set up by {your shop}" on that agent and can revoke it. A grant outside the
  ceilings answers `403 merchant_consent_ceiling_exceeded` and Alyte's screen falls back to the
  buyer's own code; without the enablement, the mint answers `403 merchant_consent_not_enabled`.

## Queue a buyer's agent and show their place in line

Available since SDK 0.8.0 (requires a server with `GET /v1/buyer/watch-capabilities`). From the browser entry point,
with the bounded buyer bearer:

```ts
import { createBuyerClient, observeWatch } from '@alytegen/sdk/browser';

const buyer = createBuyerClient({ baseUrl: ALYTE_URL, bearer });
// Save the whole instruction (never the bearer) BEFORE sending; resend the SAME one after a timeout.
const instruction = {
  requestId: crypto.randomUUID(),
  agentId,
  request: { kind: 'ticketing' as const, tierId, quantity: 2 },
  condition: { kind: 'price_at_or_below' as const, maxChargeMinor: 10_000, currency: 'EUR' as const },
  expiresAt: '2026-12-01T12:00:00Z',
};
await saved.put(instruction);
const { watch } = await buyer.createWatch(instruction);

const stop = new AbortController();
observeWatch({ client: buyer, watchId: watch.id, signal: stop.signal,
  onUpdate: (w) => render(w.queue),             // { place: { kind, position, requestsAhead }, waitingReason, … }
  onError: (_e, last, stopped) => showStale(last, stopped) });
```

`maxChargeMinor` is the most the buyer pays **for the whole charge**, tax and buyer fees included;
equality qualifies. `{ kind: 'available' }` buys as soon as the units are there. An older server
refuses `createWatch` — it never falls back to the legacy `watch()`, which would drop the condition.

The place comes from Alyte's dispatcher, never from counting a list: one place per request (four
tickets are one place), counted within the capacity the requests compete for and within the
buyer's access window (`queue.phaseLabel`). The order is oldest first; a smaller request may be
served past an older, larger one at most three times, then the line holds for it. A request
waiting on its own price target has no place until it qualifies. A place is not a reservation or
a promise of tickets.

## Receive purchases

```ts
import { createWebhookHandler } from '@alytegen/sdk';

const handler = createWebhookHandler(
  { secret: ALYTE_WEBHOOK_SECRET },
  {
    onSettled:           async (evt) => issueTickets(evt),   // runs at least once — make it idempotent
    onWatchFailed:       async (evt) => notifyBuyer(evt),
    onPartnerVolumeBand: async (evt) => logVolumeBand(evt),  // 80% warning / 100% reached for partners
  },
);
```

## Agent: the buy path

```ts
import { AlyteAgent } from '@alytegen/sdk';

const agent = new AlyteAgent({ baseUrl: ALYTE_URL, token: AGENT_JWT });
const quote = await agent.quote({ tierId, quantity: 2 });        // price locked until expiresAt
const hold  = await agent.reserve({ tierId, quantity: 2 });      // oversell-proof, auto-releasing
const out   = await agent.confirm(hold.id,
  { quoteId: quote.id, instrumentToken, scheme: 'visa', geo: 'DE' },
  { idempotencyKey: crypto.randomUUID() });                      // retries never double-charge
```

No amount is passed at confirm — the charge is the locked quote. A spend-cap refusal means
the buyer's mandate said no: surface it, don't retry.

## Agent: baskets with one payment

Available since SDK 0.8.0. Use `reserveBasket`, `getReservation`, `quoteReservation`,
`confirmReservation`, `releaseReservation` and `resolveBasketSca` for the existing
`/v1/reservations/*` API. Reading a reservation requires `payments:read`; the other
methods require `payments:write`. Discovery also exposes tier `role`, `category`,
`countsTowardPartySize` and `linkRule` so an agent can include required parent tickets.

```ts
const reservation = await agent.reserveBasket({
  lines: [{ tierId: adultTierId, quantity: 2 }, { tierId: childTierId, quantity: 1 }],
  scheme: 'visa', geo: 'DE',
});
const quote = await agent.quoteReservation(reservation.id);
// Persist the reservation ID, these inputs and the key BEFORE confirming.
const input = { quoteId: quote.id, instrumentToken, scheme: 'visa' as const, geo: 'DE' };
const options = { idempotencyKey: crypto.randomUUID() };
const outcome = await agent.confirmReservation(reservation.id, input, options);
if (outcome.status === 'settled' && outcome.result.status === 'authorized'
    && outcome.reservationStatus === 'confirmed') {
  // The complete basket was paid and confirmed.
}
```

A basket holds 1–20 lines from one merchant in one currency, atomically. In 0.8.0 every line
must fit in full; the preview adds baskets that may shrink within limits you set and seat
requests (see [New in 0.9.0](#new-in-090)). The server enforces link rules,
party-size limits, add-on permission and spending caps across the whole basket.
The `BasketQuote` has `lines` and one `chargeMinor`; it has no single `unitPriceMinor`.

Both confirmation and SCA resolution return the complete `ConfirmReservationOutcome`,
including HTTP 402 business outcomes. `sca_required` keeps the basket held; continue
the original challenge with `resolveBasketSca(continueToken, outcome)` using the
same authenticated agent and the server's verified challenge flow. `sca_failed`
releases it. A settled decline is a known refusal. `payment_pending`, or a settled
error with `reservationStatus: 'reconcile'`, needs payment recovery; do not fulfil,
release stock, or create a new purchase to retry it. Ordinary API refusals still
throw `AlyteApiError` with their code and details.

The client never retries automatically. After a lost confirmation response, reuse
the saved reservation, inputs and idempotency key. Reserve is not idempotent: retrying
it creates another hold. If a buyer abandons a known unpaid basket, call
`releaseReservation(reservation.id)`; the server refuses release during payment.
See [`examples/agent-basket.ts`](./examples/agent-basket.ts) for a runnable example.

## New in 0.10.0

- **Partner sub-merchant onboarding & management (`AlyteMerchant.partner.merchants`):** `create` (idempotent on `externalRef`), `list`, and `get` over `/v1/partner/merchants*` with key-bound partner API tokens, plus `PartnerMerchantCreateInput`, `PartnerMerchantCreateResult`, `PartnerMerchantSummary`, `PartnerMerchantList`, `PartnerMerchantTenant`, and `PartnerLink`.
- **Delegated partner operations (`AlyteMerchant.asPartner`):** `partner.asPartner(merchantTenantId)` (or `MerchantClientOptions.partnerTenantId`) sends `X-Alyte-Partner-Tenant` on allowlisted `/v1/integration/*` routes without chaining.
- **Partner volume-band webhooks:** `PartnerVolumeBand`, `PartnerVolumeBandThreshold`, and `onPartnerVolumeBand` on `handleWebhook` / `createWebhookHandler` for `partner.volume_band` advisory notices (`warning` at 80%, `reached` at 100%).
- **Per-customer purchase-limit identity & policy patches:** `buyerSessions.mint({ customer: { ref } })`, `BuyerSessionMint.customerRefRecorded`, `PurchaseLimitPolicy`, `PurchaseLimit.policy`, and `SetPurchaseLimitInput.policy` / `policyPatch`.
- **Basket settlement line detail (from 0.9.1):** `PaymentLine`, `PaymentLineSeat`, and `reservationId`, `allocationId`, and `lines` on `PaymentRow` and `PaymentSettled`.

## New in 0.9.0

Baskets that may shrink, seat requests, seat offers and the seating connection. The stable
environment runs these features since 2026-11-28.

**Baskets that may shrink.** A line may carry `minQuantity` (fewest units worth having),
`required: false` (the line may be left out) and `step` (keep a multiple, e.g. `2` for pairs).
Alyte reserves the largest basket that fits the stock, the link rules and the buyer's
permission, in your line order. `reservation.lineOutcomes` lists every requested line as
`filled`, `reduced` or `dropped` with a `reason`; `reservation.lines` holds only what was reserved.

```ts
const reservation = await agent.reserveBasket({ lines: [
  { tierId: adultTierId, quantity: 4, minQuantity: 2, step: 2 },
  { tierId: parkingTierId, quantity: 1, required: false },
] });
for (const o of reservation.lineOutcomes ?? []) console.log(o.tierId, o.status, o.quantity, o.reason);
```

**Seat requests.** On a seated ticket type whose shop has a verified venue chart, a line may carry
`seatRequest` instead of exact `seats`. `limits` are enforced (`sections`, `rows`, `traits`,
`together`, `allowSplit`, `blockSize`); `preferences` only rank what the limits allow.
`blockSize: 2` (pairs only) needs `allowSplit: true`.

**Seat offers.** Reserve with `deferAllocation: true`, then `requestOffers(reservation.id)` returns
up to five sets of concrete seats, held for at most 60 seconds (`holdMs`, `deadline`).
`selectOffer(reservation.id, offerId)` puts the chosen seats on the reservation; then quote and
confirm as usual. One offer set is open per buyer and event; asking again replaces it. After the
deadline the call is refused with `seating_offer_expired`: ask for new offers, never assume the seats.

```ts
const held = await agent.reserveBasket({ deferAllocation: true, lines: [{ tierId, quantity: 2,
  seatRequest: { limits: { sections: ['A'], together: true, allowSplit: false } } }] });
const { offers } = await agent.requestOffers(held.id, { maxOffers: 3 });
const reservation = await agent.selectOffer(held.id, offers[0]!.offerId);
```

**Browser (`@alytegen/sdk/browser`).** `buyBasket` lines take the same `minQuantity`, `required`,
`step` and `seatRequest`; the result adds `lineOutcomes` and, when Alyte's agent chose between
offers, `seatDecision`. A retry with the saved `attemptId` buys the same resolved basket or is
refused with `basket_result_unavailable`: show that as final, never start a new buy for it.
`watch` and `createWatch` take `lines` for a basket bought when it goes on sale
(`watchCapabilities().basketLines` says whether the server supports it).

**Merchant.** `seatingProvider.put / get / test` connect your seating system, including the
optional `chartUrl`, `offersUrl` and `partialAllocate`. `buyerSessions.mint` takes `eventId` and
`lines` to open Alyte's page on one event with a basket already filled in.

## Current API and console capabilities

SDK **0.8.0** adds:
- **Per-event customer ticket limits (`AlyteMerchant`):** `setEventPurchaseLimit`, `getEventPurchaseLimit` and `clearEventPurchaseLimit`, plus idempotent pool creation via `createPool({ externalRef })`.
- **All-or-nothing basket checkout (`AlyteAgent`):** `reserveBasket`, `getReservation`, `quoteReservation`, `confirmReservation`, `releaseReservation` and `resolveBasketSca`, plus tier `role`, `category`, `categoryLabel`, `countsTowardPartySize` and `linkRule` on discovery/catalogue reads.
- **Buyer queue place & price targets (`@alytegen/sdk/browser`):** `watchCapabilities`, `createWatch`, `getWatch` and `observeWatch`, plus `watches[].waiting` on `AlyteMerchant.insights`.
- **Buyer-present bank challenge continuation (`@alytegen/sdk/browser` & webhooks):** `openChallenge`, `purchase`, `resumePurchase` and `cancelPurchase` (with `authenticationRetry` on `BuyerPurchaseState`, `awaiting_sca` on `BuyerWatch`, and `onWatchActionRequired` on `createWebhookHandler`; server-side buyer-present payment flags remain gated on deployment qualification).

SDK **0.7.0** added merchant-controlled early access: `accessRules` (`list`, `get`,
`createDraft`, `updateDraft`, `preview`, `schedule`, `cancel`) and `memberships`
(`createProgram`, `upsert`). **0.6.0** added inventory management: shared pools (`createPool`, `listPools`, `updatePool`),
optional venue locations with pinned versions (`createLocation`, `listLocations`, `updateLocation`,
`getSlot`, `setSlotLocation`, `createEvent({ location })`) and a read-only `inventoryCatalog`
observation. **0.5.0** typed the merchant-attested mint (`merchantAttested: true`), alongside the browser
entry point and the typed tier-create restrictions (`onSaleStart`, `onSaleEnd`, `maxQtyPerPurchase`,
`sellable`, `allowedGeos`, `allowedSchemes` — put them in the initial `createTier` call so a
scheduled tier is never briefly on sale).

The console offers **attest verified customers only** while Alyte staff have enabled contracted
consent for your organization; that key holds only `mandates:attest`, and a read/write key does
not include it. Permission creation for everyone else goes through Alyte's consent screen with the
emailed code — there is no API for your code to create or widen a buyer's spending authority, by
design. Alyte's server runs Node 22; this SDK supports Node 18 and later.

## Learn more

- [QUICKSTART.md](./QUICKSTART.md) — the walkthrough with every call explained.
- [`examples/reference-merchant/server.ts`](./examples/reference-merchant/server.ts) — a
  complete, one-file merchant server: hand-off, webhook receipt, exactly-once fulfilment,
  and a diagnostic endpoint for when something goes wrong.
- [`examples/merchant-onboard.ts`](./examples/merchant-onboard.ts),
  [`examples/partner-platform.ts`](./examples/partner-platform.ts),
  [`examples/agent-buy.ts`](./examples/agent-buy.ts) — the onboarding, partner platform, and agent buy paths, runnable.
- Issues and questions: <https://github.com/Alytegen/alyte-sdk/issues>.

## License

MIT — see [LICENSE](./LICENSE).
