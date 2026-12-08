import 'server-only';
import { z } from 'zod';
import { IDEMPOTENCY_KEY_PATTERN, MANAGE_TOKEN_PATTERN, MINE_MAX_TOKENS, mineQuery, REGISTRY_LIMITS, remainingFrom } from '../registry';
import { RSVP_LIMITS, RSVP_TOKEN_PATTERN } from '../rsvp';
import { safeDetails } from './public-rsvp';

/**
 * The route handlers the gift registry posts to (stage 6): /api/registry/items, /reserve, /mine and /cancel.
 * They share stage 5's forwardRsvp: shape check, Origin check (except the item list, a plain read), the call to
 * the API with the visitor's IP and the proxy headers, `private, no-store`, and only safe error details back.
 */

const slug = z.string().min(1).max(60).regex(/^[a-z0-9-]+$/);
const token = z.string().regex(RSVP_TOKEN_PATTERN);
const manageToken = z.string().regex(MANAGE_TOKEN_PATTERN);
const itemId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

export const itemsQuerySchema = z.strictObject({ slug });

export const reserveSchema = z.strictObject({
  slug,
  itemId,
  quantity: z.number().int().min(1).max(REGISTRY_LIMITS.perGuestPerItem),
  idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_PATTERN),
  note: z.string().max(REGISTRY_LIMITS.note).optional(),
  token: token.optional(),
  name: z.string().min(1).max(RSVP_LIMITS.name).optional(),
  phone: z.string().max(RSVP_LIMITS.phone).optional(),
  email: z.string().max(RSVP_LIMITS.email).optional(),
  responseToken: token.optional(),
  // The honeypot goes to the API as typed: it answers a bot with a fake success and stores nothing.
  website: z.string().max(500).optional(),
});

export const registryMineSchema = z.strictObject({
  slug,
  manageTokens: z.array(manageToken).max(MINE_MAX_TOKENS).optional(),
  token: token.optional(),
  responseToken: token.optional(),
});

export const cancelSchema = z.strictObject({ manageToken });

/** The item list's query (`?slug=`), as an object for the schema. */
export function itemsQuery(request: Request): unknown {
  const params = new URL(request.url).searchParams;
  return { slug: params.get('slug') ?? '' };
}

/** The API path for "mine": the tokens go only into this server-to-server URL. */
export function minePath(body: z.infer<typeof registryMineSchema>): string {
  return `/public/registry/mine?${mineQuery(body)}`;
}

/** Only what the form needs: how many are left after a 409 not_enough_left, or the fields' paths. */
export function registryDetails(code: string, details: unknown): unknown {
  if (code === 'not_enough_left') {
    const remaining = remainingFrom(details);
    return remaining === null ? undefined : { remaining };
  }
  const o = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : null;
  if (code === 'limit_reached' && o) {
    // This guest's own numbers only (the cap of 5 per gift), never anyone else's.
    const out: Record<string, number> = {};
    if (typeof o.maxPerGuest === 'number') out.maxPerGuest = o.maxPerGuest;
    if (typeof o.alreadyReserved === 'number') out.alreadyReserved = o.alreadyReserved;
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (code === 'reservation_not_active' && o && typeof o.status === 'string') return { status: o.status };
  return safeDetails(code, details);
}
