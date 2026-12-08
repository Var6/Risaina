import { friendlyError, WAKING_UP } from './errors';
import { GENERAL_GIFT, GIFT_LIMITS, UPI_ID_PATTERN } from './gifts';
import { formatRupees, MAX_PAISE, paiseToRupeesInput, rupeesToPaise } from './money';
import { isHttpsUrl, REGISTRY_LIMITS } from './registry';
import type {
  ApiErrorBody,
  GiftGoal,
  GiftSummary,
  GoalStatus,
  PledgeListItem,
  PledgePage,
  PledgeStatus,
  ProgressDisplay,
  UpiSettings,
} from './types';

/**
 * Dashboard → Money gifts (stages 7–8): pure helpers for the couple's side. Copy here never says Risaina received
 * or holds money: the couple's own UPI does, and only the couple can say a gift arrived.
 */

export const PLEDGE_PAGE_SIZE = 50;

/** The owner routes of the API (all under /api/v1), in one place. */
export const giftsApi = {
  goals: (id: string) => `/celebrations/${id}/gifts/goals`,
  goal: (id: string, goalId: string) => `/celebrations/${id}/gifts/goals/${goalId}`,
  reorder: (id: string) => `/celebrations/${id}/gifts/goals/reorder`,
  pledges: (id: string) => `/celebrations/${id}/gifts/pledges`,
  pledge: (id: string, pledgeId: string) => `/celebrations/${id}/gifts/pledges/${pledgeId}`,
  summary: (id: string) => `/celebrations/${id}/gifts/summary`,
  exportCsv: (id: string) => `/celebrations/${id}/gifts/pledges/export.csv`,
  qrUpload: (id: string) => `/celebrations/${id}/upi-qr/upload`,
  qrComplete: (id: string) => `/celebrations/${id}/upi-qr/complete`,
  qr: (id: string) => `/celebrations/${id}/upi-qr`,
} as const;

/** The query for the pledge list: status and goal filters ('general' for General gifts, no goal) and the cursor. */
export function pledgeQuery(options: { status?: string | null; goalId?: string | null; cursor?: string | null }): string {
  const params = new URLSearchParams({ limit: String(PLEDGE_PAGE_SIZE) });
  if (options.status && (PLEDGE_STATUS_SET as Set<string>).has(options.status)) params.set('status', options.status);
  if (options.goalId) params.set('goalId', options.goalId);
  if (options.cursor) params.set('cursor', options.cursor.slice(0, 500));
  return params.toString();
}

const PLEDGE_STATUS_SET = new Set<PledgeStatus>(['pending', 'received', 'rejected', 'withdrawn']);

// --- UPI settings -----------------------------------------------------------------------------------

export interface UpiFormValues {
  upiId: string;
  payeeName: string;
}

export function upiValues(upi: UpiSettings | null | undefined): UpiFormValues {
  return { upiId: upi?.upiId ?? '', payeeName: upi?.payeeName ?? '' };
}

/** What someone typed as a UPI ID, tidied: spaces dropped (copied IDs often carry one). Case is kept. */
export function tidyUpiId(text: string): string {
  return text.replace(/\s+/g, '');
}

/** Why a UPI ID can't be saved, or null when it's empty (allowed with a QR) or well formed. */
export function upiIdProblem(text: string): string | null {
  const value = tidyUpiId(text);
  if (!value) return null;
  if (!value.includes('@')) return 'A UPI ID has an @ in it, like yourname@okaxis or 98200xxxxx@ybl.';
  const [handle, bank] = [value.slice(0, value.lastIndexOf('@')), value.slice(value.lastIndexOf('@') + 1)];
  if (handle.length < 2) return 'The part before the @ looks too short.';
  if (!bank || !/^[A-Za-z]/.test(bank) || bank.length < 2) return 'After the @ comes your bank or app’s name, like okaxis, ybl or paytm.';
  if (!UPI_ID_PATTERN.test(value)) return 'Use only letters, numbers, dots, dashes and underscores, like yourname@okaxis.';
  return null;
}

