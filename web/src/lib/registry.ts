import { WAKING_UP } from './errors';
import { contactErrors, RSVP_LIMITS, RSVP_TOKEN_PATTERN, type RsvpSendResult, safeStorage } from './rsvp';
import type { ApiErrorBody, PublicRegistryItem, PublicReservation, ReservationStatus } from './types';

/**
 * The gift registry for guests (stage 6 contract, "Website"). Pure helpers shared by the registry section on
 * the public page, the route handlers that pass requests on to the API, and the tests. Sending, the single
 * retry, reading answers and the safe storage wrapper come from the stage 5 RSVP helpers (lib/rsvp.ts).
 *
 * Privacy (D6): guests only ever see availability. Nothing here handles other guests' names or counts.
 */

export const REGISTRY_LIMITS = {
  name: 120,
  description: 1000,
  note: 300,
  quantityRequired: 100,
  /** One guest can hold at most this many of one item, across their active reservations. */
  perGuestPerItem: 5,
  items: 300,
  url: 2000,
} as const;

/** Manage tokens are random base64url strings; the length is the server's choice. */
export const MANAGE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
export const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** After this long, the button says the server may be waking up (the same as the RSVP form). */
export const RESERVE_SLOW_TEXT = 'Reserving… the first one can take up to a minute';

export function registryPath(slug: string): string {
  return `/${slug}/registry`;
}

// --- showing items ----------------------------------------------------------------------------------

export function isFullyReserved(item: Pick<PublicRegistryItem, 'remaining' | 'status'>): boolean {
  return item.status === 'fully_reserved' || item.remaining <= 0;
}

/** "2 of 4 still needed", "Still needed" (just one wanted) or "Reserved". */
export function availabilityLabel(item: Pick<PublicRegistryItem, 'remaining' | 'quantityRequired' | 'status'>): string {
  if (isFullyReserved(item)) return 'Reserved';
  if (item.quantityRequired <= 1) return 'Still needed';
  return `${item.remaining} of ${item.quantityRequired} still needed`;
}

/** How many this guest can still reserve: what is left, at most 5 each, less what they already hold. */
export function maxReservable(remaining: number, alreadyMine = 0): number {
  return Math.max(0, Math.min(remaining, REGISTRY_LIMITS.perGuestPerItem - Math.max(0, alreadyMine)));
}

/** True for a well-formed https:// address (images and shop links are external and https only). */
export function isHttpsUrl(text: string | null | undefined): boolean {
  if (!text || text.length > REGISTRY_LIMITS.url) return false;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

/** The items from GET /public/c/:slug/registry, made safe to render: bad entries dropped, links https only. */
export function normalizePublicItems(raw: unknown): PublicRegistryItem[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as { items?: unknown }).items : null;
  if (!Array.isArray(list)) return [];
  return list
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')
    .map((x) => {
      const required = Math.max(1, num(x.quantityRequired, 1));
      const remaining = Math.max(0, Math.min(required, num(x.remaining)));
      const imageUrl = str(x.imageUrl);
      const productUrl = str(x.productUrl);
      const price = num(x.pricePaise, -1);
      return {
        id: x.id as string,
        name: str(x.name) ?? 'A gift',
        description: str(x.description),
        imageUrl: imageUrl && isHttpsUrl(imageUrl) ? imageUrl : null,
        productUrl: productUrl && isHttpsUrl(productUrl) ? productUrl : null,
        pricePaise: price >= 0 ? Math.round(price) : null,
        quantityRequired: required,
        remaining,
        status: x.status === 'fully_reserved' || remaining === 0 ? 'fully_reserved' : 'available',
      };
    });
}

const STATUSES: readonly ReservationStatus[] = ['active', 'cancelled', 'delivered'];

function toReservation(raw: unknown): PublicReservation | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = (raw as { reservation?: unknown }).reservation ?? raw;
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.itemId !== 'string') return null;
  const nested = (raw as { item?: { name?: unknown } }).item;
  return {
    id: r.id,
    itemId: r.itemId,
    itemName: str(r.itemName) ?? str(nested?.name) ?? 'A gift',
    quantity: Math.max(1, num(r.quantity, 1)),
    status: STATUSES.includes(r.status as ReservationStatus) ? (r.status as ReservationStatus) : 'active',
  };
}

