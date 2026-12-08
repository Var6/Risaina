import { WAKING_UP } from './errors';
import type { ApiErrorBody, GiftIntent, PublicRsvpResponse, RsvpStatus } from './types';

/**
 * Guests replying (RSVP, stage 5 contract). Pure helpers shared by the RSVP form on the public and personal
 * pages, the route handlers that pass replies on to the API, and the tests. No React, no storage access
 * except through the wrapper below, no template styling.
 */

export const RSVP_LIMITS = {
  name: 120,
  phone: 30,
  email: 254,
  message: 500,
  dietary: 200,
  /** A reply from the public link counts at most this many people per event. */
  publicPartySize: 10,
  /** The most a personal link can allow (a guest's partySizeMax). */
  partySize: 20,
} as const;

export const RSVP_STATUSES: readonly RsvpStatus[] = ['attending', 'maybe', 'declined'];
export const GIFT_INTENTS: readonly GiftIntent[] = ['undecided', 'physical', 'money', 'none'];

export const STATUS_LABELS: Record<RsvpStatus, string> = {
  attending: 'Attending',
  maybe: 'Maybe',
  declined: 'Can’t make it',
};

export const GIFT_LABELS: Record<GiftIntent, string> = {
  undecided: 'Not sure',
  physical: 'A gift from the registry',
  money: 'A money gift',
  none: 'No',
};

/** Response tokens (public replies) and personal link tokens: 32 characters, base64url. */
export const RSVP_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** After this long, the button says the server may be waking up. */
export const RSVP_SLOW_MS = 3000;
export const RSVP_SLOW_TEXT = 'Sending… the first reply can take up to a minute';

// --- the events a form asks about -------------------------------------------------------------------

/** What the form needs to know about one event (from InvitationView.rsvp). */
export interface RsvpEventInfo {
  slug: string;
  title: string;
  dateLabel: string;
  /** ISO instant, or null for no deadline. */
  deadline: string | null;
  /** "Friday, 5 February 2027, 11:59 pm" in the celebration's zone. */
  deadlineLabel: string | null;
}

/** An event is still taking replies until its deadline. `now` null (before hydration) counts as open. */
export function isEventOpen(event: Pick<RsvpEventInfo, 'deadline'>, now: number | null): boolean {
  if (!event.deadline || now === null) return true;
  const deadline = Date.parse(event.deadline);
  return Number.isNaN(deadline) || now < deadline;
}

/** The gift choices to offer: the registry and money options only when the couple turned those gifts on. */
export function giftOptions(gifts: { physical: boolean; money: boolean }): GiftIntent[] {
  if (!gifts.physical && !gifts.money) return [];
  return GIFT_INTENTS.filter((g) => (g === 'physical' ? gifts.physical : g === 'money' ? gifts.money : true));
}

// --- form values, checks and payloads ---------------------------------------------------------------

export interface RsvpAnswerValues {
  status: RsvpStatus | '';
  /** As chosen in the select ('1'…). Ignored for "Can’t make it". */
  partySize: string;
  giftIntent: GiftIntent;
}

export interface RsvpFormValues {
  name: string;
  phone: string;
  email: string;
  message: string;
  dietary: string;
  /** The honeypot: people never see or fill it. */
  website: string;
  answers: Record<string, RsvpAnswerValues>;
}

export function emptyAnswer(): RsvpAnswerValues {
  return { status: '', partySize: '1', giftIntent: 'undecided' };
}

/** The form's starting values, from earlier answers when there are some. */
export function initialRsvpValues(
  events: Array<Pick<RsvpEventInfo, 'slug'>>,
  existing: { name?: string | null; responses?: PublicRsvpResponse[] | null } = {},
): RsvpFormValues {
  const responses = existing.responses ?? [];
  const answers: Record<string, RsvpAnswerValues> = {};
  for (const event of events) {
    const r = responses.find((x) => x.eventSlug === event.slug);
    answers[event.slug] = r
      ? { status: r.status, partySize: String(Math.max(1, r.partySize || 1)), giftIntent: r.giftIntent ?? 'undecided' }
      : emptyAnswer();
  }
  return {
    name: existing.name ?? '',
    phone: '',
    email: '',
    message: responses.find((r) => r.message)?.message ?? '',
    dietary: responses.find((r) => r.dietary)?.dietary ?? '',
    website: '',
    answers,
  };
}

/** Field keys for errors: 'name', 'contact', 'phone', 'email', 'answers', 'message', 'dietary', `status:{slug}`, `size:{slug}`. */
export type RsvpErrors = Record<string, string>;

