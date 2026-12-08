import 'server-only';
import { z } from 'zod';
import { GIFT_LIMITS } from '../gifts';
import { IDEMPOTENCY_KEY_PATTERN, MANAGE_TOKEN_PATTERN, MINE_MAX_TOKENS, mineQuery } from '../registry';
import { RSVP_LIMITS, RSVP_TOKEN_PATTERN } from '../rsvp';
import { safeDetails } from './public-rsvp';

/**
 * The route handlers money gifts post to (stages 7–8): /api/gifts/goals, /pledge, /mine and /withdraw. They share
 * stage 5's forwardRsvp: shape check, Origin check (except the goal list, a plain read), the call to the API with
 * the visitor's IP and the proxy headers, `private, no-store`, and only safe error details back. No money moves
 * through any of them: a pledge is a record that the guest paid the couple's UPI themselves.
 */

const slug = z.string().min(1).max(60).regex(/^[a-z0-9-]+$/);
const token = z.string().regex(RSVP_TOKEN_PATTERN);
const manageToken = z.string().regex(MANAGE_TOKEN_PATTERN);
const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

export const goalsQuerySchema = z.strictObject({ slug });

export const pledgeSchema = z.strictObject({
  slug,
  goalId: id.optional(),
  amountPaise: z.number().int().min(GIFT_LIMITS.minPaise).max(GIFT_LIMITS.maxPaise),
  message: z.string().max(GIFT_LIMITS.message).optional(),
  guestReference: z.string().max(GIFT_LIMITS.reference).optional(),
  idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_PATTERN),
  token: token.optional(),
  name: z.string().min(1).max(RSVP_LIMITS.name).optional(),
  phone: z.string().max(RSVP_LIMITS.phone).optional(),
  email: z.string().max(RSVP_LIMITS.email).optional(),
  responseToken: token.optional(),
  // The honeypot goes to the API as typed: it answers a bot with a fake success and stores nothing.
  website: z.string().max(500).optional(),
});

export const giftsMineSchema = z.strictObject({
  slug,
  manageTokens: z.array(manageToken).max(MINE_MAX_TOKENS).optional(),
  token: token.optional(),
  responseToken: token.optional(),
});

export const withdrawSchema = z.strictObject({ manageToken });

/** The goal list's query (`?slug=`), as an object for the schema. */
export function goalsQuery(request: Request): unknown {
  return { slug: new URL(request.url).searchParams.get('slug') ?? '' };
}

/** The API path for "mine": the tokens go only into this server-to-server URL. */
export function giftsMinePath(body: z.infer<typeof giftsMineSchema>): string {
  return `/public/gifts/mine?${mineQuery(body)}`;
}

/** Only error codes and field paths reach the browser; never anything about another guest's pledge. */
export function giftsDetails(code: string, details: unknown): unknown {
  return safeDetails(code, details);
}