/** The guest's own active reservations from GET /public/registry/mine, whatever wrapper they come in. */
export function normalizeMine(raw: unknown): PublicReservation[] {
  const o = raw as Record<string, unknown> | null;
  const list = Array.isArray(raw) ? raw : o && typeof o === 'object' ? (o.reservations ?? o.items) : null;
  if (!Array.isArray(list)) return [];
  return list.map(toReservation).filter((r): r is PublicReservation => r !== null && r.status === 'active');
}

/** One reservation from a reserve or cancel answer (`{reservation}`). */
export function reservationFrom(raw: unknown): PublicReservation | null {
  return toReservation(raw);
}

/** How many of each item this guest holds, for the "at most 5 each" cap. */
export function mineByItem(mine: PublicReservation[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of mine) if (r.status === 'active') out[r.itemId] = (out[r.itemId] ?? 0) + r.quantity;
  return out;
}

// --- the live list ----------------------------------------------------------------------------------

export interface RegistryListState {
  phase: 'loading' | 'ready' | 'error';
  items: PublicRegistryItem[];
  /** The last failure. With items already shown, they stay (marked as maybe out of date). */
  error: string | null;
  /** A reload is running while the items show. */
  refreshing: boolean;
}

export type RegistryListAction =
  | { type: 'load' }
  | { type: 'loaded'; items: PublicRegistryItem[] }
  | { type: 'failed'; message: string };

export const initialListState: RegistryListState = { phase: 'loading', items: [], error: null, refreshing: false };

export function registryListReducer(state: RegistryListState, action: RegistryListAction): RegistryListState {
  switch (action.type) {
    case 'load':
      return state.phase === 'ready' ? { ...state, refreshing: true } : { ...state, phase: 'loading', error: null };
    case 'loaded':
      return { phase: 'ready', items: action.items, error: null, refreshing: false };
    case 'failed':
      return state.phase === 'ready'
        ? { ...state, error: action.message, refreshing: false }
        : { phase: 'error', items: [], error: action.message, refreshing: false };
  }
}

/** What the list area shows. */
export function listView(state: RegistryListState): 'loading' | 'error' | 'empty' | 'list' {
  if (state.phase === 'loading') return 'loading';
  if (state.phase === 'error') return 'error';
  return state.items.length === 0 ? 'empty' : 'list';
}

// --- the "I'll get this" form -----------------------------------------------------------------------

export interface ReserveFormValues {
  /** As chosen in the select ('1'…). */
  quantity: string;
  name: string;
  phone: string;
  email: string;
  note: string;
  /** The honeypot: people never see or fill it. */
  website: string;
}

/** A fresh form. Name and contact carry over from an earlier reservation on this page. */
export function emptyReserveValues(who: Partial<Pick<ReserveFormValues, 'name' | 'phone' | 'email'>> = {}): ReserveFormValues {
  return { quantity: '1', name: who.name ?? '', phone: who.phone ?? '', email: who.email ?? '', note: '', website: '' };
}

/** Field keys: 'quantity', 'name', 'contact', 'phone', 'email', 'note'. */
export type ReserveErrors = Record<string, string>;

export function checkReserve(
  values: ReserveFormValues,
  options: { personal: boolean; maxQuantity: number },
): { ok: true; quantity: number } | { ok: false; errors: ReserveErrors } {
  const errors: ReserveErrors = {};
  const max = Math.min(options.maxQuantity, REGISTRY_LIMITS.perGuestPerItem);
  const quantity = Number(values.quantity);
  if (max < 1) errors.quantity = 'There are none left to reserve.';
  else if (!Number.isInteger(quantity) || quantity < 1 || quantity > max) {
    errors.quantity = max === 1 ? 'You can reserve one.' : `Choose from 1 to ${max}.`;
  }
  if (!options.personal) Object.assign(errors, contactErrors(values));
  if (values.note.trim().length > REGISTRY_LIMITS.note) errors.note = `Please keep the note under ${REGISTRY_LIMITS.note} characters.`;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, quantity };
}

