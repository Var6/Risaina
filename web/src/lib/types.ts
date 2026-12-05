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