export type UpiFieldErrors = Partial<Record<keyof UpiFormValues, string>>;

export function checkUpiForm(
  values: UpiFormValues,
): { ok: true; upi: { upiId: string | null; payeeName: string | null } } | { ok: false; errors: UpiFieldErrors } {
  const errors: UpiFieldErrors = {};
  const problem = upiIdProblem(values.upiId);
  if (problem) errors.upiId = problem;
  const payee = values.payeeName.trim();
  if (payee.length > GIFT_LIMITS.payeeName) errors.payeeName = `Use up to ${GIFT_LIMITS.payeeName} characters.`;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, upi: { upiId: tidyUpiId(values.upiId) || null, payeeName: payee || null } };
}

/** Only what changed, for the celebration PATCH (`upi` merges on the server, like `gifts`). */
export function upiPatchFrom(
  next: { upiId: string | null; payeeName: string | null },
  current: UpiSettings | null | undefined,
): { upiId?: string | null; payeeName?: string | null } {
  const patch: { upiId?: string | null; payeeName?: string | null } = {};
  if (next.upiId !== (current?.upiId ?? null)) patch.upiId = next.upiId;
  if (next.payeeName !== (current?.payeeName ?? null)) patch.payeeName = next.payeeName;
  return patch;
}

/**
 * The headers for the storage PUT, from the API's upload answer: the signed ones (Content-Type, x-amz-*, …) are
 * kept; Content-Length and Host are left to fetch, which sets them from the body and the URL.
 */
export function uploadHeaders(signed: unknown, contentType: string): Record<string, string> {
  const out: Record<string, string> = { 'content-type': contentType };
  if (signed && typeof signed === 'object' && !Array.isArray(signed)) {
    for (const [key, value] of Object.entries(signed as Record<string, unknown>)) {
      const k = key.toLowerCase();
      if (typeof value !== 'string' || /[\r\n]/.test(value) || !/^[a-z0-9-]+$/.test(k)) continue;
      if (k === 'content-length' || k === 'host' || k === 'connection' || k === 'transfer-encoding') continue;
      out[k] = value;
    }
  }
  return out;
}

/**
 * The storage URL the API signed: https; plain http only to this machine (the API's development storage), or
 * anywhere outside production (a phone-testing setup on the local network).
 */
