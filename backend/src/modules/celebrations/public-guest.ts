import type { ObjectId } from 'mongodb';
import type { CelebrationDoc, GuestDoc } from '../../db/types.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { GuestRepo } from './guest-repo.js';
import { INVITE_TOKEN_PATTERN } from './guest-schemas.js';
import type { CelebrationRepo } from './repo.js';
import { RESPONSE_TOKEN_BYTES, RESPONSE_TOKEN_PATTERN } from './rsvp-schemas.js';

/**
 * Who a guest is on the public pages (stage 5, shared with the registry in stage 6):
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
