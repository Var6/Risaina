import { groupIndian, formatRupees } from './money';
import type { ApiResult, Celebration, CelebrationStatus } from './types';

/**
 * Dashboard → Overview (stage 9): the couple's home for their site. Pure helpers, so the checklist, the totals
 * and the activity labels are tested without rendering. Contract: docs/specs/2026-12-09-stage9-contract.md,
 * `GET /celebrations/:id/overview` (owner or partner).
 *
 * Copy here never says Risaina receives, holds or sends money: guests pay the couple's own UPI, and only the
 * couple can say a gift arrived.
 */

// --- the API's answer ---------------------------------------------------------------------------------

export interface OverviewSite {
  status: CelebrationStatus;
  publishedAt: string | null;
  slug: string;
  eventsCount: number;
  nextEvent: { title: string; startsAt: string } | null;
}

export interface OverviewGuests {
  total: number;
  /** The sum of every guest's party size. */
  people: number;
  withLink: number;
  opened: number;
}

export interface OverviewRsvp {
  responded: number;
  /** Across events, people counted once per event. */
  attendingPeople: number;
  declined: number;
  maybe: number;
  noReply: number;
}

export interface OverviewRegistry {
  enabled: boolean;
  items: number;
  totalRequired: number;
  totalReserved: number;
  totalDelivered: number;
}

export interface OverviewMoney {
  enabled: boolean;
  upiReady: boolean;
  confirmedPaise: number;
  pendingCount: number;
  pendingPaise: number;
}

export type RecentType = 'rsvp' | 'reservation' | 'pledge';

export interface RecentItem {
  type: RecentType;
  at: string;
  guestName: string | null;
  summary: string;
}

export interface Overview {
  site: OverviewSite;
  guests: OverviewGuests;
  rsvp: OverviewRsvp;
  /** null when the registry is off and has no gifts. */
  registry: OverviewRegistry | null;
  /** null when money gifts are off and no guest ever recorded one. */
  money: OverviewMoney | null;
  recent: RecentItem[];
}

/** The newest items the Overview shows. */
export const RECENT_LIMIT = 10;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A count the API sent: a whole number, never below 0. Anything else is "missing". */
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const text = (v: unknown, max = 300): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const isoOrNull = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

function normalizeSite(raw: unknown): OverviewSite | null {
  if (!isObj(raw)) return null;
  if (typeof raw.status !== 'string') return null;
  // A status a newer server adds is read as "not published", so nothing claims the site is live.
  const status: CelebrationStatus = raw.status === 'published' || raw.status === 'archived' ? raw.status : 'draft';
  const eventsCount = count(raw.eventsCount);
  if (eventsCount === null) return null;
  const next = isObj(raw.nextEvent) ? raw.nextEvent : null;
  const nextTitle = next ? text(next.title, 120) : null;
  const nextAt = next ? isoOrNull(next.startsAt) : null;
  return {
    status,
    publishedAt: isoOrNull(raw.publishedAt),
    slug: typeof raw.slug === 'string' ? raw.slug : '',
    eventsCount,
    nextEvent: nextTitle && nextAt ? { title: nextTitle, startsAt: nextAt } : null,
  };
}

function normalizeGuests(raw: unknown): OverviewGuests | null {
  if (!isObj(raw)) return null;
  const total = count(raw.total);
  if (total === null) return null;
  return { total, people: count(raw.people) ?? total, withLink: count(raw.withLink) ?? 0, opened: count(raw.opened) ?? 0 };
}

function normalizeRsvp(raw: unknown): OverviewRsvp | null {
  if (!isObj(raw)) return null;
  const responded = count(raw.responded);
  if (responded === null) return null;
  return {
    responded,
    attendingPeople: count(raw.attendingPeople) ?? 0,
    declined: count(raw.declined) ?? 0,
    maybe: count(raw.maybe) ?? 0,
    noReply: count(raw.noReply) ?? 0,
  };
}

function normalizeRegistry(raw: unknown): OverviewRegistry | null {
  if (!isObj(raw)) return null;
  return {
    enabled: raw.enabled === true,
    items: count(raw.items) ?? 0,
    totalRequired: count(raw.totalRequired) ?? 0,
    totalReserved: count(raw.totalReserved) ?? 0,
    totalDelivered: count(raw.totalDelivered) ?? 0,
  };
}