export function isUploadUrl(text: unknown, allowHttp = false): text is string {
  if (typeof text !== 'string' || text.length > 4000) return false;
  try {
    const url = new URL(text);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:') return false;
    return allowHttp || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

/** Money gifts can be switched on only with somewhere to send money (the API says 409 upi_missing otherwise). */
export function hasPayTarget(upi: UpiSettings | null | undefined): boolean {
  return !!(upi && (upi.upiId || upi.qrMediaId));
}

/**
 * The UPI settings from a celebration-shaped answer: `{celebration: {upi}}`, and for the QR routes
 * `{celebration, qr: {mediaId, url, expiresAt} | null}`, whose signed `url` becomes `qrUrl` for the preview.
 */
export function upiFrom(raw: unknown): UpiSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const c = (o.celebration && typeof o.celebration === 'object' ? (o.celebration as Record<string, unknown>) : o) as Record<string, unknown>;
  const u = (c.upi && typeof c.upi === 'object' ? c.upi : null) as Record<string, unknown> | null;
  if (!u) return null;
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return { upiId: s(u.upiId), payeeName: s(u.payeeName), qrMediaId: s(u.qrMediaId), qrUrl: s(u.qrUrl) ?? qrUrlFrom(raw) };
}

/** The signed preview link from GET/POST/DELETE …/upi-qr (`{qr: {url}}`), or null. */
export function qrUrlFrom(raw: unknown): string | null {
  const qr = raw && typeof raw === 'object' ? (raw as { qr?: unknown }).qr : null;
  const url = qr && typeof qr === 'object' ? (qr as { url?: unknown }).url : null;
  return typeof url === 'string' && url ? url : null;
}

// --- goals ------------------------------------------------------------------------------------------

export interface GoalFormValues {
  title: string;
  description: string;
  /** Rupees as typed; empty for no target. */
  target: string;
  imageUrl: string;
  progressDisplay: ProgressDisplay;
  status: GoalStatus;
}

export interface GoalBody {
  title: string;
  description: string | null;
  imageUrl: string | null;
  targetPaise: number | null;
  progressDisplay: ProgressDisplay;
  status: GoalStatus;
}

export type GoalFieldErrors = Partial<Record<keyof GoalFormValues, string>>;
export const GOAL_FIELD_ORDER = ['title', 'target', 'progressDisplay', 'imageUrl', 'description'] as const;

export const PROGRESS_DISPLAY_OPTIONS: ReadonlyArray<{ value: ProgressDisplay; label: string; hint: string }> = [
  { value: 'amount', label: 'Amount', hint: 'Guests see “₹12,000 of ₹50,000”.' },
  { value: 'percent', label: 'Percent', hint: 'Guests see “24% of the goal”. Needs a target.' },
  { value: 'none', label: 'Nothing', hint: 'Guests see no progress at all.' },
];

export function emptyGoalValues(): GoalFormValues {
  return { title: '', description: '', target: '', imageUrl: '', progressDisplay: 'amount', status: 'active' };
}

export function goalValues(goal: GiftGoal): GoalFormValues {
  return {
    title: goal.title,
    description: goal.description ?? '',
    target: paiseToRupeesInput(goal.targetPaise),
    imageUrl: goal.imageUrl ?? '',
    progressDisplay: goal.progressDisplay,
    status: goal.status,
  };
}

/** Checks the goal form like the API does: title 1–120, target at least ₹1, picture https, percent needs a target. */
export function checkGoalForm(values: GoalFormValues): { ok: true; body: GoalBody } | { ok: false; errors: GoalFieldErrors } {
  const errors: GoalFieldErrors = {};
  const title = values.title.trim();
  if (!title) errors.title = 'Please give the goal a name, like “Honeymoon” or “Our first home”.';
  else if (title.length > GIFT_LIMITS.goalTitle) errors.title = `Use up to ${GIFT_LIMITS.goalTitle} characters.`;

  const description = values.description.trim();
  if (description.length > GIFT_LIMITS.goalDescription) errors.description = `Use up to ${GIFT_LIMITS.goalDescription} characters.`;

  const target = rupeesToPaise(values.target);
  if (!target.ok) errors.target = target.error.replace('price', 'target');
  else if (target.paise !== null && target.paise < 100) errors.target = 'A target needs to be at least ₹1.';

  const targetPaise = target.ok ? target.paise : null;
  if (values.progressDisplay === 'percent' && target.ok && targetPaise === null) {
    errors.progressDisplay = 'Showing a percent needs a target. Add one, or show the amount instead.';
  }

  const image = values.imageUrl.trim();
  if (image) {
    if (image.length > REGISTRY_LIMITS.url) errors.imageUrl = 'That link is too long.';
    else if (/^http:\/\//i.test(image)) errors.imageUrl = 'Please use the https:// version of this link.';
    else if (!isHttpsUrl(image)) errors.imageUrl = 'Paste the picture’s full address, starting with https://';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      title,
      description: description || null,
      imageUrl: image || null,
      targetPaise,
      progressDisplay: values.progressDisplay,
      status: values.status,
    },
  };
}

/** Only what changed, for PATCH. */
export function goalPatchFrom(body: GoalBody, goal: GiftGoal): Partial<GoalBody> {
  const patch: Partial<GoalBody> = {};
  if (body.title !== goal.title) patch.title = body.title;
  if (body.description !== (goal.description ?? null)) patch.description = body.description;
  if (body.imageUrl !== (goal.imageUrl ?? null)) patch.imageUrl = body.imageUrl;
  if (body.targetPaise !== (goal.targetPaise ?? null)) patch.targetPaise = body.targetPaise;
  if (body.progressDisplay !== goal.progressDisplay) patch.progressDisplay = body.progressDisplay;
  if (body.status !== goal.status) patch.status = body.status;
  return patch;
}

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  active: 'Open',
  closed: 'Closed',
  hidden: 'Hidden',
};