export const RESERVE_ERROR_ORDER = ['quantity', 'name', 'contact', 'phone', 'email', 'note'] as const;

export function reserveErrorOrder(errors: ReserveErrors): string[] {
  return RESERVE_ERROR_ORDER.filter((k) => errors[k]);
}

export interface ReserveBody {
  slug: string;
  itemId: string;
  quantity: number;
  idempotencyKey: string;
  note?: string;
  /** A personal link's token: the guest is known, so no name or contact. */
  token?: string;
  name?: string;
  phone?: string;
  email?: string;
  responseToken?: string;
  website?: string;
}

/**
 * The body for POST /public/registry/reserve. The caller builds it once and sends the very same body on the
 * single retry, so the repeat carries the same idempotencyKey and never makes a second hold.
 */
export function buildReserveBody(
  values: ReserveFormValues,
  quantity: number,
  options: { slug: string; itemId: string; idempotencyKey: string; personalToken?: string | null; responseToken?: string | null },
): ReserveBody {
  const body: ReserveBody = { slug: options.slug, itemId: options.itemId, quantity, idempotencyKey: options.idempotencyKey };
  const note = values.note.trim();
  if (note) body.note = note;
  if (options.personalToken && RSVP_TOKEN_PATTERN.test(options.personalToken)) {
    body.token = options.personalToken;
    return body;
  }
  body.name = values.name.trim();
  const phone = values.phone.trim();
  const email = values.email.trim();
  if (phone) body.phone = phone;
  if (email) body.email = email.toLowerCase();
  // The same guest as this browser's RSVP, when there is one (stage 5's token is shared).
  if (options.responseToken && RSVP_TOKEN_PATTERN.test(options.responseToken)) body.responseToken = options.responseToken;
  // Always sent, even empty: the server treats anything in it as a bot.
  body.website = values.website;
  return body;
}

/** A random UUID v4: crypto.randomUUID where there is one, else built from getRandomValues (plain http). */
export function newIdempotencyKey(c: Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string } = globalThis.crypto): string {
  if (typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      // Not a secure context: fall through.
    }
  }
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Whether the idempotency key must stay for the next try. After a network failure or a server error the hold
 * may exist already, so the same key goes again (the server answers with the original). After a clear "no"
 * (409, 400, 404…) nothing was held, so the next try is a new request.
 */
export function keepKeyAfter(result: RsvpSendResult<unknown>): boolean {
  if (result.ok) return false;
  return result.status === 0 || result.status >= 500 || result.error.code === 'network_unavailable' || result.error.code === 'network_error';
}

// --- errors -----------------------------------------------------------------------------------------

