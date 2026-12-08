import { WAKING_UP } from './errors';
import { formatRupees, groupIndian, rupeesToPaise } from './money';
import { isHttpsUrl, MANAGE_TOKEN_PATTERN, REGISTRY_LIMITS } from './registry';
import { contactErrors, RSVP_TOKEN_PATTERN, safeStorage } from './rsvp';
import type { ApiErrorBody, GoalProgress, PledgeStatus, PublicGifts, PublicGoal, PublicPledge, PublicUpi } from './types';

/**
 * Money gifts for guests (stages 7–8 contract, "Website"). Pure helpers shared by the gifts section on the public
 * page, the route handlers that pass requests on to the API, and the tests.
 *
 * Owner decision D1: Risaina never handles money. A guest pays the couple's own UPI directly, then records a
 * pledge, which stays "waiting" until the couple marks it received. Nothing here ever says a payment happened.
 * D6: guests see only confirmed progress, never names, amounts or pending totals.
 *
 * Sending, the single retry, the storage wrapper and idempotency keys come from the stage 5 and 6 helpers.
 */

export const GIFT_LIMITS = {
  /** ₹1 */
  minPaise: 100,
  /** ₹10,00,000 per pledge (stage 7–8 contract). */
  maxPaise: 100_000_000,
  message: 500,
  reference: 40,
  goalTitle: 120,
  goalDescription: 1000,
  goals: 50,
  payeeName: 80,
} as const;

/** ₹501, ₹1,100, ₹2,100 and ₹5,100: the customary round-plus-one amounts. */
export const QUICK_AMOUNTS_PAISE = [50_100, 110_000, 210_000, 510_000] as const;

/** The contract's UPI ID format: a handle, "@", then the bank or app's name. */
export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$/;

/** UPI apps show a short note; longer ones are cut or refused by some apps. */
export const UPI_NOTE_MAX = 50;

/** After this long, the button says the server may be waking up. */
export const PLEDGE_SLOW_TEXT = 'Saving… the first one can take up to a minute';

export function giftsPath(slug: string): string {
  return `/${slug}/gifts`;
}

export function isUpiId(text: string | null | undefined): boolean {
  return !!text && UPI_ID_PATTERN.test(text.trim());
}

// --- amounts ----------------------------------------------------------------------------------------

export type AmountResult = { ok: true; paise: number } | { ok: false; error: string };

/**
 * A gift amount typed in rupees ("2,100", "₹ 5100", "1100.50") → whole paise, from ₹1 to ₹10,00,000. Indian
 * grouping and a leading ₹ or Rs are fine; more than two decimals are not.
 */
export function parseGiftAmount(text: string): AmountResult {
  const digits = text.replace(/[^\d.]/g, '').split('.')[0] ?? '';
  if (digits.replace(/^0+/, '').length > 9) return { ok: false, error: tooMuchText() };
  const read = rupeesToPaise(text);
  if (!read.ok) return { ok: false, error: 'Please enter an amount in rupees, like 2,100 or 1100.50.' };
  if (read.paise === null) return { ok: false, error: 'Please choose or enter an amount.' };
  if (read.paise < GIFT_LIMITS.minPaise) return { ok: false, error: `The smallest gift here is ${formatRupees(GIFT_LIMITS.minPaise)}.` };
  if (read.paise > GIFT_LIMITS.maxPaise) return { ok: false, error: tooMuchText() };
  return { ok: true, paise: read.paise };
}

function tooMuchText(): string {
  return `Please keep one gift up to ${formatRupees(GIFT_LIMITS.maxPaise)}. You can record more than one.`;
}

/** True for a whole number of paise within the pledge limits (the route handler's check too). */
export function isGiftAmount(paise: unknown): paise is number {
  return typeof paise === 'number' && Number.isInteger(paise) && paise >= GIFT_LIMITS.minPaise && paise <= GIFT_LIMITS.maxPaise;
}

/** 50100 → "501.00": rupees with exactly two decimals, as UPI's `am` expects. No floating point. */
export function upiAmount(paise: number): string {
  const whole = Math.max(0, Math.round(paise));
  return `${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, '0')}`;
}

/** "₹2,100", for buttons ("Send ₹2,100"). */
export function amountLabel(paise: number): string {
  return formatRupees(paise);
}

// --- the UPI link -----------------------------------------------------------------------------------

/** Cuts text to `max` characters (by code point, so an emoji or Devanagari isn't split) and drops control characters. */
export function clip(text: string, max: number): string {
  const visible = Array.from(text, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f ? ' ' : ch;
  }).join('');
  const clean = visible.replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length <= max ? clean : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** The note guests' UPI apps show: "Gift for Aanya & Kabir", or the goal ("Honeymoon fund · gift"). */