function normalizeMoney(raw: unknown): OverviewMoney | null {
  if (!isObj(raw)) return null;
  return {
    enabled: raw.enabled === true,
    upiReady: raw.upiReady === true,
    confirmedPaise: count(raw.confirmedPaise) ?? 0,
    pendingCount: count(raw.pendingCount) ?? 0,
    pendingPaise: count(raw.pendingPaise) ?? 0,
  };
}

function normalizeRecent(raw: unknown): RecentItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentItem[] = [];
  for (const entry of raw) {
    if (!isObj(entry)) continue;
    const type = entry.type === 'rsvp' || entry.type === 'reservation' || entry.type === 'pledge' ? entry.type : null;
    const at = isoOrNull(entry.at);
    if (!type || !at) continue;
    out.push({ type, at, guestName: text(entry.guestName, 120), summary: text(entry.summary) ?? '' });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, RECENT_LIMIT);
}

/**
 * The overview from the API's answer (`{site, guests, …}` or the same under `overview`), or null when it isn't
 * one we can read: then the page shows the Overview without the new sections, as it does for an older server.
 */
export function normalizeOverview(raw: unknown): Overview | null {
  const o = isObj(raw) && isObj(raw.overview) ? raw.overview : raw;
  if (!isObj(o)) return null;
  const site = normalizeSite(o.site);
  const guests = normalizeGuests(o.guests);
  const rsvp = normalizeRsvp(o.rsvp);
  if (!site || !guests || !rsvp) return null;
  return {
    site,
    guests,
    rsvp,
    registry: normalizeRegistry(o.registry),
    money: normalizeMoney(o.money),
    recent: normalizeRecent(o.recent),
  };
}

/**
 * What the Overview can show from the API call: the overview, or nothing new. Any failure counts the same (an
 * older server without the route answers 404, a sleeping one a network error): the old Overview still works.
 */
export function overviewFrom(res: ApiResult<unknown> | null | undefined): Overview | null {
  if (!res || !res.ok) return null;
  return normalizeOverview(res.data);
}

// --- numbers ----------------------------------------------------------------------------------------

/** 1234567 → "12,34,567" (Indian grouping). */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const whole = Math.max(0, Math.floor(n));
  return groupIndian(String(whole));
}

/** "1 guest", "1,200 guests". */
export function countLabel(n: number, singular: string, plural = `${singular}s`): string {
  return `${formatCount(n)} ${n === 1 ? singular : plural}`;
}

/** "1 person", "64 people". */
export function peopleLabel(n: number): string {
  return countLabel(n, 'person', 'people');
}

// --- totals cards -----------------------------------------------------------------------------------

export type TotalKey = 'guests' | 'rsvp' | 'registry' | 'money';

export interface TotalCard {
  key: TotalKey;
  title: string;
  /** The big number, already formatted. */
  value: string;
  /** What the big number counts ("guests", "confirmed by you"). */
  unit: string;
  /** Short lines under it. */
  details: string[];
  href: string;
  /** The link's words for screen readers ("See your guests"). */
  linkLabel: string;
}

/**
 * The totals cards: guests and opened links, replies and attending people, and (only when they're on) the
 * registry's reserved and still needed, and money gifts confirmed and waiting.
 */