/** One response as the API takes it. */
export interface RsvpResponseInput {
  eventSlug: string;
  status: RsvpStatus;
  partySize: number;
  giftIntent?: GiftIntent;
  message?: string;
  dietary?: string;
}

export interface RsvpCheckOptions {
  /** 'public': name and a phone or email are needed. 'personal': the link already says who it is. */
  kind: 'public' | 'personal';
  /** The events still open, in page order. */
  events: Array<Pick<RsvpEventInfo, 'slug' | 'title'>>;
  /** The largest count one answer can have (10 on the public link, the guest's partySizeMax on a personal one). */
  maxPartySize: number;
  /** Whether the gift question is shown. */
  askGift?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = (s: string) => s.replace(/\D/g, '').length;

/**
 * Who a guest on the public link is: a name and a phone or email, checked like the API does. Shared by the RSVP
 * form and the gift registry (stage 6), which reuse the same guest. Keys: 'name', 'phone', 'email', 'contact'.
 */
export function contactErrors(values: { name: string; phone: string; email: string }): RsvpErrors {
  const errors: RsvpErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Please tell us your name.';
  else if (name.length > RSVP_LIMITS.name) errors.name = `Please use up to ${RSVP_LIMITS.name} characters.`;

  const phone = values.phone.trim();
  const email = values.email.trim();
  if (phone && (phone.length > RSVP_LIMITS.phone || digits(phone) < 6)) {
    errors.phone = 'Please check the phone number.';
  }
  if (email && (email.length > RSVP_LIMITS.email || !EMAIL_RE.test(email))) {
    errors.email = 'Please check the email address.';
  }
  // The API needs one on every public request, changes included (it keeps the first one it was given).
  if (!phone && !email) {
    errors.contact = 'Please add a phone number or an email, so the couple can reach you.';
  }
  return errors;
}

/** Checks the form like the API does and builds the responses. Unanswered events are left out. */
export function checkRsvp(
  values: RsvpFormValues,
  options: RsvpCheckOptions,
): { ok: true; responses: RsvpResponseInput[] } | { ok: false; errors: RsvpErrors } {
  const errors: RsvpErrors = {};
  const max = Math.max(1, Math.min(options.maxPartySize, RSVP_LIMITS.partySize));

  if (options.kind === 'public') Object.assign(errors, contactErrors(values));

  const responses: RsvpResponseInput[] = [];
  const message = values.message.trim();
  const dietary = values.dietary.trim();
  if (message.length > RSVP_LIMITS.message) errors.message = `Please keep the message under ${RSVP_LIMITS.message} characters.`;
  if (dietary.length > RSVP_LIMITS.dietary) errors.dietary = `Please keep this under ${RSVP_LIMITS.dietary} characters.`;

  for (const event of options.events) {
    const answer = values.answers[event.slug];
    if (!answer || !answer.status) continue;
    let partySize = 0;
    if (answer.status !== 'declined') {
      partySize = Number(answer.partySize);
      if (!Number.isInteger(partySize) || partySize < 1 || partySize > max) {
        errors[`size:${event.slug}`] = max === 1 ? 'This invitation is for one person.' : `Choose from 1 to ${max}.`;
        continue;
      }
    }
    const response: RsvpResponseInput = { eventSlug: event.slug, status: answer.status, partySize };
    if (options.askGift) response.giftIntent = answer.giftIntent;
    if (message) response.message = message;
    if (dietary) response.dietary = dietary;
    responses.push(response);
  }

  const answered = options.events.some((e) => values.answers[e.slug]?.status);
  if (!answered) {
    errors.answers =
      options.events.length === 1 ? 'Please let us know if you can come.' : 'Please answer for at least one celebration.';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, responses };
}

/** The order errors are listed in the summary (and the first one gets focus). */
export function errorOrder(errors: RsvpErrors, events: Array<Pick<RsvpEventInfo, 'slug'>>): string[] {
  const keys = ['name', 'contact', 'phone', 'email', 'answers'];
  for (const e of events) keys.push(`status:${e.slug}`, `size:${e.slug}`);
  keys.push('message', 'dietary');
  return keys.filter((k) => errors[k]);
}

export interface PublicRsvpBody {
  slug: string;
  name: string;
  phone?: string;
  email?: string;
  responses: RsvpResponseInput[];
  responseToken?: string;
  website?: string;
}

/** The body for POST /public/rsvp (through the website's route handler). */
export function buildPublicRsvpBody(
  values: RsvpFormValues,
  responses: RsvpResponseInput[],
  options: { slug: string; responseToken?: string | null },
): PublicRsvpBody {
  const body: PublicRsvpBody = { slug: options.slug, name: values.name.trim(), responses };
  const phone = values.phone.trim();
  const email = values.email.trim();
  if (phone) body.phone = phone;
  if (email) body.email = email.toLowerCase();
  if (options.responseToken && RSVP_TOKEN_PATTERN.test(options.responseToken)) body.responseToken = options.responseToken;
  // Always sent, even empty: the server treats anything in it as a bot.
  body.website = values.website;
  return body;
}

export interface PersonalRsvpBody {
  token: string;
  responses: RsvpResponseInput[];
}

export function buildPersonalRsvpBody(token: string, responses: RsvpResponseInput[]): PersonalRsvpBody {
  return { token, responses };
}

// --- after sending ----------------------------------------------------------------------------------

/** "Attending, 3 guests", "Maybe, 1 guest", "Can’t make it" */
export function answerLabel(r: Pick<PublicRsvpResponse, 'status' | 'partySize'>): string {
  if (r.status === 'declined') return STATUS_LABELS.declined;
  const n = Math.max(1, r.partySize);
  return `${STATUS_LABELS[r.status]}, ${n} ${n === 1 ? 'guest' : 'guests'}`;
}

/** One line per answered event, in page order, for "You replied". */
export function replySummary(
  responses: PublicRsvpResponse[],
  events: Array<Pick<RsvpEventInfo, 'slug' | 'title'>>,
): Array<{ slug: string; title: string; answer: string; gift: string | null }> {
  const lines: Array<{ slug: string; title: string; answer: string; gift: string | null }> = [];
  for (const event of events) {
    const r = responses.find((x) => x.eventSlug === event.slug);
    if (!r) continue;
    const gift = r.giftIntent && r.giftIntent !== 'undecided' && r.giftIntent !== 'none' ? GIFT_LABELS[r.giftIntent] : null;
    lines.push({ slug: event.slug, title: event.title, answer: answerLabel(r), gift });
  }
  return lines;
}

// --- errors -----------------------------------------------------------------------------------------

/**
 * The events a 409 rsvp_closed names. The contract says "per event"; accept the shapes a server may use:
 * `details` as a list of slugs or of `{eventSlug}`, or an object with `eventSlugs`/`events`.
 */
export function closedEventSlugs(details: unknown): string[] {
  const out = new Set<string>();
  const take = (item: unknown) => {
    if (typeof item === 'string') out.add(item);
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const slug = o.eventSlug ?? o.slug;
      if (typeof slug === 'string') out.add(slug);
    }
  };
  if (Array.isArray(details)) details.forEach(take);
  else if (details && typeof details === 'object') {
    const o = details as Record<string, unknown>;
    for (const key of ['eventSlugs', 'events', 'closed']) {
      if (Array.isArray(o[key])) (o[key] as unknown[]).forEach(take);
    }
    if (typeof o.eventSlug === 'string') out.add(o.eventSlug);
  }
  return [...out];
}