export function upiNote(couple: string, goalTitle?: string | null): string {
  if (goalTitle && goalTitle.trim()) return clip(`${goalTitle.trim()} · gift`, UPI_NOTE_MAX);
  return clip(couple.trim() ? `Gift for ${couple.trim()}` : 'Wedding gift', UPI_NOTE_MAX);
}

export interface UpiLinkInput {
  upiId: string | null | undefined;
  /** The couple's payee name; falls back to their names. */
  payeeName: string | null | undefined;
  /** Null leaves the amount for the guest to type. */
  amountPaise: number | null;
  note: string;
}

/**
 * `upi://pay?pa=…&pn=…&am=…&cu=INR&tn=…`, the standard UPI deep link (NPCI's linking spec), or null without a valid
 * UPI ID. Names and notes are percent-encoded (`&`, `#`, `+`, `%`, spaces and non-Latin letters all survive);
 * the UPI ID is checked against the contract's pattern, whose characters are all URL-safe, and sent as is,
 * because some UPI apps don't decode `%40` in `pa`.
 */
export function buildUpiUrl(input: UpiLinkInput): string | null {
  const pa = input.upiId?.trim() ?? '';
  if (!UPI_ID_PATTERN.test(pa)) return null;
  const parts = [`pa=${pa}`];
  const pn = clip(input.payeeName ?? '', GIFT_LIMITS.payeeName);
  if (pn) parts.push(`pn=${encodeURIComponent(pn)}`);
  if (input.amountPaise !== null && isGiftAmount(input.amountPaise)) parts.push(`am=${upiAmount(input.amountPaise)}`);
  parts.push('cu=INR');
  const tn = clip(input.note, UPI_NOTE_MAX);
  if (tn) parts.push(`tn=${encodeURIComponent(tn)}`);
  return `upi://pay?${parts.join('&')}`;
}

// --- what guests see --------------------------------------------------------------------------------

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/**
 * The progress a goal shows, from the API's `progress` (already chosen by progressDisplay): confirmed money and the
 * target, a percent, or nothing. Only these fields are read, so nothing else a response carries can show.
 */
export function normalizeProgress(raw: unknown): GoalProgress {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const percent = num(o.percent);
  if (percent !== null) return { kind: 'percent', percent: Math.max(0, Math.min(100, Math.floor(percent))) };
  const confirmed = num(o.confirmedPaise);
  if (confirmed !== null) {
    const target = num(o.targetPaise);
    return { kind: 'amount', confirmedPaise: Math.max(0, Math.round(confirmed)), targetPaise: target !== null && target > 0 ? Math.round(target) : null };
  }
  return null;
}

export interface ProgressView {
  /** "₹12,000 of ₹50,000", "40% of the goal", "₹12,000 so far". */
  text: string;
  /** For the bar, 0–100, or null when there is nothing to fill (no target). */
  percent: number | null;
}

/**
 * The words and bar for a goal's progress. It takes only the progress object, which holds confirmed money alone,
 * so it can't show pending pledges, counts or names (D6).
 */
export function progressView(progress: GoalProgress): ProgressView | null {
  if (!progress) return null;
  if (progress.kind === 'percent') return { text: `${progress.percent}% of the goal`, percent: progress.percent };
  const { confirmedPaise, targetPaise } = progress;
  if (targetPaise) {
    const percent = Math.max(0, Math.min(100, Math.floor((confirmedPaise / targetPaise) * 100)));
    return { text: `${formatRupees(confirmedPaise)} of ${formatRupees(targetPaise)}`, percent };
  }
  return { text: `${formatRupees(confirmedPaise)} so far`, percent: null };
}

/** GET /public/c/:slug/gifts, made safe to render: only known fields, pictures https only, bad goals dropped. */
export function normalizePublicGifts(raw: unknown): PublicGifts {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const u = o.upi && typeof o.upi === 'object' ? (o.upi as Record<string, unknown>) : null;
  const upiId = u ? str(u.upiId) : null;
  const qrUrl = u ? str(u.qrUrl) : null;
  const upi: PublicUpi | null = u
    ? {
        upiId: upiId && isUpiId(upiId) ? upiId.trim() : null,
        payeeName: str(u.payeeName)?.trim() ?? null,
        qrUrl: qrUrl && isSafeImageUrl(qrUrl) ? qrUrl : null,
      }
    : null;
  const list = Array.isArray(o.goals) ? o.goals : [];
  const goals: PublicGoal[] = list
    .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object' && typeof (g as { id?: unknown }).id === 'string')
    .map((g) => {
      const image = str(g.imageUrl);
      const target = num(g.targetPaise);
      const progress = normalizeProgress(g.progress);
      return {
        id: g.id as string,
        title: str(g.title) ?? 'A gift',
        description: str(g.description),
        imageUrl: image && isHttpsUrl(image) ? image : null,
        // Only with the amount display: a target next to a percent would reveal the confirmed amount (D6).
        targetPaise: progress?.kind === 'amount' && target !== null && target > 0 ? Math.round(target) : null,
        progress,
        closed: g.closed === true || g.status === 'closed',
      };
    });
  return { upi: upi && (upi.upiId || upi.qrUrl) ? upi : null, goals };
}