export function totalsCards(overview: Overview, id: string): TotalCard[] {
  const { guests, rsvp, registry, money } = overview;
  const cards: TotalCard[] = [];

  const guestDetails: string[] = [];
  if (guests.total > 0 && guests.people !== guests.total) guestDetails.push(`${peopleLabel(guests.people)} in all`);
  if (guests.withLink > 0) {
    guestDetails.push(`${formatCount(guests.opened)} of ${formatCount(guests.withLink)} personal ${guests.withLink === 1 ? 'link' : 'links'} opened`);
  } else if (guests.total > 0) {
    guestDetails.push('No personal links made yet');
  }
  if (guests.total === 0) guestDetails.push('Add the people you’re inviting');
  cards.push({
    key: 'guests',
    title: 'Guests',
    value: formatCount(guests.total),
    unit: guests.total === 1 ? 'guest' : 'guests',
    details: guestDetails,
    href: `/dashboard/${id}/guests`,
    linkLabel: 'See your guests',
  });

  const rsvpDetails: string[] = [];
  if (rsvp.responded === 0) {
    rsvpDetails.push('No replies yet');
  } else {
    rsvpDetails.push(`${peopleLabel(rsvp.attendingPeople)} attending`);
    const others: string[] = [];
    if (rsvp.declined > 0) others.push(`${formatCount(rsvp.declined)} can’t come`);
    if (rsvp.maybe > 0) others.push(`${formatCount(rsvp.maybe)} maybe`);
    if (others.length) rsvpDetails.push(others.join(' · '));
  }
  if (rsvp.noReply > 0) rsvpDetails.push(`${formatCount(rsvp.noReply)} still to reply`);
  cards.push({
    key: 'rsvp',
    title: 'Replies',
    value: formatCount(rsvp.responded),
    unit: rsvp.responded === 1 ? 'reply' : 'replies',
    details: rsvpDetails,
    href: `/dashboard/${id}/rsvps`,
    linkLabel: 'See every reply',
  });

  if (registry?.enabled) {
    const needed = Math.max(0, registry.totalRequired - registry.totalReserved);
    const details: string[] = [];
    if (registry.items === 0) details.push('Add the gifts you’d love');
    else {
      details.push(needed === 0 ? 'Everything is reserved' : `${formatCount(needed)} still needed`);
      if (registry.totalDelivered > 0) details.push(`${formatCount(registry.totalDelivered)} delivered`);
    }
    cards.push({
      key: 'registry',
      title: 'Gift registry',
      value: `${formatCount(registry.totalReserved)} of ${formatCount(registry.totalRequired)}`,
      unit: 'reserved',
      details,
      href: `/dashboard/${id}/registry`,
      linkLabel: 'Open your registry',
    });
  }

  if (money?.enabled) {
    const details: string[] =
      money.pendingCount > 0
        ? [`${countLabel(money.pendingCount, 'gift')} waiting for you to check (${formatRupees(money.pendingPaise)})`]
        : ['Nothing waiting for you to check'];
    cards.push({
      key: 'money',
      title: 'Money gifts',
      value: formatRupees(money.confirmedPaise),
      unit: 'confirmed by you',
      details,
      href: `/dashboard/${id}/gifts`,
      linkLabel: 'Open money gifts',
    });
  }

  return cards;
}

// --- "Waiting for you" -------------------------------------------------------------------------------

/** "3 gifts waiting for you to confirm", or null when there are none (or money gifts aren't in the answer). */
export function waitingLine(money: OverviewMoney | null): string | null {
  if (!money || money.pendingCount <= 0) return null;
  return `${countLabel(money.pendingCount, 'gift')} waiting for you to confirm`;
}

/** The reminder that goes with it: the money is in the couple's own UPI, so they look there first. */
export const WAITING_REMINDER =
  'Guests recorded these themselves. Check your UPI app or bank statement first, then mark each one received or not received.';

// --- "Next steps" ------------------------------------------------------------------------------------

export type StepKey = 'events' | 'design' | 'publish' | 'share' | 'guests' | 'gifts' | 'upi';

export interface Step {
  key: StepKey;
  label: string;
  /** One short line: what to do, or what's done. */
  hint: string;
  href: string;
  done: boolean;
  /** Not needed for everyone (UPI when the couple chose only the registry); never counted against them. */
  optional: boolean;
}

export type StepCelebration = Pick<Celebration, 'id' | 'templateSettings' | 'gifts' | 'upi'>;

/** The anchor of the "Your site" card (share link and Publish) on the Overview. */
export const SITE_CARD_ANCHOR = '#status-title';
/** The anchor of the events list on the Overview. */
export const EVENTS_ANCHOR = '#events';

/**
 * The checklist, in order: add your events, choose a design, publish, share your link, add guests, turn on
 * gifts, set up UPI. Each step ticks itself from real data:
 * - events: at least one event;
 * - design: the couple saved any design choice (colours, fonts…) on the Design tab;
 * - publish: the site is published;
 * - share: published and guests are visiting: a personal link was opened, or someone replied, reserved a gift or
 *   recorded a money gift (Risaina can't see a WhatsApp message, so it ticks when guests arrive);
 * - guests: at least one guest;
 * - gifts: the registry or money gifts are on;
 * - upi: a UPI ID or QR code is saved. Optional when only the registry is on.
 */
