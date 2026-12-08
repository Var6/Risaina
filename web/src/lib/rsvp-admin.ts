import { friendlyError, WAKING_UP } from './errors';
import { RSVP_LIMITS } from './rsvp';
import { coupleNames } from './share';
import type { ApiErrorBody, GiftIntent, Guest, RsvpEventStats, RsvpListItem, RsvpStatus } from './types';

/** Dashboard → RSVPs (stage 5): pure helpers for the couple's view of replies. */

/** Replies per page of the list. */
export const RSVP_PAGE_SIZE = 50;

export type StatusFilter = '' | RsvpStatus | 'none';

export const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: '', label: 'Every answer' },
  { value: 'attending', label: 'Attending' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'declined', label: 'Can’t make it' },
  { value: 'none', label: 'No reply yet' },
];

/** The slim guest record the RSVPs page keeps for names, the "no reply" list and recording answers. */
export interface DirectoryGuest {
  id: string;
  name: string;
  household: string | null;
  phone: string | null;
  partySizeMax: number;
  eventIds: string[];
  hasLink: boolean;
}

export function toDirectoryGuest(g: Guest): DirectoryGuest {
  return {
    id: g.id,
    name: g.name,
    household: g.household,
    phone: g.phone,
    partySizeMax: g.partySizeMax,
    eventIds: g.eventIds,
    hasLink: g.hasLink,
  };
}

/** Whether a guest is invited to an event ([] = every event). */
export function isInvited(guest: Pick<DirectoryGuest, 'eventIds'>, eventId: string): boolean {
  return guest.eventIds.length === 0 || guest.eventIds.includes(eventId);
}

/**
 * Guests still to reply. For one event: invited and no answer for it. For every event: no answer at all.
 * `answered` maps an event id (or '' for "any event") to the guest ids that replied.
 */
export function guestsWithoutReply(guests: DirectoryGuest[], answeredGuestIds: Set<string>, eventId: string | null): DirectoryGuest[] {
  return guests.filter((g) => (eventId ? isInvited(g, eventId) : true) && !answeredGuestIds.has(g.id));
}

/** The stats endpoint's answer as a list, whatever wrapper it comes in (a list, or {items}, {events} or {stats}). */
export function normalizeStats(raw: unknown): RsvpEventStats[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as Record<string, unknown>).items ?? (raw as Record<string, unknown>).events ?? (raw as Record<string, unknown>).stats)
      : null;
  if (!Array.isArray(list)) return [];
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && typeof (s as { eventId?: unknown }).eventId === 'string')
    .map((s) => ({
      eventId: s.eventId as string,
      invitedGuests: n(s.invitedGuests),
      invitedPeople: n(s.invitedPeople),
      responded: n(s.responded),
      attending: n(s.attending),
      attendingPeople: n(s.attendingPeople),
      declined: n(s.declined),
      maybe: n(s.maybe),
      noReply: n(s.noReply),
    }));
}

/** "Possible duplicate of Rohan Mehta" (the API's name, else ours), or of "another guest". */
export function duplicateLabel(item: Pick<RsvpListItem, 'guest'>, nameOf: (guestId: string) => string | null | undefined): string | null {
  const other = item.guest.possibleDuplicateOf;
  if (!other) return null;
  const name = item.guest.possibleDuplicateOfName ?? nameOf(other);
  return `Possible duplicate of ${name?.trim() ? name.trim() : 'another guest'}`;
}

export const VIA_LABELS: Record<string, string> = {
  personal: 'Personal link',
  public: 'Public link',
};

export function viaLabel(via: string): string {
  return VIA_LABELS[via] ?? 'Recorded';
}

/** A gentle reminder for a guest, with their (new) personal link. */
export function reminderText(input: { guestName: string; names: { a: string; b: string }; url: string; deadlineLabel?: string | null }): string {
  const name = input.guestName.trim();
  const couple = coupleNames(input.names);
  const by = input.deadlineLabel ? ` by ${input.deadlineLabel}` : '';
  return `${name ? `Dear ${name}, ` : ''}a gentle reminder from ${couple}: please let us know if you can come${by}. 💐 You can reply here: ${input.url}`;
}

// --- recording an answer ----------------------------------------------------------------------------

export interface AnswerFormValues {
  guestId: string;
  eventId: string;
  status: RsvpStatus | '';
  partySize: string;
  giftIntent: GiftIntent;
  message: string;
  dietary: string;
}

export interface AnswerBody {
  status: RsvpStatus;
  partySize: number;
  giftIntent: GiftIntent;
  message: string | null;
  dietary: string | null;
}

/** Checks the "Record an answer" form and builds the PUT body. */
export function answerBodyFrom(
  values: AnswerFormValues,
  maxPartySize: number,
): { ok: true; body: AnswerBody } | { ok: false; field: string; message: string } {
  if (!values.guestId) return { ok: false, field: 'guest', message: 'Choose a guest.' };
  if (!values.eventId) return { ok: false, field: 'event', message: 'Choose an event.' };
  if (!values.status) return { ok: false, field: 'status', message: 'Choose their answer.' };
  const max = Math.max(1, Math.min(maxPartySize, RSVP_LIMITS.partySize));
  let partySize = 0;
  if (values.status !== 'declined') {
    partySize = Number(values.partySize);
    if (!Number.isInteger(partySize) || partySize < 1 || partySize > max) {
      return { ok: false, field: 'partySize', message: `Choose from 1 to ${max}. Their invitation is for up to ${max}.` };
    }
  }
  const message = values.message.trim();
  const dietary = values.dietary.trim();
  if (message.length > RSVP_LIMITS.message) return { ok: false, field: 'message', message: `Use up to ${RSVP_LIMITS.message} characters.` };
  if (dietary.length > RSVP_LIMITS.dietary) return { ok: false, field: 'dietary', message: `Use up to ${RSVP_LIMITS.dietary} characters.` };
  return {
    ok: true,
    body: { status: values.status, partySize, giftIntent: values.giftIntent, message: message || null, dietary: dietary || null },
  };
}

// --- errors -----------------------------------------------------------------------------------------

export type RsvpAdminAction = 'list' | 'record' | 'delete' | 'link';

export function rsvpAdminErrorMessage(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number, action: RsvpAdminAction): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'not_found':
      if (action === 'delete') return 'That reply was already removed. Reload to see the latest list.';
      if (action === 'record') return 'That guest or event no longer exists. Reload the page and try again.';
      return 'We couldn’t find this celebration. It may have been deleted.';
    case 'version_conflict':
    case 'conflict':
      return 'Your partner (or another tab) changed this reply at the same moment. Reload to see the latest, then try again.';
    case 'rate_limited':
      return 'That was a lot of changes at once. Please wait a minute and try again.';
    case 'validation_failed': {
      const items = Array.isArray(error.details) ? (error.details as Array<{ path?: unknown }>) : [];
      const paths = items.map((d) => (typeof d.path === 'string' ? d.path : '')).join(' ');
      if (/partySize/.test(paths)) return 'That’s more people than their invitation is for. Change their party size in Guests first.';
      if (/message/.test(paths)) return `The message can be up to ${RSVP_LIMITS.message} characters.`;
      if (/dietary/.test(paths)) return `Dietary needs can be up to ${RSVP_LIMITS.dietary} characters.`;
      return 'Some details aren’t quite right. Please check the form and try again.';
    }
    default:
      return friendlyError(error, status);
  }
}
