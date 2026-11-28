import type { Hold, PaymentResult, Quote, Scheme } from './types.js';

export interface SeatRowRange {
  from?: string;
  to?: string;
  exclude?: string[];
}

export interface SeatRequestLimits {
  zones?: string[];
  sections?: string[];
  rows?: Record<string, SeatRowRange>;
  traits?: { require?: string[]; exclude?: string[] };
  together?: boolean;
  allowSplit?: boolean;
  blockSize?: number;
}

export interface SeatRequestPreferences {
  zoneOrder?: string[];
  rowPosition?: 'front' | 'middle' | 'back';
  traits?: { prefer?: string[]; avoid?: string[] };
  tradeoff?: 'cheaper' | 'better_seats' | 'balanced';
}

export interface SeatRequest {
  limits: SeatRequestLimits;
  preferences?: SeatRequestPreferences;
}

export interface AllocatedSeat {
  seatId: string;
  section?: string;
  row?: string;
  number?: string;
  label?: string;
  traits?: string[];
}

/** One requested tier in a basket. Repeated tiers are merged when no per-line limits/seats are given. */
export interface BasketLineInput {
  tierId: string;
  /** Whole units, 1..999 per submitted line. */
  quantity: number;
  /** BSR-1 · fewest acceptable units if retained; defaults to quantity. */
  minQuantity?: number;
  /** BSR-1 · false permits dropping this line; defaults to true. */
  required?: boolean;
  /** D14 · retained quantity must be a positive multiple of step. */
  step?: number;
  /** SB-4b · exact chosen seat ids (provider-seated tiers only; mutually exclusive with seatRequest). */
  seats?: string[];
  /** BSR-3 · structured seat limits & preferences (provider-seated tiers with verified chart). */
  seatRequest?: SeatRequest;
}

export interface ReserveBasketInput {
  /** 1..20 lines from one merchant, in one currency. */
  lines: BasketLineInput[];
  scheme?: Scheme;
  geo?: string;
  /** BSR-4a · reserve counts without immediate seat allocation so offers can be requested first. */
  deferAllocation?: boolean;
}

export interface RequestSeatOffersInput {
  /** Maximum offers to return (default 3, max 5). */
  maxOffers?: number;
  /** Maximum hold duration in milliseconds (default 60000, max 60000). */
  maxHoldMs?: number;
}

export interface SeatOfferLine {
  lineNo: number;
  tierId: string;
  status: 'filled' | 'reduced' | 'dropped';
  quantity: number;
  seats: AllocatedSeat[];
  reason?: string;
}

export interface SeatOffer {
  offerId: string;
  adjacency: 'together' | 'split';
  lines: SeatOfferLine[];
}

export interface SeatOfferSet {
  offerSetId: string;
  reservationId: string;
  holdMs: number;
  deadline: string;
  offersLimited?: boolean;
  chartVersion?: string;
  offers: SeatOffer[];
}

export type ReservationStatus = 'held' | 'confirmed' | 'released' | 'expired' | 'reconcile';

/** A reservation line is a hold; reconcile protects stock while a payment is uncertain. */
export interface ReservationLine extends Omit<Hold, 'status'> {
  tenantId: string;
  reservationId?: string;
  status: ReservationStatus;
  confirmToken?: string;
  seats?: AllocatedSeat[];
  /** 1-based position of this line in the reservation. */
  lineNo?: number;
}

export interface Reservation {
  id: string;
  tenantId: string;
  merchantId: string;
  /** Derived from the lines, including reconciliation protection. */
  status: ReservationStatus;
  lines: ReservationLine[];
  /** Original number of lines; fewer remaining lines means an incomplete basket. */
  lineCount?: number;
  expiresAt: string;
  createdAt: string;
  confirmToken?: string;
  /** Every line you asked for, including dropped ones; `lines` holds only what was reserved.
   *  Present when a line carried `minQuantity`, `required: false` or `step`. */
  lineOutcomes?: BasketLineOutcome[];
  /** Seats held in several zones while offers are open; they are not reserved lines until an offer is selected. */
  provisionalClaims?: ProvisionalClaim[];
}

