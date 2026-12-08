import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { closedEventSlugs, GIFT_INTENTS, RSVP_LIMITS, RSVP_STATUSES, RSVP_TOKEN_PATTERN } from '../rsvp';
import { backendFetch, contextFrom } from '../session/backend';
import { forbiddenOrigin, isSameOrigin } from './origin';

/**
 * The route handlers guests' RSVP forms post to (/api/rsvp, /api/rsvp/personal, /api/rsvp/mine). They check
 * the shape, then call the API server to server with the visitor's IP (X-Forwarded-For, plus the stage 3
 * proxy headers when WEB_PROXY_SECRET is set), so the API's per-IP limits apply per guest. Tokens (a personal
 * link's or a public reply's) travel only in request bodies and are never logged or echoed back in errors.
 * The gift registry's handlers (stage 6, lib/server/public-registry.ts) use the same forwardRsvp.
 */

const slug = z.string().min(1).max(60).regex(/^[a-z0-9-]+$/);
const token = z.string().regex(RSVP_TOKEN_PATTERN);

const response = z.strictObject({
  eventSlug: slug,
  status: z.enum(RSVP_STATUSES as [string, ...string[]]),
  partySize: z.number().int().min(0).max(RSVP_LIMITS.partySize),
  giftIntent: z.enum(GIFT_INTENTS as [string, ...string[]]).optional(),
  message: z.string().max(RSVP_LIMITS.message).optional(),
  dietary: z.string().max(RSVP_LIMITS.dietary).optional(),
});
const responses = z.array(response).min(1).max(30);

export const publicRsvpSchema = z.strictObject({
  slug,
  name: z.string().min(1).max(RSVP_LIMITS.name),
  phone: z.string().max(RSVP_LIMITS.phone).optional(),
  email: z.string().max(RSVP_LIMITS.email).optional(),
  responses,
  responseToken: token.optional(),
  // The honeypot goes to the API as typed: it answers a bot with a fake success and stores nothing.
  website: z.string().max(500).optional(),
});

export const personalRsvpSchema = z.strictObject({ token, responses });

export const mineSchema = z.strictObject({ slug, token });

/** Every answer: never cached anywhere (it can name the guest). */
const NO_STORE = { 'cache-control': 'private, no-store' };

export function rsvpJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function rsvpError(status: number, code: string, details?: unknown): NextResponse {
  return rsvpJson({ ok: false, error: { code, message: code, ...(details === undefined ? {} : { details }) } }, status);
}

async function readBody(request: Request): Promise<unknown> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return null;
  const text = await request.text();
  if (text.length > 32_768) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export interface ForwardOptions<S extends z.ZodType> {
  schema: S;
  /** The API call for a valid body. */
  call: (body: z.infer<S>) => { path: string; method: 'GET' | 'POST'; body?: unknown };
  /**
   * What to check instead of a JSON body (a GET's query, as an object). Reads that change nothing and carry no
   * token may skip the Origin check, because browsers don't send Origin on same-origin GETs.
   */
  input?: (request: Request) => unknown;
  /** Default true. Only for reads that change nothing and carry no token. */
  checkOrigin?: boolean;
  /** Which error details the browser may see (default: safeDetails). */
  details?: (code: string, details: unknown) => unknown;
}

/** Only what the form needs from an error's details: the closed events' slugs, or the fields' paths. */
export function safeDetails(code: string, details: unknown): unknown {
  if (code === 'rsvp_closed') return closedEventSlugs(details);
  if (code === 'validation_failed' && Array.isArray(details)) {
    return details.map((d) => {
      const path = (d as { path?: unknown } | null)?.path;
      return { path: typeof path === 'string' ? path : Array.isArray(path) ? path.join('/') : '' };
    });
  }
  return undefined;
}

/**
 * Checks the Origin and the body, calls the API and answers `{ok: true, data}` or `{ok: false, error: {code,
 * details?}}` with the API's status (503 when the API can't be reached). Only the error code and, for
 * rsvp_closed and validation_failed, the details (event slugs, field paths) go back to the browser.
 */
export async function forwardRsvp<S extends z.ZodType>(request: Request, options: ForwardOptions<S>): Promise<NextResponse> {
  if (options.checkOrigin !== false && !isSameOrigin(request)) {
    const res = forbiddenOrigin();
    return rsvpJson(await res.json(), 403);
  }
  const parsed = options.schema.safeParse(options.input ? options.input(request) : await readBody(request));
  if (!parsed.success) {
    return rsvpError(400, 'validation_failed', parsed.error.issues.map((i) => ({ path: i.path.join('/') })));
  }
  const call = options.call(parsed.data);
  const res = await backendFetch<unknown>(call.path, {
    method: call.method,
    body: call.body,
    timeoutMs: 60_000,
    ...contextFrom(request.headers),
  });
  if (res.ok) return rsvpJson({ ok: true, data: res.data }, res.status === 201 ? 201 : 200);
  const status = res.status === 0 ? 503 : res.status;
  return rsvpError(status, res.error.code, (options.details ?? safeDetails)(res.error.code, res.error.details));
}