/** "₹12,000 of ₹50,000 confirmed" for the couple's own goal row. */
export function goalProgressLine(goal: Pick<GiftGoal, 'confirmedPaise' | 'targetPaise'>): string {
  const confirmed = formatRupees(goal.confirmedPaise ?? 0);
  return goal.targetPaise ? `${confirmed} of ${formatRupees(goal.targetPaise)} confirmed` : `${confirmed} confirmed`;
}

/** What guests see of this goal's progress, in words, for the couple. */
export function guestSeesLine(goal: Pick<GiftGoal, 'progressDisplay' | 'targetPaise' | 'confirmedPaise'>): string {
  if (goal.progressDisplay === 'none') return 'Guests see no progress.';
  if (goal.progressDisplay === 'percent') {
    if (!goal.targetPaise) return 'Guests see no progress (a percent needs a target).';
    return `Guests see ${Math.min(100, Math.floor(((goal.confirmedPaise ?? 0) / goal.targetPaise) * 100))}%.`;
  }
  return goal.targetPaise
    ? `Guests see ${formatRupees(goal.confirmedPaise ?? 0)} of ${formatRupees(goal.targetPaise)}.`
    : `Guests see ${formatRupees(goal.confirmedPaise ?? 0)} so far.`;
}

/** The goal list's answer, whatever wrapper it comes in. */
export function goalsFrom(raw: unknown): GiftGoal[] {
  const o = raw as { goals?: unknown; items?: unknown } | null;
  const list = Array.isArray(raw) ? raw : Array.isArray(o?.goals) ? o.goals : Array.isArray(o?.items) ? o.items : [];
  return (list as GiftGoal[]).filter((g) => g && typeof g === 'object' && typeof g.id === 'string');
}

export function goalFrom(raw: unknown): GiftGoal {
  return ((raw as { goal?: GiftGoal })?.goal ?? raw) as GiftGoal;
}

// --- pledges ----------------------------------------------------------------------------------------

/** How the couple reads a pledge's status. */
export const PLEDGE_ADMIN_LABELS: Record<PledgeStatus, string> = {
  pending: 'Waiting for you to confirm',
  received: 'Received ✓',
  rejected: 'Marked not received',
  withdrawn: 'Withdrawn by the guest',
};