export function nextSteps(overview: Overview, celebration: StepCelebration): Step[] {
  const id = celebration.id;
  const { site, guests, rsvp, registry, money, recent } = overview;
  const published = site.status === 'published';
  const hasEvents = site.eventsCount > 0;
  const designed = isObj(celebration.templateSettings) && Object.keys(celebration.templateSettings).length > 0;
  const guestsArrived = guests.opened > 0 || rsvp.responded > 0 || recent.length > 0;
  const registryOn = registry ? registry.enabled : celebration.gifts.physical;
  const moneyOn = money ? money.enabled : celebration.gifts.money;
  const upiReady = money ? money.upiReady : !!(celebration.upi && (celebration.upi.upiId || celebration.upi.qrMediaId));

  return [
    {
      key: 'events',
      label: 'Add your events',
      hint: hasEvents
        ? `${countLabel(site.eventsCount, 'event')} added`
        : 'The haldi, the wedding, the reception: each gets its own page.',
      href: hasEvents ? EVENTS_ANCHOR : `/dashboard/${id}/events/new`,
      done: hasEvents,
      optional: false,
    },
    {
      key: 'design',
      label: 'Choose a design',
      hint: designed ? 'Your colours and fonts are saved.' : 'Pick colours and fonts that feel like you.',
      href: `/dashboard/${id}/design`,
      done: designed,
      optional: false,
    },
    {
      key: 'publish',
      label: 'Publish your site',
      hint: published
        ? 'Your site is live for guests.'
        : hasEvents
          ? 'Your link starts working for guests when you publish.'
          : 'Add an event first, then publish.',
      href: SITE_CARD_ANCHOR,
      done: published,
      optional: false,
    },
    {
      key: 'share',
      label: 'Share your link',
      hint: !published
        ? 'Once you publish, send your link on WhatsApp or anywhere.'
        : guestsArrived
          ? 'Guests are visiting.'
          : 'Send your link on WhatsApp or anywhere. This ticks itself when guests start visiting.',
      href: SITE_CARD_ANCHOR,
      done: published && guestsArrived,
      optional: false,
    },
    {
      key: 'guests',
      label: 'Add your guests',
      hint: guests.total > 0 ? `${countLabel(guests.total, 'guest')} on your list` : 'Type them in or import a spreadsheet, then make personal links.',
      href: `/dashboard/${id}/guests`,
      done: guests.total > 0,
      optional: false,
    },
    {
      key: 'gifts',
      label: 'Turn on gifts',
      hint:
        registryOn && moneyOn
          ? 'Your gift registry and money gifts are on.'
          : registryOn
            ? 'Your gift registry is on.'
            : moneyOn
              ? 'Money gifts are on.'
              : 'A gift registry, money gifts by UPI, or both. Only if you’d like them.',
      href: !registryOn && upiReady ? `/dashboard/${id}/gifts` : `/dashboard/${id}/registry`,
      done: registryOn || moneyOn,
      optional: false,
    },
    {
      key: 'upi',
      label: 'Set up UPI',
      hint: upiReady
        ? 'Guests can pay you straight from their UPI app.'
        : registryOn && !moneyOn
          ? 'Only for money gifts: add your UPI ID or QR code.'
          : 'Add your UPI ID or QR code. Guests pay you straight from their UPI app.',
      href: `/dashboard/${id}/gifts`,
      done: upiReady,
      optional: !upiReady && registryOn && !moneyOn,
    },
  ];
}

/** "3 of 7 done": optional steps that aren't done don't count. */
export function stepsProgress(steps: Step[]): { done: number; total: number; allDone: boolean } {
  const counted = steps.filter((s) => s.done || !s.optional);
  const done = counted.filter((s) => s.done).length;
  return { done, total: counted.length, allDone: done === counted.length };
}

// --- recent activity -----------------------------------------------------------------------------------

export const RECENT_ICONS: Record<RecentType, string> = {
  rsvp: '💌',
  reservation: '🎁',
  pledge: '💝',
};

/** What the icon means, for screen readers. */
export const RECENT_KINDS: Record<RecentType, string> = {
  rsvp: 'Reply',
  reservation: 'Registry',
  pledge: 'Money gift',
};

const FALLBACK_SUMMARY: Record<RecentType, string> = {
  rsvp: 'Replied',
  reservation: 'Reserved a gift',
  pledge: 'Recorded a money gift',
};

/**
 * One item of recent activity: who, and what from the API's own one-line summary ("The wedding: attending
 * (2 people)", "Reserved 2 × Toaster", "₹1,100 to Honeymoon (waiting for you to confirm)"). A guest without a
 * name (deleted since) reads "A guest".
 */
export function recentLabel(item: Pick<RecentItem, 'type' | 'guestName' | 'summary'>): {
  icon: string;
  kind: string;
  who: string;
  text: string;
} {
  return {
    icon: RECENT_ICONS[item.type],
    kind: RECENT_KINDS[item.type],
    who: item.guestName?.trim() || 'A guest',
    text: item.summary.trim() || FALLBACK_SUMMARY[item.type],
  };
}
