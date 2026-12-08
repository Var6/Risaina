/** Shapes from docs/specs/2026-12-05-stage1-contract.md and backend/src/modules/shared/schemas.ts. */

export type CelebrationStatus = 'draft' | 'published' | 'archived';

export interface PartnerNames {
  a: string;
  b: string;
}

export interface Presence {
  enabled: boolean;
  message: string | null;
}

export interface Gifts {
  money: boolean;
  physical: boolean;
}

/**
 * The couple's UPI settings (stages 7–8). `qrUrl` is a signed, short-lived link to their uploaded QR picture,
 * when the API sends one to the owner.
 */
export interface UpiSettings {
  upiId: string | null;
  payeeName: string | null;
  qrMediaId: string | null;
  qrUrl?: string | null;
}

export interface Celebration {
  id: string;
  ownerUserId: string;
  role: 'owner' | 'partner';
  slug: string;
  title: string;
  partnerNames: PartnerNames;
  story: string | null;
  status: CelebrationStatus;
  templateId: string;
  templateSettings: Record<string, unknown>;
  personalLinks: boolean;
  presence: Presence;
  gifts: Gifts;
  /** Stages 7–8; missing on older API answers. */
  upi?: UpiSettings | null;
  /** Stage 10: the uploaded or linked cover photo; absent or null means the template's own artwork. */
  cover?: { mediaId: string } | null;
  timeZone: string;
  publishedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Venue {
  name: string | null;
  address: string | null;
  mapUrl: string | null;
}

export interface ScheduleItem {
  time: string;
  title: string;
  note: string | null;
}

export interface CelebrationEvent {
  id: string;
  celebrationId: string;
  slug: string;
  kind: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string | null;
  venue: Venue;
  schedule: ScheduleItem[];
  dressCode: string | null;
  rsvpOpen: boolean;
  rsvpDeadline: string | null;
  /** Stage 10: the design's template or the couple's own pictures, PDF or link; absent reads as the template. */
  invitation?: { mode: 'template' | 'media'; mediaIds?: string[] } | null;
  order: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type PublicCelebration = Pick<
  Celebration,
  'slug' | 'title' | 'partnerNames' | 'story' | 'templateId' | 'templateSettings' | 'presence' | 'gifts' | 'timeZone' | 'publishedAt'
>;

export type PublicEvent = Pick<
  CelebrationEvent,
  'slug' | 'kind' | 'title' | 'description' | 'startsAt' | 'endsAt' | 'venue' | 'schedule' | 'dressCode' | 'rsvpOpen' | 'rsvpDeadline'
> & {
  /** Stage 10: `{mode, items}`, read by media.ts normalizeEventInvitation (absent on older servers). */
  invitation?: unknown;
};

/**
 * Stage 10: the cover, gallery and album links a public answer may carry (`GET /public/c/:slug` and the personal
 * route), read by media.ts publicMediaFrom. Absent on older servers.
 */
export interface PublicMediaFields {
  cover?: unknown;
  gallery?: unknown;
  albumLinks?: unknown;
}

/** The parts of GET /me the website uses. */
export interface MeUser {
  id: string;
  displayName: string;
  emailVerified: boolean;
  hasPassword: boolean;
}

export interface MeResponse {
  user: MeUser;
  partner: { id: string; displayName: string } | null;
}

export interface Tokens {
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export interface AuthResponse {
  user: MeUser;
  tokens: Tokens;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: ApiErrorBody };

/** GET /invitations/current: the open partner invite, never with its code. */
export interface CurrentInvitation {
  id: string;
  expiresAt: string;
  createdAt: string;
}

/** POST /invitations: the only time the code is shown. */
export interface CreatedInvitation {
  id: string;
  code: string;
  expiresAt: string;
}

/** GET /public/invitations/preview */
export interface InvitationPreview {
  inviterName: string;
  expiresAt: string;
}

// --- stage 3: guests and personal links (docs/specs/2026-12-06-stage3-contract.md) -------------------

/** A guest as the couple sees it. Never includes the personal link's token. */
export interface Guest {
  id: string;
  celebrationId: string;
  name: string;
  phone: string | null;
  email: string | null;
  household: string | null;
  /** 1 = one person; more = a family or a guest with a plus-one. */
  partySizeMax: number;
  /** The events this guest is invited to; an empty list means all events. */
  eventIds: string[];
  notes: string | null;
  source: string;
  /** A personal link exists (it opens only while the site is published and personal links are on). */
  hasLink: boolean;
  /** When the current personal link was made. */
  linkCreatedAt: string | null;
  /** First open of a personal link. */
  openedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface GuestPage {
  items: Guest[];
  nextCursor: string | null;
}

/** POST /celebrations/:id/guests/:guestId/link: the only time the link is shown. */
export interface CreatedGuestLink {
  url: string;
  token: string;
}

/** GET /public/i/:token: a personal invitation (only the guest's events). */
export interface PersonalInvitation extends PublicMediaFields {
  celebration: PublicCelebration;
  events: PublicEvent[];
  guest: { name: string; household: string | null; partySizeMax: number };
  /** Stage 5: the guest's answers so far (one per event they replied to). */
  responses?: PublicRsvpResponse[];
}

// --- stage 5: guests and RSVP (docs/specs/2026-12-07-stage5-contract.md) -----------------------------

export type RsvpStatus = 'attending' | 'declined' | 'maybe';
export type GiftIntent = 'none' | 'physical' | 'money' | 'undecided';

/** One answer, as the public routes return it (no ids, no other guests). */
export interface PublicRsvpResponse {
  eventSlug: string;
  status: RsvpStatus;
  partySize: number;
  giftIntent: GiftIntent;
  message: string | null;
  dietary: string | null;
  respondedAt?: string;
  updatedAt?: string;
}

/** POST /public/rsvp: the first reply makes a guest and returns the token that lets this browser change it. */
export interface PublicRsvpResult {
  responseToken: string;
  responses: PublicRsvpResponse[];
}

/** GET /public/rsvp/mine */
export interface MyRsvp {
  guest: { name: string };
  responses: PublicRsvpResponse[];
}

/** A response as the couple sees it. */
export interface Rsvp {
  id: string;
  celebrationId: string;
  eventId: string;
  guestId: string;
  status: RsvpStatus;
  partySize: number;
  giftIntent: GiftIntent;
  message: string | null;
  dietary: string | null;
  via: string;
  respondedAt: string;
  updatedAt: string;
  version: number;
}

export interface RsvpGuest {
  id: string;
  name: string;
  household: string | null;
  phone: string | null;
  email: string | null;
  source: string;
  /** A guestId when a public reply looked like an existing guest (flagged, never merged). */
  possibleDuplicateOf: string | null;
  possibleDuplicateOfName: string | null;
}

export interface RsvpListItem {
  rsvp: Rsvp;
  guest: RsvpGuest;
}

export interface RsvpPage {
  items: RsvpListItem[];
  nextCursor: string | null;
}

/** GET /celebrations/:id/rsvps/stats, one per event. */
export interface RsvpEventStats {
  eventId: string;
  invitedGuests: number;
  invitedPeople: number;
  responded: number;
  attending: number;
  attendingPeople: number;
  declined: number;
  maybe: number;
  noReply: number;
}

/** One row for POST /celebrations/:id/guests/import. */
export interface GuestImportRow {
  name: string;
  phone?: string;
  email?: string;
  household?: string;
  partySizeMax?: number;
  /** Event slugs or titles. */
  events?: string[];
  notes?: string;
}

/** `row` is the 0-based index into the rows sent; `reason` is plain English from the API. */
export interface GuestImportResult {
  dryRun?: boolean;
  created: number;
  skipped: Array<{ row: number; reason: string }>;
  /** A match with an existing guest (`guestId`) or with an earlier row of the same batch (`duplicateOfRow`). */
  duplicates: Array<{ row: number; guestId: string | null; duplicateOfRow?: number | null }>;
}

// --- stage 6: the gift registry (docs/specs/2026-12-08-stage6-contract.md) ---------------------------

export type RegistryItemStatus = 'available' | 'hidden';

/** An item as guests see it: availability only, never who reserved or how many each person took (D6). */
export interface PublicRegistryItem {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  productUrl: string | null;
  pricePaise: number | null;
  quantityRequired: number;
  remaining: number;
  status: 'available' | 'fully_reserved';
}

/** An item as the couple sees it. "Fully reserved" is worked out from the counts, never stored. */
export interface RegistryItem {
  id: string;
  celebrationId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  /** Stage 10: an uploaded picture instead of `imageUrl` (setting one clears the other). */
  imageMediaId?: string | null;
  productUrl: string | null;
  pricePaise: number | null;
  quantityRequired: number;
  quantityReserved: number;
  quantityDelivered: number;
  /** quantityRequired − quantityReserved, never below 0 (worked out by the API). Delivered units count as reserved. */
  remaining?: number;
  /** remaining === 0 (worked out by the API, never stored). */
  fullyReserved?: boolean;
  status: RegistryItemStatus;
  order: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type ReservationStatus = 'active' | 'cancelled' | 'delivered';

/** A guest's own reservation, as the public routes return it. */
export interface PublicReservation {
  id: string;
  itemId: string;
  itemName: string;
  quantity: number;
  status: ReservationStatus;
}

/** POST /public/registry/reserve. `manageToken` is null on a repeat with the same idempotency key. */
export interface ReserveResult {
  reservation: PublicReservation;
  manageToken: string | null;
  responseToken?: string | null;
}

/** A reservation as the couple sees it. */
export interface Reservation {
  id: string;
  celebrationId: string;
  itemId: string;
  guestId: string;
  quantity: number;
  status: ReservationStatus;
  via: 'personal' | 'public';
  note: string | null;
  cancelledBy?: 'guest' | 'couple' | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReservationListItem {
  reservation: Reservation;
  item: { id: string; name: string };
  guest: { id: string; name: string; phone: string | null; email: string | null; household: string | null } | null;
}

export interface ReservationPage {
  items: ReservationListItem[];
  nextCursor: string | null;
}

/** GET /celebrations/:id/registry/summary */
export interface RegistrySummary {
  items: number;
  totalRequired: number;
  totalReserved: number;
  totalDelivered: number;
  /** Gifts with nothing left to reserve. */
  fullyReserved?: number;
}

// --- stages 7–8: money gifts by UPI (docs/specs/2026-12-08-stage7-8-contract.md) ---------------------

export type GoalStatus = 'active' | 'closed' | 'hidden';
export type ProgressDisplay = 'amount' | 'percent' | 'none';
export type PledgeStatus = 'pending' | 'received' | 'rejected' | 'withdrawn';

/**
 * What guests may see of a goal's progress, as the API decides from its progressDisplay: confirmed money only
 * (never pending), a whole percent, or nothing (D6).
 */
export type GoalProgress =
  | { kind: 'amount'; confirmedPaise: number; targetPaise: number | null }
  | { kind: 'percent'; percent: number }
  | null;

/** A goal as guests see it (GET /public/c/:slug/gifts). */
export interface PublicGoal {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  targetPaise: number | null;
  progress: GoalProgress;
  closed: boolean;
}

/** Where guests send money: the couple's own UPI. */
export interface PublicUpi {
  upiId: string | null;
  payeeName: string | null;
  qrUrl: string | null;
}

export interface PublicGifts {
  upi: PublicUpi | null;
  goals: PublicGoal[];
}

/** A guest's own pledge (a record only: Risaina never sees the money). */
export interface PublicPledge {
  id: string;
  goalTitle: string | null;
  amountPaise: number;
  status: PledgeStatus;
  createdAt: string | null;
}

/** POST /public/gifts/pledge. The tokens are null on a repeat with the same idempotency key. */
export interface PledgeResult {
  pledge: PublicPledge;
  manageToken: string | null;
  responseToken?: string | null;
}

/** A goal as the couple sees it. */
export interface GiftGoal {
  id: string;
  celebrationId: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  /** Stage 10: an uploaded picture instead of `imageUrl` (setting one clears the other). */
  imageMediaId?: string | null;
  targetPaise: number | null;
  /** The sum of pledges the couple marked received. */
  confirmedPaise: number;
  status: GoalStatus;
  progressDisplay: ProgressDisplay;
  order: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** A pledge as the couple sees it. */
export interface Pledge {
  id: string;
  celebrationId: string;
  goalId: string | null;
  guestId: string | null;
  amountPaise: number;
  message: string | null;
  guestReference: string | null;
  method: string;
  status: PledgeStatus;
  via: 'personal' | 'public';
  decidedAt?: string | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PledgeListItem {
  pledge: Pledge;
  goal: { id: string; title: string } | null;
  guest: { id: string; name: string; phone: string | null; email: string | null; household: string | null } | null;
}

export interface PledgePage {
  items: PledgeListItem[];
  nextCursor: string | null;
}

/** GET /celebrations/:id/gifts/summary (owner only). */
export interface GiftSummary {
  confirmedPaise: number;
  pendingCount: number;
  pendingPaise: number;
  receivedCount: number;
  rejectedCount: number;
}