/** Why a line was reduced or dropped. Treat an unknown value as a generic reason. */
export type BasketLineOutcomeReason =
  | 'sold_out' | 'not_available' | 'shared_capacity' | 'per_purchase_limit' | 'link_rule' | 'step'
  | 'spend_cap' | 'addon_cap' | 'addon_not_permitted' | 'party_quantity_limit' | 'purchase_limit'
  | 'held_limit' | 'mandate_scope' | 'no_adjacent_seats' | 'seats_unavailable' | 'no_matching_seats'
  | (string & {});

/** What happened to one requested line of a basket that allowed a smaller result. */
export interface BasketLineOutcome {
  tierId: string;
  requestedQuantity: number;
  minQuantity: number;
  required: boolean;
  /** Units reserved; 0 when dropped. */
  quantity: number;
  status: 'filled' | 'reduced' | 'dropped';
  reason?: BasketLineOutcomeReason;
}

export interface ProvisionalClaim {
  lineNo: number;
  primaryTierId?: string;
  tierIds: string[];
  quantity: number;
  status: 'held' | 'promoted' | 'released' | 'expired';
}

/** How Alyte's agent picked between held seat offers. Structured only: no free text is recorded. */
export interface SeatDecision {
  version: 1;
  chooserKind: 'rules' | 'model';
  modelId?: string;
  fallbackReason?: string;
  chosenOfferId: string;
  chosenProbability: number;
  offerCount: number;
  chosen: {
    offerId: string;
    totalPriceMinor: number;
    currency: string;
    adjacency: 'together' | 'split';
    seatCount: number;
    section?: string;
    sectionLabel?: string;
    row?: string;
    traits: string[];
    seats: AllocatedSeat[];
  };
  alternatives: Array<Record<string, unknown>>;
  decidedAt: string;
}

export interface BasketQuoteLine {
  lineNo: number;
  tierId: string;
  holdId?: string;
  quantity: number;
  unitPriceMinor: number;
  subtotalMinor: number;
}

/** One locked total, with per-line prices. A basket has no single unit price or tier ID. */
export interface BasketQuote extends Omit<Quote, 'tierId' | 'unitPriceMinor'> {
  reservationId: string;
  lines: BasketQuoteLine[];
}

/** The server derives the amount and authority from the quote and authenticated principal. */
export interface ConfirmReservationInput {
  quoteId: string;
  instrumentToken: string;
  scheme: Scheme;
  geo: string;
}

/** Fulfil only a settled/authorized result with confirmed inventory. An error result
 * with reconcile inventory is uncertain, not a known decline or permission to re-charge. */
export type ConfirmReservationOutcome =
  | { status: 'settled'; result: PaymentResult; reservationStatus: string; reservation?: Reservation }
  | { status: 'payment_pending'; result: PaymentResult; reservationStatus: string }
  | { status: 'sca_required'; purchaseId: string; challenge: { expiresAt: string }; reservationStatus: 'reconcile' }
  | { status: 'sca_required'; challenge: { continueToken: string; [k: string]: unknown }; reservationStatus: 'held' }
  | { status: 'sca_failed'; reservationStatus: 'released' };

/** REST deliberately sends completed refusals and uncertain outcomes as HTTP 402.
 * Only recognize that documented union; ordinary error envelopes still throw. */
export function isReservationRefusal(value: unknown): value is ConfirmReservationOutcome {
  if (!value || typeof value !== 'object') return false;
  const body = value as Record<string, unknown>;
  if (body.status === 'sca_failed') return body.reservationStatus === 'released';
  if (body.status !== 'settled' || typeof body.reservationStatus !== 'string' || !body.result || typeof body.result !== 'object') return false;
  const result = body.result as Record<string, unknown>;
  return typeof result.intentId === 'string' && (result.status === 'declined' || result.status === 'error');
}