/** `details.remaining` of a 409 not_enough_left, or null. */
export function remainingFrom(details: unknown): number | null {
  const n = (details as { remaining?: unknown } | null)?.remaining;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

export type RegistryAction = 'list' | 'reserve' | 'mine' | 'cancel';

/** A sentence for guests from an error. Never shows raw server messages. */
export function registryErrorMessage(
  error: Pick<ApiErrorBody, 'code' | 'details'>,
  status: number,
  action: RegistryAction,
  options: { personal?: boolean } = {},
): string {
  switch (error.code) {
    case 'network_unavailable':
    case 'network_error':
      return WAKING_UP;
    case 'rate_limited':
      return 'That’s a lot at once. Please wait a few minutes and try again.';
    case 'not_enough_left': {
      const n = remainingFrom(error.details);
      if (n === null) return 'Someone just reserved this. Please choose again.';
      return n === 0 ? 'Someone just reserved the last one.' : `Someone just reserved this. ${n} left.`;
    }
    case 'limit_reached': {
      // With details: this guest's cap of 5 of one gift. Without: the site's guest list is full.
      const already = (error.details as { alreadyReserved?: unknown } | null)?.alreadyReserved;
      const max = (error.details as { maxPerGuest?: unknown } | null)?.maxPerGuest;
      if (typeof already === 'number' || typeof max === 'number') {
        const cap = typeof max === 'number' ? max : REGISTRY_LIMITS.perGuestPerItem;
        return typeof already === 'number' && already > 0
          ? `You can reserve up to ${cap} of one gift, and you already have ${already}.`
          : `You can reserve up to ${cap} of one gift.`;
      }
      return action === 'reserve'
        ? 'The guest list is full, so new reservations can’t be made online. Please tell the couple directly.'
        : 'Something went wrong. Please try again.';
    }
    case 'not_found':
      if (action === 'cancel') return 'This reservation was already cancelled.';
      if (options.personal) return 'We couldn’t confirm your invitation link. Please add your name and a phone or email, then reserve again.';
      if (action === 'reserve') return 'This gift isn’t on the list any more.';
      return 'The gift registry isn’t available right now.';
    case 'reservation_not_active': {
      const st = (error.details as { status?: unknown } | null)?.status;
      if (st === 'delivered') return 'This gift is already marked as delivered, so it can’t be cancelled here.';
      return 'This reservation was already cancelled.';
    }
    case 'conflict':
      return 'Something changed at the same time. Please try again.';
    case 'forbidden_origin':
      return 'Please use the registry page itself.';
    case 'validation_failed':
      return reserveValidationMessage(error.details);
    default:
      if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
      return 'Something went wrong. Please try again.';
  }
}

function reserveValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : Array.isArray(d.path) ? d.path.join('/') : '')).join(' ');
  if (/quantity/.test(paths)) return `Please choose how many, from 1 to ${REGISTRY_LIMITS.perGuestPerItem}.`;
  if (/email/.test(paths)) return 'Please check the email address.';
  if (/phone/.test(paths)) return 'Please add a phone number or an email, or check the one you gave.';
  if (/note/.test(paths)) return `Please keep the note under ${REGISTRY_LIMITS.note} characters.`;
  if (/name/.test(paths)) return 'Please check your name.';
  if (/itemId|slug/.test(paths)) return 'This gift has changed. Please reload the page and try again.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}

// --- this browser's reservations --------------------------------------------------------------------

/** One reservation this browser made: the plain manage token lives only here, never on the server. */
export interface StoredReservation {
  token: string;
  reservationId: string;
  itemId: string;
  itemName: string;
  quantity: number;
}

export const manageKey = (slug: string) => `risaina:registry:${slug}`;
const MAX_STORED = 50;

/** The stored list, as read from storage; anything malformed is dropped. */
export function parseStoredReservations(raw: string | null): StoredReservation[] {
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (x): x is StoredReservation =>
        !!x &&
        typeof x === 'object' &&
        typeof x.token === 'string' &&
        MANAGE_TOKEN_PATTERN.test(x.token) &&
        typeof x.reservationId === 'string' &&
        typeof x.itemId === 'string',
    )
    .map((x) => ({
      token: x.token,
      reservationId: x.reservationId,
      itemId: x.itemId,
      itemName: typeof x.itemName === 'string' ? x.itemName.slice(0, REGISTRY_LIMITS.name) : 'A gift',
      quantity: typeof x.quantity === 'number' && x.quantity >= 1 ? Math.floor(x.quantity) : 1,
    }))
    .slice(-MAX_STORED);
}

export interface ManageTokenStore {
  list(slug: string): StoredReservation[];
  add(slug: string, entry: StoredReservation): void;
  remove(slug: string, token: string): void;
  /**
   * After "mine" answered: forget the reservations it was asked about (by these tokens) that are no longer
   * active. Tokens it wasn't asked about stay.
   */
  keepOnly(slug: string, activeReservationIds: string[], askedTokens: string[]): void;
}

/**
 * Manage tokens per site in localStorage (key `risaina:registry:{slug}`), so "Cancel my reservation" works after
 * a reload. Never throws: in a private window or with storage blocked, the reservation still stands, this
 * browser just can't cancel it later (the couple can).
 */