/**
 * The uploaded QR's address: https, or http on localhost (the API's development storage). Never anything a
 * browser would run.
 */
export function isSafeImageUrl(text: string): boolean {
  if (isHttpsUrl(text)) return true;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

/** Whether a guest can choose a goal (closed ones show, marked "Closed", but can't be picked). */
export function canPick(goal: Pick<PublicGoal, 'closed'>): boolean {
  return !goal.closed;
}

// --- pledge statuses --------------------------------------------------------------------------------

export const PLEDGE_STATUSES: readonly PledgeStatus[] = ['pending', 'received', 'rejected', 'withdrawn'];

/** How a guest reads their own pledge. Never "paid": only the couple can say the money reached them. */
export function pledgeStatusLabel(status: PledgeStatus, couple: string): string {
  const who = couple.trim() || 'the couple';
  switch (status) {
    case 'pending':
      return `Waiting for ${who} to confirm`;
    case 'received':
      return `Received by ${who} ✓`;
    case 'rejected':
      return `Not received: please check with ${who}`;
    case 'withdrawn':
      return 'Withdrawn';
  }
}

/** "₹2,100 · Honeymoon fund" or "₹2,100 · General gift". */
export function pledgeLine(p: Pick<PublicPledge, 'amountPaise' | 'goalTitle'>): string {
  return `${formatRupees(p.amountPaise)} · ${p.goalTitle?.trim() || GENERAL_GIFT}`;
}

export const GENERAL_GIFT = 'General gift';

function toPledge(raw: unknown): PublicPledge | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = ((raw as { pledge?: unknown }).pledge ?? raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.id !== 'string') return null;
  const amount = num(o.amountPaise);
  if (amount === null) return null;
  const nestedGoal = (raw as { goal?: { title?: unknown } | null }).goal;
  return {
    id: o.id,
    goalTitle: str(o.goalTitle) ?? str(nestedGoal?.title) ?? null,
    amountPaise: Math.round(amount),
    status: PLEDGE_STATUSES.includes(o.status as PledgeStatus) ? (o.status as PledgeStatus) : 'pending',
    createdAt: str(o.createdAt),
  };
}

/** One pledge from a pledge or withdraw answer (`{pledge}`). */
export function pledgeFrom(raw: unknown): PublicPledge | null {
  return toPledge(raw);
}