/** "Haldi", "Haldi and Sangeet", "Haldi, Mehendi and Sangeet" */
export function joinTitles(titles: string[]): string {
  if (titles.length <= 1) return titles[0] ?? '';
  return `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}`;
}

export type RsvpAction = 'send' | 'personal' | 'mine';

/** A sentence for guests from an error. Never shows raw server messages. */
export function rsvpErrorMessage(
  error: Pick<ApiErrorBody, 'code' | 'details'>,
  status: number,
  action: RsvpAction,
  events: Array<Pick<RsvpEventInfo, 'slug' | 'title'>> = [],
): string {
  switch (error.code) {
    case 'network_unavailable':
    case 'network_error':
      return WAKING_UP;
    case 'rate_limited':
      return 'That’s a lot of replies at once. Please wait a few minutes and try again.';
    case 'rsvp_closed': {
      const slugs = closedEventSlugs(error.details);
      const titles = events.filter((e) => slugs.includes(e.slug)).map((e) => e.title);
      return titles.length > 0
        ? `Replies for ${joinTitles(titles)} have closed. Your other answers weren’t sent yet: please send them again.`
        : 'Replies have closed for this celebration.';
    }
    case 'not_found':
      return action === 'personal'
        ? 'This invitation link doesn’t work any more. Please ask the couple for a new one.'
        : 'This invitation isn’t taking replies any more.';
    case 'limit_reached':
      return 'This guest list is full, so new replies can’t be added online. Please let the couple know directly.';
    case 'forbidden_origin':
      return 'Please reply from the invitation page itself.';
    case 'validation_failed':
      return rsvpValidationMessage(error.details);
    default:
      if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
      return 'Something went wrong. Please try again.';
  }
}

function rsvpValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : Array.isArray(d.path) ? d.path.join('/') : '')).join(' ');
  if (/partySize/.test(paths)) return 'One of the guest counts is more than this invitation allows.';
  if (/email/.test(paths)) return 'Please check the email address.';
  if (/phone/.test(paths)) return 'Please add a phone number or an email, or check the one you gave.';
  if (/message/.test(paths)) return `Please keep the message under ${RSVP_LIMITS.message} characters.`;
  if (/dietary/.test(paths)) return `Please keep dietary needs under ${RSVP_LIMITS.dietary} characters.`;
  if (/name/.test(paths)) return 'Please check your name.';
  if (/eventSlug|responses/.test(paths)) return 'One of these celebrations has changed. Please reload the page and reply again.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}

// --- sending, with one retry ------------------------------------------------------------------------

export type RsvpSendResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: { code: string; message: string; details?: unknown } };

/**
 * Sends once, and once more after a network failure (the request may never have arrived) or when the website
 * couldn't reach the API. The caller passes the same body both times, with the same response token, so a
 * repeat updates the same reply instead of making a second one.
 */
export async function sendWithRetry<T>(send: () => Promise<RsvpSendResult<T>>, retries = 1): Promise<RsvpSendResult<T>> {
  let attempt = 0;
  for (;;) {
    let result: RsvpSendResult<T>;
    try {
      result = await send();
    } catch {
      result = { ok: false, status: 0, error: { code: 'network_error', message: 'Network error' } };
    }
    const retryable = !result.ok && (result.status === 0 || result.error.code === 'network_unavailable');
    if (!retryable || attempt >= retries) return result;
    attempt += 1;
  }
}

/** Reads a route handler's JSON answer (`{ok, data}` or `{ok: false, error}`) into a result. */
export async function readRsvpResponse<T>(res: Response): Promise<RsvpSendResult<T>> {
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const body = json as { ok?: boolean; data?: T; error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
  if (res.ok && body?.ok) return { ok: true, data: body.data as T };
  const code = typeof body?.error?.code === 'string' ? body.error.code : `http_${res.status}`;
  const message = typeof body?.error?.message === 'string' ? body.error.message : 'Request failed';
  return { ok: false, status: res.status, error: { code, message, details: body?.error?.details } };
}

/** POSTs JSON to one of the website's own route handlers and reads the `{ok, data}` answer. */
export async function postJson<T>(path: string, body: unknown): Promise<RsvpSendResult<T>> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return readRsvpResponse<T>(res);
}

/** GETs one of the website's own route handlers (a plain read with no token in it). */
export async function getJson<T>(path: string): Promise<RsvpSendResult<T>> {
  const res = await fetch(path, { headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' });
  return readRsvpResponse<T>(res);
}

// --- the response token in this browser -------------------------------------------------------------

export interface TokenStore {
  get(slug: string): string | null;
  set(slug: string, token: string): void;
  clear(slug: string): void;
}

export const tokenKey = (slug: string) => `risaina:rsvp:${slug}`;

/**
 * The public reply's response token, kept per site in localStorage so the same browser can change its answer.
 * Every access is wrapped: in a private window, with storage blocked or full, the page still works and simply
 * forgets. Only public response tokens go here, never a personal link's token.
 */
export function createTokenStore(getStorage: () => Storage | null | undefined): TokenStore {
  const storage = safeStorage(getStorage);
  return {
    get(slug) {
      const value = storage.get(tokenKey(slug));
      return value && RSVP_TOKEN_PATTERN.test(value) ? value : null;
    },
    set(slug, token) {
      if (!RSVP_TOKEN_PATTERN.test(token)) return;
      // Storage full or blocked: the reply is saved anyway; this browser just can't change it later.
      storage.set(tokenKey(slug), token);
    },
    clear(slug) {
      storage.remove(tokenKey(slug));
    },
  };
}

export interface SafeStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * localStorage or sessionStorage that never throws: in a private window, with storage blocked or full, reads
 * come back empty and writes are dropped. Shared by the RSVP response token and the gift registry (stage 6).
 */
export function safeStorage(getStorage: () => Storage | null | undefined): SafeStorage {
  const storage = (): Storage | null => {
    try {
      return getStorage() ?? null;
    } catch {
      return null;
    }
  };
  return {
    get(key) {
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage()?.setItem(key, value);
      } catch {
        // Full or blocked: nothing to do.
      }
    },
    remove(key) {
      try {
        storage()?.removeItem(key);
      } catch {
        // Nothing to do.
      }
    },
  };
}

/** The browser's localStorage, or null where there is none (the server, blocked storage). */
export function browserStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}