export const PLEDGE_FILTER_OPTIONS: ReadonlyArray<{ value: '' | PledgeStatus; label: string }> = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Waiting for you' },
  { value: 'received', label: 'Received' },
  { value: 'rejected', label: 'Not received' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

/** The goal filter's value for pledges with no goal. */
export const GENERAL_FILTER = 'general';

export type PledgeDecision = 'received' | 'rejected' | 'pending';

/** What the couple can do with a pledge: any other of pending, received and rejected. Withdrawn is final. */
export function pledgeDecisions(status: PledgeStatus): PledgeDecision[] {
  if (status === 'withdrawn') return [];
  return (['received', 'rejected', 'pending'] as const).filter((s) => s !== status);
}

export const DECISION_LABELS: Record<PledgeDecision, string> = {
  received: 'Mark received',
  rejected: 'Mark rejected',
  pending: 'Back to pending',
};

export const CHECK_FIRST = 'Check your UPI app or bank statement before confirming.';

/** The question before a change. The reminder to check the UPI app or bank comes with every one. */
export function decisionQuestion(next: PledgeDecision, amountPaise: number, who: string): string {
  const amount = formatRupees(amountPaise);
  switch (next) {
    case 'received':
      return `Did ${amount} from ${who} reach your account? It will count towards your goal and ${who} will see “Received”.`;
    case 'rejected':
      return `Mark ${amount} from ${who} as not received? ${who} will see “Not received” and a note to check with you.`;
    case 'pending':
      return `Move ${amount} from ${who} back to waiting? It stops counting towards your goal until you confirm it again.`;
  }
}

/** "Rohan Sharma · Sharma family", then "98200 12345 · rohan@example.com". */
export function pledgeGuestLines(guest: PledgeListItem['guest']): { name: string; contact: string | null } {
  if (!guest) return { name: 'A guest who was removed', contact: null };
  const name = [guest.name, guest.household].filter((s) => s && s.trim()).join(' · ');
  const contact = [guest.phone, guest.email].filter((s) => s && s.trim()).join(' · ');
  return { name: name || 'A guest', contact: contact || null };
}

export function pledgeGoalTitle(entry: Pick<PledgeListItem, 'goal'>): string {
  return entry.goal?.title?.trim() || GENERAL_GIFT;
}

export function normalizePledgePage(raw: unknown): PledgePage {
  const o = raw as { items?: unknown; nextCursor?: unknown } | null;
  const items = Array.isArray(o?.items)
    ? (o.items as PledgeListItem[]).filter((x) => x && typeof x === 'object' && x.pledge && typeof x.pledge.id === 'string')
    : [];
  return { items, nextCursor: typeof o?.nextCursor === 'string' ? o.nextCursor : null };
}

// --- totals -----------------------------------------------------------------------------------------

export const EMPTY_SUMMARY: GiftSummary = { confirmedPaise: 0, pendingCount: 0, pendingPaise: 0, receivedCount: 0, rejectedCount: 0 };

export function normalizeGiftSummary(raw: unknown): GiftSummary | null {
  const o = (raw && typeof raw === 'object' && 'summary' in raw ? (raw as { summary: unknown }).summary : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const confirmedPaise = n(o.confirmedPaise);
  const pendingCount = n(o.pendingCount);
  const pendingPaise = n(o.pendingPaise);
  if (confirmedPaise === null || pendingCount === null || pendingPaise === null) return null;
  return { confirmedPaise, pendingCount, pendingPaise, receivedCount: n(o.receivedCount) ?? 0, rejectedCount: n(o.rejectedCount) ?? 0 };
}

/** The totals after one pledge moved from one status to another (the server does the same in one transaction). */
export function applyToSummary(summary: GiftSummary, amountPaise: number, from: PledgeStatus, to: PledgeStatus): GiftSummary {
  if (from === to) return summary;
  const s = { ...summary };
  const step = (status: PledgeStatus, sign: 1 | -1) => {
    if (status === 'pending') {
      s.pendingCount += sign;
      s.pendingPaise += sign * amountPaise;
    } else if (status === 'received') {
      s.receivedCount += sign;
      s.confirmedPaise += sign * amountPaise;
    } else if (status === 'rejected') {
      s.rejectedCount += sign;
    }
  };
  step(from, -1);
  step(to, 1);
  for (const k of Object.keys(s) as Array<keyof GiftSummary>) s[k] = Math.max(0, s[k]);
  return s;
}

/** A goal's confirmed money after one of its pledges changed status: only "received" counts. */
export function applyToGoal(goal: GiftGoal, amountPaise: number, from: PledgeStatus, to: PledgeStatus): GiftGoal {
  let confirmed = goal.confirmedPaise ?? 0;
  if (from === 'received' && to !== 'received') confirmed -= amountPaise;
  if (to === 'received' && from !== 'received') confirmed += amountPaise;
  return { ...goal, confirmedPaise: Math.max(0, confirmed) };
}

// --- errors -----------------------------------------------------------------------------------------

export type GiftsAdminAction =
  | 'upi'
  | 'qr'
  | 'toggle'
  | 'goals'
  | 'create'
  | 'update'
  | 'delete'
  | 'reorder'
  | 'pledges'
  | 'pledge'
  | 'summary';

/** A sentence for the couple from an API error on the Money gifts tab. Never shows raw server messages. */
export function giftsAdminErrorMessage(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number, action: GiftsAdminAction): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'upi_missing':
      return action === 'toggle'
        ? 'Add your UPI ID or upload your UPI QR code first, so guests know where to send money. Then turn money gifts on.'
        : 'Money gifts are on, so guests need somewhere to send money. Keep a UPI ID or a QR code, or turn money gifts off first.';
    case 'has_pledges':
      return 'Guests have recorded gifts for this goal, so it can’t be deleted: the record of who gave stays with you. Close it to stop new gifts, or hide it from guests.';
    case 'version_conflict':
      return 'Your partner (or another tab) changed this just now. We’ve loaded the latest; please check it and try again.';
    case 'limit_reached':
      return `You can have up to ${GIFT_LIMITS.goals} goals.`;
    case 'pledge_withdrawn':
    case 'pledge_not_pending':
    case 'invalid_transition':
      return 'The guest withdrew this gift record, so it can’t be changed. Reload to see the latest.';
    case 'payload_too_large':
    case 'file_too_large':
    case 'http_413':
      return 'That picture is over 2 MB even after shrinking. Please try a screenshot of just the QR code.';
    case 'unsupported_media_type':
    case 'unsupported_media':
    case 'http_415':
      return 'Please choose a PNG, JPEG or WebP picture of your QR code.';
    case 'upload_incomplete':
    case 'media_not_ready':
      return 'The picture didn’t finish uploading. Please try again.';
    case 'storage_unavailable':
    case 'storage_not_configured':
      return 'Picture uploads aren’t available right now. You can still add your UPI ID.';
    case 'not_found':
      if (action === 'pledge') return 'That gift record no longer exists. Reload to see the latest.';
      if (action === 'update' || action === 'delete' || action === 'reorder') {
        return 'That goal no longer exists. Your partner (or another tab) may have deleted it. Reload to see the latest.';
      }
      return 'We couldn’t find this celebration. It may have been deleted.';
    case 'conflict':
      return 'Something changed at the same time. Please reload and try again.';
    case 'rate_limited':
      return 'That was a lot of changes at once. Please wait a minute and try again.';
    case 'validation_failed':
      return giftsValidationMessage(error.details);
    default:
      return friendlyError(error, status);
  }
}

function giftsValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : Array.isArray(d.path) ? d.path.join('/') : '')).join(' ');
  if (/upiId/.test(paths)) return 'Please check your UPI ID. It looks like yourname@okaxis.';
  if (/payeeName/.test(paths)) return `The name on your UPI can be up to ${GIFT_LIMITS.payeeName} characters.`;
  if (/contentType/.test(paths)) return 'Please choose a PNG, JPEG or WebP picture of your QR code.';
  if (/size/.test(paths)) return 'That picture is over 2 MB. Please try a smaller one.';
  if (/targetPaise/.test(paths)) return `A target can be from ₹1 to ${formatRupees(MAX_PAISE)}.`;
  if (/imageUrl/.test(paths)) return 'The picture link must be a full address starting with https://';
  if (/progressDisplay/.test(paths)) return 'Please choose what guests see of the progress.';
  if (/description/.test(paths)) return `The description can be up to ${GIFT_LIMITS.goalDescription} characters.`;
  if (/title/.test(paths)) return `Please give the goal a name (up to ${GIFT_LIMITS.goalTitle} characters).`;
  if (/goalIds/.test(paths)) return 'The list changed while you were reordering. Reload and try again.';
  if (/status/.test(paths)) return 'That change isn’t possible. Reload to see the latest.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}