/** The guest's own pledges from GET /public/gifts/mine (all statuses), newest first. */
export function normalizeMyPledges(raw: unknown): PublicPledge[] {
  const o = raw as Record<string, unknown> | null;
  const list = Array.isArray(raw) ? raw : o && typeof o === 'object' ? (o.pledges ?? o.items) : null;
  if (!Array.isArray(list)) return [];
  return list
    .map(toPledge)
    .filter((p): p is PublicPledge => p !== null)
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

// --- the form ---------------------------------------------------------------------------------------

/** '' is "General gift" (no goal). */
export const GENERAL_GOAL = '';

export interface PledgeFormValues {
  goalId: string;
  /** A quick pick's paise as a string, or 'custom'. '' before choosing. */
  amountChoice: string;
  customAmount: string;
  reference: string;
  message: string;
  name: string;
  phone: string;
  email: string;
  /** The honeypot: people never see or fill it. */
  website: string;
}

export function emptyPledgeValues(who: Partial<Pick<PledgeFormValues, 'name' | 'phone' | 'email'>> = {}): PledgeFormValues {
  return {
    goalId: GENERAL_GOAL,
    amountChoice: '',
    customAmount: '',
    reference: '',
    message: '',
    name: who.name ?? '',
    phone: who.phone ?? '',
    email: who.email ?? '',
    website: '',
  };
}

/** The chosen amount, from a quick pick or what was typed. */
export function chosenAmount(values: Pick<PledgeFormValues, 'amountChoice' | 'customAmount'>): AmountResult {
  if (values.amountChoice && values.amountChoice !== 'custom') {
    const paise = Number(values.amountChoice);
    return isGiftAmount(paise) ? { ok: true, paise } : { ok: false, error: 'Please choose or enter an amount.' };
  }
  if (values.amountChoice === 'custom') return parseGiftAmount(values.customAmount);
  return { ok: false, error: 'Please choose or enter an amount.' };
}

/** Field keys: 'goal', 'amount', 'name', 'contact', 'phone', 'email', 'reference', 'message'. */
export type PledgeErrors = Record<string, string>;

/** Step one: a goal that is still open (or General gift) and an amount. */
export function checkChoice(
  values: PledgeFormValues,
  goals: Array<Pick<PublicGoal, 'id' | 'closed'>>,
): { ok: true; amountPaise: number } | { ok: false; errors: PledgeErrors } {
  const errors: PledgeErrors = {};
  if (values.goalId !== GENERAL_GOAL) {
    const goal = goals.find((g) => g.id === values.goalId);
    if (!goal) errors.goal = 'That goal isn’t on the list any more. Please choose again.';
    else if (goal.closed) errors.goal = 'That goal is closed. Please choose another, or a general gift.';
  }
  const amount = chosenAmount(values);
  if (!amount.ok) errors.amount = amount.error;
  if (Object.keys(errors).length > 0 || !amount.ok) return { ok: false, errors };
  return { ok: true, amountPaise: amount.paise };
}

/** The record step: who they are (not on a personal link), and the optional reference and message. */
export function checkRecord(values: PledgeFormValues, options: { personal: boolean }): PledgeErrors {
  const errors: PledgeErrors = options.personal ? {} : contactErrors(values);
  const reference = values.reference.trim();
  if (reference.length > GIFT_LIMITS.reference) errors.reference = `Please keep the reference under ${GIFT_LIMITS.reference} characters.`;
  else if (reference && !/^[A-Za-z0-9 ./#-]+$/.test(reference)) errors.reference = 'Use only the letters and numbers of the reference.';
  if (values.message.trim().length > GIFT_LIMITS.message) errors.message = `Please keep the message under ${GIFT_LIMITS.message} characters.`;
  return errors;
}

export const PLEDGE_ERROR_ORDER = ['goal', 'amount', 'name', 'contact', 'phone', 'email', 'reference', 'message'] as const;

export function pledgeErrorOrder(errors: PledgeErrors): string[] {
  return PLEDGE_ERROR_ORDER.filter((k) => errors[k]);
}

export interface PledgeBody {
  slug: string;
  goalId?: string;
  amountPaise: number;
  message?: string;
  guestReference?: string;
  idempotencyKey: string;
  token?: string;
  name?: string;
  phone?: string;
  email?: string;
  responseToken?: string;
  website?: string;
}

/**
 * The body for POST /public/gifts/pledge. The caller builds it once and sends the very same body on the single
 * retry, so a repeat carries the same idempotencyKey and never records the gift twice.
 */
export function buildPledgeBody(
  values: PledgeFormValues,
  amountPaise: number,
  options: { slug: string; idempotencyKey: string; personalToken?: string | null; responseToken?: string | null },
): PledgeBody {
  const body: PledgeBody = { slug: options.slug, amountPaise, idempotencyKey: options.idempotencyKey };
  if (values.goalId !== GENERAL_GOAL) body.goalId = values.goalId;
  const message = values.message.trim();
  if (message) body.message = message;
  const reference = values.reference.trim();
  if (reference) body.guestReference = reference;
  if (options.personalToken && RSVP_TOKEN_PATTERN.test(options.personalToken)) {
    body.token = options.personalToken;
    return body;
  }
  body.name = values.name.trim();
  const phone = values.phone.trim();
  const email = values.email.trim();
  if (phone) body.phone = phone;
  if (email) body.email = email.toLowerCase();
  if (options.responseToken && RSVP_TOKEN_PATTERN.test(options.responseToken)) body.responseToken = options.responseToken;
  // Always sent, even empty: the server treats anything in it as a bot.
  body.website = values.website;
  return body;
}

// --- errors -----------------------------------------------------------------------------------------

export type GiftsAction = 'list' | 'pledge' | 'mine' | 'withdraw';

/** A sentence for guests from an error. Never shows raw server messages. */
export function giftsErrorMessage(
  error: Pick<ApiErrorBody, 'code' | 'details'>,
  status: number,
  action: GiftsAction,
  options: { personal?: boolean; couple?: string } = {},
): string {
  const couple = options.couple?.trim() || 'the couple';
  switch (error.code) {
    case 'network_unavailable':
    case 'network_error':
      return WAKING_UP;
    case 'rate_limited':
      return 'That’s a lot at once. Please wait a few minutes and try again.';
    case 'goal_closed':
      return 'This goal has just closed. Please choose another, or send a general gift.';
    case 'pledge_not_pending':
      return `${upper(couple)} have already looked at this gift, so it can’t be withdrawn here. Please talk to them directly.`;
    case 'limit_reached':
      return `Gifts can’t be recorded online just now. Please let ${couple} know directly.`;
    case 'not_found':
      if (action === 'withdraw') return 'We couldn’t find this gift record. It may already be withdrawn.';
      if (options.personal) return 'We couldn’t confirm your invitation link. Please add your name and a phone or email, then try again.';
      if (action === 'pledge') return 'That goal isn’t on the list any more. Please choose again.';
      return 'Money gifts aren’t available on this site right now.';
    case 'conflict':
      return 'Something changed at the same time. Please try again.';
    case 'forbidden_origin':
      return 'Please use the gifts page itself.';
    case 'validation_failed':
      return pledgeValidationMessage(error.details);
    default:
      if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
      return 'Something went wrong. Please try again.';
  }
}

function upper(s: string): string {
  return s ? `${s[0].toUpperCase()}${s.slice(1)}` : s;
}

function pledgeValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : Array.isArray(d.path) ? d.path.join('/') : '')).join(' ');
  if (/amountPaise/.test(paths)) return `Please choose an amount from ${formatRupees(GIFT_LIMITS.minPaise)} to ${formatRupees(GIFT_LIMITS.maxPaise)}.`;
  if (/guestReference/.test(paths)) return `Please keep the reference under ${GIFT_LIMITS.reference} characters.`;
  if (/message/.test(paths)) return `Please keep the message under ${GIFT_LIMITS.message} characters.`;
  if (/email/.test(paths)) return 'Please check the email address.';
  if (/phone/.test(paths)) return 'Please add a phone number or an email, or check the one you gave.';
  if (/name/.test(paths)) return 'Please check your name.';
  if (/goalId|slug/.test(paths)) return 'The gift list has changed. Please reload the page and try again.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}

// --- this browser's pledges -------------------------------------------------------------------------

/** One pledge this browser recorded: the plain manage token lives only here, never on the server. */
export interface StoredPledge {
  token: string;
  pledgeId: string;
}

export const pledgeKey = (slug: string) => `risaina:gifts:${slug}`;
const MAX_STORED = 50;

export function parseStoredPledges(raw: string | null): StoredPledge[] {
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
      (x): x is StoredPledge =>
        !!x && typeof x === 'object' && typeof x.token === 'string' && MANAGE_TOKEN_PATTERN.test(x.token) && typeof x.pledgeId === 'string',
    )
    .map((x) => ({ token: x.token, pledgeId: x.pledgeId.slice(0, 64) }))
    .slice(-MAX_STORED);
}

