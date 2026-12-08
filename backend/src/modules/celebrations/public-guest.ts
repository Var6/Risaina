import type { ObjectId } from 'mongodb';
import type { CelebrationDoc, GuestDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { indexGuests } from './guest-match.js';
import type { GuestRepo } from './guest-repo.js';
import { INVITE_TOKEN_PATTERN, MAX_GUESTS_PER_CELEBRATION } from './guest-schemas.js';
import type { CelebrationRepo } from './repo.js';
import { RESPONSE_TOKEN_BYTES, RESPONSE_TOKEN_PATTERN } from './rsvp-schemas.js';

/**
 * Who a guest is on the public pages (stage 5, shared with the registry in stage 6 and money gifts in
 * stage 7):
 * - through a personal link, the guest the link belongs to;
 * - publicly, the guest a browser's response token names, or a new guest (source public_rsvp) with a
 *   new response token. RSVP and the registry therefore share one guest per browser.
 */

/**
 * The guest of a personal link, under the rules of GET /public/i/:token: 404 when the token is
 * malformed, unknown, replaced or removed, when the site is not published, or when personal links
 * are off. Records no open.
 */
export async function findPersonalGuest(
  guests: GuestRepo,
  celebrations: CelebrationRepo,
  token: string,
): Promise<{ guest: GuestDoc; celebration: CelebrationDoc }> {
  if (!INVITE_TOKEN_PATTERN.test(token)) throw errors.notFound('Invitation');
  const guest = await guests.findByTokenHash(sha256Hex(token));
  if (!guest) throw errors.notFound('Invitation');
  const celebration = await celebrations.findById(guest.celebrationId);
  if (celebration?.status !== 'published' || celebration.personalLinks !== true) {
    throw errors.notFound('Invitation');
  }
  return { guest, celebration };
}

/** The guest a response token names, when it is well formed and belongs to this site; else null. */
export async function findResponseTokenGuest(
  guests: GuestRepo,
  celebrationId: ObjectId,
  token: string | null | undefined,
): Promise<GuestDoc | null> {
  if (!token || !RESPONSE_TOKEN_PATTERN.test(token)) return null;
  const found = await guests.findByResponseTokenHash(sha256Hex(token));
  return found?.celebrationId.equals(celebrationId) ? found : null;
}

export interface PublicContact {
  name: string;
  phone?: string | null | undefined;
  email?: string | null | undefined;
}

/**
 * A new public guest (source public_rsvp) and the response token its browser keeps (24 random bytes,
 * base64url; only the SHA-256 is stored). Not inserted: the caller does, retrying on the (practically
 * impossible) duplicate token.
 */
export function buildPublicGuest(
  celebrationId: ObjectId,
  contact: PublicContact,
  opts: { eventIds: ObjectId[]; partySizeMax: number; duplicateOf: ObjectId | undefined; now: Date },
): { guest: GuestDoc; token: string } {
  const token = randomToken(RESPONSE_TOKEN_BYTES);
  const guest: GuestDoc = {
    _id: newId(),
    celebrationId,
    name: contact.name,
    phone: blankToNull(contact.phone),
    email: blankToNull(contact.email)?.toLowerCase() ?? null,
    household: null,
    partySizeMax: opts.partySizeMax,
    eventIds: opts.eventIds,
    openedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    source: 'public_rsvp',
    notes: null,
    responseTokenHash: sha256Hex(token),
    ...(opts.duplicateOf ? { possibleDuplicateOf: opts.duplicateOf } : {}),
    version: 1,
    createdAt: opts.now,
    updatedAt: opts.now,
  };
  return { guest, token };
}

export function blankToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value.trim();
}

export function honeypotFilled(website: string | undefined): boolean {
  return typeof website === 'string' && website.trim() !== '';
}

/** What a public write (reserve, pledge) says about who is writing. */
export interface PublicIdentityInput {
  token?: string | undefined;
  name?: string | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
  responseToken?: string | undefined;
}

export interface PublicIdentity {
  guest: GuestDoc;
  /** A new public guest: not inserted yet, so the caller inserts it inside its own transaction. */
  isNew: boolean;
  via: 'personal' | 'public';
  /** The browser's response token (the one sent, or a new one for a new guest); null on personal links. */
  responseToken: string | null;
}

/**
 * Who is writing on a public page (registry reserve, money pledge): the personal link's guest (it must
 * be a guest of this site; 404 otherwise), the response token's guest, or a new public guest (name and
 * phone or email required, 400 otherwise; flagged when it looks like an existing guest; 409
 * limit_reached at 2,000 guests). A new guest is not inserted here, so a failed write leaves none.
 */
export async function identifyPublicGuest(
  guests: GuestRepo,
  celebrations: CelebrationRepo,
  celebration: CelebrationDoc,
  input: PublicIdentityInput,
  now: Date,
): Promise<PublicIdentity> {
  if (input.token !== undefined) {
    const personal = await findPersonalGuest(guests, celebrations, input.token);
    if (!personal.celebration._id.equals(celebration._id)) throw errors.notFound('Invitation');
    return { guest: personal.guest, isNew: false, via: 'personal', responseToken: null };
  }
  const known = await findResponseTokenGuest(guests, celebration._id, input.responseToken);
  if (known && input.responseToken) {
    return { guest: known, isNew: false, via: 'public', responseToken: input.responseToken };
  }
  const name = blankToNull(input.name);
  const phone = blankToNull(input.phone);
  const email = blankToNull(input.email);
  const issues: { path: string; message: string }[] = [];
  if (!name) issues.push({ path: '/name', message: 'your name is required' });
  if (!phone && !email) issues.push({ path: '/phone', message: 'phone or email is required' });
  if (!name || issues.length > 0) throw errors.validation('Tell the couple who you are', issues);
  const existing = await guests.summaries(celebration._id);
  if (existing.length >= MAX_GUESTS_PER_CELEBRATION) {
    throw errors.limitReached('This site cannot take more guests');
  }
  const duplicateOf = indexGuests(existing).find({ name, phone, email });
  const { guest, token } = buildPublicGuest(
    celebration._id,
    { name, phone, email },
    // Not an RSVP: no events answered. [] means "all events", as for any guest the couple adds.
    { eventIds: [], partySizeMax: 1, duplicateOf, now },
  );
  return { guest, isNew: true, via: 'public', responseToken: token };
}
