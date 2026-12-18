/**
 * Partner platform integration, end to end:
 *   onboard sub-merchant → list/inspect → delegate catalog & purchase-limit management → handle webhooks.
 *
 *   ALYTE_BASE_URL=https://alyte-sandbox-….run.app \
 *   ALYTE_PARTNER_TOKEN=<key-bound partner API token: merchant:read+merchant:write+merchant:admin> \
 *   npx tsx partner-platform.ts
 */
import { AlyteMerchant, createWebhookHandler } from '@alytegen/sdk';

const partner = new AlyteMerchant({
  baseUrl: process.env.ALYTE_BASE_URL!,
  token: process.env.ALYTE_PARTNER_TOKEN!, // key-bound partner API token — server-side only
});

// 1 · Onboard a sub-merchant account linked to your partner organization.
//     Idempotent on `externalRef`: safe to replay with identical inputs after a timeout.
//     New sub-merchants start with `liveEnabled: false` and keep their own isolated tenant & PSPs.
const created = await partner.partner.merchants.create({
  externalRef: 'venue-berlin-42',
  displayName: 'Festival Tickets Berlin',
  ownerEmail: 'owner@festival-berlin.example',
  note: 'Onboarded via platform API',
});
console.log('Linked sub-merchant:', created.tenant.id, created.tenant.accountCode, 'replay=', created.idempotentReplay);

// 2 · List and inspect your linked sub-merchants.
const { merchants } = await partner.partner.merchants.list({ status: 'active', limit: 50 });
console.log(`Active linked sub-merchants: ${merchants.length}`);
const { merchant: summary } = await partner.partner.merchants.get(created.tenant.id);
console.log('Access role:', summary.accessRole, 'billing mode:', summary.billingMode);

// 3 · Operate allowlisted catalog, inventory, purchase-limit, and webhook endpoints on a linked
//     sub-merchant using your own partner API token (`X-Alyte-Partner-Tenant`).
//     Note: each sub-merchant's own owner creates shops and links their own PSP credentials —
//     money settles directly on the merchant's PSP, never through Alyte or the partner.
const sub = partner.asPartner(created.tenant.id);
const { catalog } = await sub.catalog();
const shop = catalog[0];

if (shop) {
  const { event } = await sub.createEvent({
    merchantId: shop.id,
    title: 'Summer Open Air — Berlin',
    startsAt: '2027-07-10T18:00:00Z',
  });
  const { tier } = await sub.createTier({
    eventId: event.id,
    title: 'General admission',
    priceMinor: 4900, // integer minor units (€49.00)
    currency: shop.currency,
    kind: 'general',
    availableCount: 500,
  });
  // Set a per-customer ticket limit; `policyPatch` updates only the identifiers it names.
  await sub.setEventPurchaseLimit(event.id, {
    maxPerCustomer: 4,
    maxHeldPerCustomer: 4,
    policyPatch: { customer_id: 'direct' },
  });
  console.log('Configured tier:', tier.id, 'on sub-merchant shop:', shop.id);
} else {
  console.log('Sub-merchant has not created a shop yet — waiting on owner setup.');
}

// 4 · Handle partner volume-band notices (80% warning / 100% reached) and settled purchases.
//     Mount `onWebhook(rawBody, req.header('alyte-signature'))` on your raw-body webhook route.
export const onWebhook = createWebhookHandler(
  { secret: process.env.ALYTE_WEBHOOK_SECRET ?? 'whsec_replace_me' },
  {
    onPartnerVolumeBand: async (band, event) => {
      console.log(
        `[${event.eventId}] Partner volume band ${band.threshold}: `
          + `${band.usedMinor}/${band.limitMinor} ${band.currency} on ${band.planName} (${band.year})`,
      );
    },
    onSettled: async (payment, event) => {
      // Deduplicate by `event.eventId` inside your fulfilment transaction.
      // Basket payments include `payment.lines`; single-tier payments carry `tierId` + `quantity`.
      console.log(`[${event.eventId}] Settled ${payment.intentId} (${payment.lines?.length ?? 1} line(s))`);
    },
  },
);
