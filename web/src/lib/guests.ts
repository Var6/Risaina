import { friendlyError, WAKING_UP } from './errors';
import type { ApiErrorBody, Guest } from './types';

/** Guests and personal links (stage 3 contract). Pure helpers shared by the Guests page and its actions. */

export const GUEST_LIMITS = {
  name: 120,
  phone: 30,
  email: 254,
  household: 120,
  notes: 1000,
  partySizeMax: 20,
  perCelebration: 2000,
} as const;

/** How many guests one page of the list loads. */
export const GUEST_PAGE_SIZE = 100;

export type GuestAction = 'list' | 'create' | 'update' | 'delete' | 'link' | 'unlink';

/** A sentence for people from an API error on the Guests page. Never shows raw server messages. */
export function guestErrorMessage(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number, action: GuestAction): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'not_found':
      return action === 'list' || action === 'create'
        ? 'We couldn’t find this celebration. It may have been deleted.'
        : 'That guest no longer exists. Your partner (or another tab) may have deleted them. Reload to see the latest list.';
    case 'version_conflict':
      return 'Your partner (or another tab) changed this guest while you were editing. We’ve loaded their latest details; check them and save again.';
    case 'limit_reached':
      return `A guest list can have up to ${GUEST_LIMITS.perCelebration.toLocaleString('en-IN')} guests.`;
    case 'rate_limited':
      return 'That was a lot of changes at once. Please wait a minute and try again.';
    case 'conflict':
      return 'Something changed at the same time. Please try again.';
    case 'validation_failed':
      return guestValidationMessage(error.details);
    default:
      return friendlyError(error, status);
  }
}

function guestValidationMessage(details: unknown): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : '')).join(' ');
  if (/email/.test(paths)) return 'Please check the email address.';
  if (/phone/.test(paths)) return `A phone number can be up to ${GUEST_LIMITS.phone} characters.`;
  if (/household/.test(paths)) return `The household name can be up to ${GUEST_LIMITS.household} characters.`;
  if (/partySizeMax/.test(paths)) return `The number of guests can be from 1 to ${GUEST_LIMITS.partySizeMax}.`;
  if (/eventIds/.test(paths)) return 'One of the chosen events no longer exists. Reload the page and choose again.';
  if (/notes/.test(paths)) return `Notes can be up to ${GUEST_LIMITS.notes} characters.`;
  if (/name/.test(paths)) return `Please enter a name (up to ${GUEST_LIMITS.name} characters).`;
  return 'Some details aren’t quite right. Please check the form and try again.';
}

/** The guest form's values, as typed. */
export interface GuestFormValues {
  name: string;
  phone: string;
  email: string;
  household: string;
  partySizeMax: string;
  /** Empty = all events. */
  eventIds: string[];
  notes: string;
}

export interface GuestBody {
  name: string;
  phone: string | null;
  email: string | null;
  household: string | null;
  partySizeMax: number;
  eventIds: string[];
  notes: string | null;
}

export function emptyGuestValues(): GuestFormValues {
  return { name: '', phone: '', email: '', household: '', partySizeMax: '1', eventIds: [], notes: '' };
}

export function guestValues(guest: Guest): GuestFormValues {
  return {
    name: guest.name,
    phone: guest.phone ?? '',
    email: guest.email ?? '',
    household: guest.household ?? '',
    partySizeMax: String(guest.partySizeMax),
    eventIds: [...guest.eventIds],
    notes: guest.notes ?? '',
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blank = (s: string) => (s.trim() ? s.trim() : null);

export type GuestFieldErrors = Partial<Record<keyof GuestFormValues, string>>;

/** Checks the form like the API does, and shapes the body. */
export function guestBodyFrom(
  values: GuestFormValues,
): { ok: true; body: GuestBody } | { ok: false; errors: GuestFieldErrors } {
  const errors: GuestFieldErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Please enter a name.';
  else if (name.length > GUEST_LIMITS.name) errors.name = `Use up to ${GUEST_LIMITS.name} characters.`;
  if (values.phone.trim().length > GUEST_LIMITS.phone) errors.phone = `Use up to ${GUEST_LIMITS.phone} characters.`;
  const email = values.email.trim();
  if (email && (email.length > GUEST_LIMITS.email || !EMAIL_RE.test(email))) errors.email = 'Please enter a valid email address, or leave it empty.';
  if (values.household.trim().length > GUEST_LIMITS.household) errors.household = `Use up to ${GUEST_LIMITS.household} characters.`;
  const party = Number(values.partySizeMax);
  if (!Number.isInteger(party) || party < 1 || party > GUEST_LIMITS.partySizeMax) {
    errors.partySizeMax = `Choose a number from 1 to ${GUEST_LIMITS.partySizeMax}.`;
  }
  if (values.notes.trim().length > GUEST_LIMITS.notes) errors.notes = `Use up to ${GUEST_LIMITS.notes} characters.`;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      phone: blank(values.phone),
      email: email ? email.toLowerCase() : null,
      household: blank(values.household),
      partySizeMax: party,
      eventIds: [...new Set(values.eventIds)],
      notes: blank(values.notes),
    },
  };
}

/** Only what changed, for PATCH. */
export function guestPatchFrom(body: GuestBody, guest: Guest): Partial<GuestBody> {
  const patch: Partial<GuestBody> = {};
  if (body.name !== guest.name) patch.name = body.name;
  if (body.phone !== guest.phone) patch.phone = body.phone;
  if (body.email !== guest.email) patch.email = body.email;
  if (body.household !== guest.household) patch.household = body.household;
  if (body.partySizeMax !== guest.partySizeMax) patch.partySizeMax = body.partySizeMax;
  const sameEvents = body.eventIds.length === guest.eventIds.length && body.eventIds.every((id) => guest.eventIds.includes(id));
  if (!sameEvents) patch.eventIds = body.eventIds;
  if (body.notes !== guest.notes) patch.notes = body.notes;
  return patch;
}

/** "All events", or the titles of the chosen ones (events deleted since are skipped). */
export function guestEventsLabel(eventIds: string[], events: Array<{ id: string; title: string }>): string {
  if (eventIds.length === 0) return 'All events';
  const titles = events.filter((e) => eventIds.includes(e.id)).map((e) => e.title);
  return titles.length > 0 ? titles.join(', ') : 'All events';
}

/** The status line for a guest's personal link. `now` is null before hydration. */
export function linkStatus(
  guest: Pick<Guest, 'hasLink' | 'openedAt' | 'lastOpenedAt' | 'openCount'>,
  options: { freshUrl: boolean; personalLinks: boolean },
  timeAgo: (iso: string) => string | null,
): string {
  if (!guest.hasLink) return 'No personal link yet';
  const opened = guest.lastOpenedAt ?? guest.openedAt;
  const openedText = opened ? `Opened ${timeAgo(opened) ?? ''}`.trim() : 'Not opened yet';
  if (!options.personalLinks) return `Link paused while personal links are off · ${openedText}`;
  if (options.freshUrl) return `New link ready to send · ${openedText}`;
  return `Link created · ${openedText}`;
}

/** Keeps a list sorted like the API (by name, ignoring case), for guests added or renamed in place. */
export function sortGuests(guests: Guest[]): Guest[] {
  return [...guests].sort((x, y) => x.name.localeCompare(y.name, 'en', { sensitivity: 'base' }) || x.id.localeCompare(y.id));
}