export function createManageTokenStore(getStorage: () => Storage | null | undefined): ManageTokenStore {
  const storage = safeStorage(getStorage);
  const read = (slug: string) => parseStoredReservations(storage.get(manageKey(slug)));
  const write = (slug: string, list: StoredReservation[]) => {
    if (list.length === 0) storage.remove(manageKey(slug));
    else storage.set(manageKey(slug), JSON.stringify(list.slice(-MAX_STORED)));
  };
  return {
    list: read,
    add(slug, entry) {
      if (!MANAGE_TOKEN_PATTERN.test(entry.token)) return;
      write(slug, [...read(slug).filter((x) => x.token !== entry.token && x.reservationId !== entry.reservationId), entry]);
    },
    remove(slug, token) {
      write(slug, read(slug).filter((x) => x.token !== token));
    },
    keepOnly(slug, ids, askedTokens) {
      const keep = new Set(ids);
      const asked = new Set(askedTokens);
      const list = read(slug);
      const next = list.filter((x) => keep.has(x.reservationId) || !asked.has(x.token));
      if (next.length !== list.length) write(slug, next);
    },
  };
}

/** Who a personal link is for, handed from the personal page to the registry in the same tab. */
export interface PersonalIdentity {
  token: string;
  name: string;
}

export const personalKey = (slug: string) => `risaina:registry-personal:${slug}`;

/** The identity as read from storage, or null when missing or malformed. */
export function parsePersonal(raw: string | null): PersonalIdentity | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { token?: unknown; name?: unknown } | null;
    if (!o || typeof o.token !== 'string' || !RSVP_TOKEN_PATTERN.test(o.token)) return null;
    return { token: o.token, name: typeof o.name === 'string' ? o.name.slice(0, RSVP_LIMITS.name) : '' };
  } catch {
    return null;
  }
}

export interface PersonalStore {
  get(slug: string): PersonalIdentity | null;
  set(slug: string, identity: PersonalIdentity): void;
  clear(slug: string): void;
}

/**
 * The personal link's identity in sessionStorage (this tab only, gone when it closes), so /{slug}/registry knows
 * the guest without the token ever being in a URL they might share. Never in localStorage.
 */
export function createPersonalStore(getStorage: () => Storage | null | undefined): PersonalStore {
  const storage = safeStorage(getStorage);
  return {
    get(slug) {
      return parsePersonal(storage.get(personalKey(slug)));
    },
    set(slug, identity) {
      if (!RSVP_TOKEN_PATTERN.test(identity.token)) return;
      storage.set(personalKey(slug), JSON.stringify({ token: identity.token, name: identity.name.slice(0, RSVP_LIMITS.name) }));
    },
    clear(slug) {
      storage.remove(personalKey(slug));
    },
  };
}

export function browserSessionStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage;
}

/** At most this many manage tokens go to "mine" in one call (the newest). */
export const MINE_MAX_TOKENS = 20;

/** The API query for GET /public/registry/mine. Only the route handler builds it, server side. */
export function mineQuery(input: { slug: string; manageTokens?: string[]; token?: string; responseToken?: string }): string {
  const params = new URLSearchParams({ slug: input.slug });
  const tokens = (input.manageTokens ?? []).filter((t) => MANAGE_TOKEN_PATTERN.test(t)).slice(-MINE_MAX_TOKENS);
  if (tokens.length > 0) params.set('manageTokens', tokens.join(','));
  if (input.token && RSVP_TOKEN_PATTERN.test(input.token)) params.set('token', input.token);
  if (input.responseToken && RSVP_TOKEN_PATTERN.test(input.responseToken)) params.set('responseToken', input.responseToken);
  return params.toString();
}

/** "Reserved for you: 2 × Pressure cooker" style line for the "Your reservations" list. */
export function reservationLine(r: Pick<PublicReservation, 'itemName' | 'quantity'>): string {
  return r.quantity > 1 ? `${r.itemName} × ${r.quantity}` : r.itemName;
}