export interface PledgeTokenStore {
  list(slug: string): StoredPledge[];
  add(slug: string, entry: StoredPledge): void;
  remove(slug: string, token: string): void;
}

/**
 * Manage tokens per site in localStorage (`risaina:gifts:{slug}`), so "Your gifts" and Withdraw work after a reload.
 * Never throws: in a private window or with storage blocked, the pledge still stands; this browser just can't
 * show or withdraw it later (the couple still sees it).
 */
export function createPledgeTokenStore(getStorage: () => Storage | null | undefined): PledgeTokenStore {
  const storage = safeStorage(getStorage);
  const read = (slug: string) => parseStoredPledges(storage.get(pledgeKey(slug)));
  const write = (slug: string, list: StoredPledge[]) => {
    if (list.length === 0) storage.remove(pledgeKey(slug));
    else storage.set(pledgeKey(slug), JSON.stringify(list.slice(-MAX_STORED)));
  };
  return {
    list: read,
    add(slug, entry) {
      if (!MANAGE_TOKEN_PATTERN.test(entry.token)) return;
      write(slug, [...read(slug).filter((x) => x.token !== entry.token && x.pledgeId !== entry.pledgeId), entry]);
    },
    remove(slug, token) {
      write(slug, read(slug).filter((x) => x.token !== token));
    },
  };
}

/** A goal picture: the same external https rule as registry pictures. */
export function goalImage(url: string | null | undefined): string | null {
  return url && url.length <= REGISTRY_LIMITS.url && isHttpsUrl(url) ? url : null;
}

/** "12,50,000" for an amount field's hint, without the ₹. */
export function rupeesDigits(paise: number): string {
  return groupIndian(String(Math.floor(paise / 100)));
}
