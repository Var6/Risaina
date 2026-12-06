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
>;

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
export interface PersonalInvitation {
  celebration: PublicCelebration;
  events: PublicEvent[];
  guest: { name: string; household: string | null; partySizeMax: number };
}
