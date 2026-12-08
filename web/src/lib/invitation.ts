import { resolveSettings } from '@/templates/registry';
import { buildIcs, type CalendarEvent, googleCalendarUrl } from './calendar';
import { kindEmoji } from './events';
import { coupleNames, invitationShareText } from './share';
import { formatHHmm, formatLongDate, formatTimeRange, timeZoneLabel } from './time';
import type { PersonalInvitation, PublicCelebration, PublicEvent } from './types';

/**
 * Everything an invitation template needs, already formatted. Templates are pure rendering components that
 * take one InvitationView (decision D3), so a new template (stage 4) changes no data or logic.
 */

export type InvitationMode = 'site' | 'event' | 'personal';

export interface InvitationScheduleRow {
  /** 'HH:mm' as typed by the couple. */
  time: string;
  /** "7:30 pm" */
  timeLabel: string;
  title: string;
  note: string | null;
}

export interface InvitationEventView {
  slug: string;
  kind: string;
  emoji: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string | null;
  /** "Saturday, 13 February 2027" in the celebration's zone. */
  dateLabel: string;
  /** "7:30 pm – 11:00 pm" in the celebration's zone. */
  timeLabel: string;
  venueName: string | null;
  venueAddress: string | null;
  /** The couple's map link, or a map search for the venue when they gave an address but no link. */
  mapUrl: string | null;
  schedule: InvitationScheduleRow[];
  dressCode: string | null;
  /** The event's public page, or null where the template shouldn't link to it (the personal page, a preview). */
  path: string | null;
  /** `icsPath` is the .ics route, or in a preview a `data:` URL (the route serves published sites only). */
  calendar: { icsPath: string; googleUrl: string };
}

export interface InvitationShare {
  url: string;
  title: string;
  text: string;
}

export interface InvitationGuestView {
  /** "Dear Rohan" or "Dear The Sharma family" */
  greeting: string;
  /** "This invitation is for up to 4 guests." when more than one. */
  partyNote: string | null;
  /** RSVP is stage 5: a clear note that it is coming. */
  rsvpNote: string;
}

export interface InvitationView {
  mode: InvitationMode;
  templateId: string;
  /** As stored. Templates read `settings` instead. */
  templateSettings: Record<string, unknown>;
  /** The template's settings resolved over its defaults (templates/registry.ts resolveSettings). */
  settings: Record<string, unknown>;
  /** The owner's preview of the site (dashboard), not a guest's page. */
  preview: boolean;
  slug: string;
  names: { a: string; b: string };
  /** "Aanya & Kabir" */
  coupleLine: string;
  /** The site title, only when it says more than the names. */
  title: string | null;
  story: string | null;
  timeZone: string;
  /** "India time (GMT+5:30)" */
  timeZoneLabel: string;
  events: InvitationEventView[];
  /** The "with you in spirit" note, or null when the couple turned it off. */
  presenceMessage: string | null;
  /** The moment to count down to, with what it is. */
  countdown: { target: string; label: string } | null;
  /** Null on the personal page: a personal link is not for passing on. */
  share: InvitationShare | null;
  guest: InvitationGuestView | null;
  homePath: string;
}

const DEFAULT_PRESENCE = 'Can’t be there in person? Your love and blessings mean the world to us.';

export function mapLinkFor(venue: PublicEvent['venue']): string | null {
  if (venue.mapUrl) return venue.mapUrl;
  const query = [venue.name, venue.address].filter((s) => s && s.trim()).join(', ');
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** The event guests most want to count down to: the wedding if there is one, else the earliest. */
export function mainEvent<T extends Pick<PublicEvent, 'kind' | 'startsAt'>>(events: T[]): T | null {
  if (events.length === 0) return null;
  const wedding = events.find((e) => e.kind === 'wedding');
  if (wedding) return wedding;
  return [...events].sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt))[0];
}

export function eventPath(slug: string, eventSlug: string): string {
  return `/${slug}/${eventSlug}`;
}

export function icsPath(slug: string, eventSlug: string): string {
  return `/${slug}/${eventSlug}/calendar.ics`;
}

/** The calendar entry for one event, shared by the .ics route and the Google link. */
export function calendarEventFor(celebration: PublicCelebration, event: PublicEvent, site: string): CalendarEvent {
  const couple = coupleNames(celebration.partnerNames);
  const url = `${site}${eventPath(celebration.slug, event.slug)}`;
  const location = [event.venue.name, event.venue.address].filter((s) => s && s.trim()).join(', ');
  const description = [
    event.description?.trim(),
    event.dressCode ? `Dress code: ${event.dressCode}` : null,
    `Invitation: ${url}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    uid: `${celebration.slug}.${event.slug}@risaina.app`,
    title: `${event.title} · ${couple}`,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    description,
    location: location || null,
    url,
  };
}

/**
 * "Dear Rohan", or "Dear The Sharma family" when the invitation is for a household of more than one.
 * RSVP itself arrives in stage 5; until then the page says so plainly.
 */
export function guestView(guest: PersonalInvitation['guest'], couple: string): InvitationGuestView {
  const household = guest.household?.trim();
  const addressee = household && guest.partySizeMax > 1 ? household : guest.name.trim() || household || '';
  return {
    greeting: addressee ? `Dear ${addressee}` : 'Dear guest',
    partyNote: guest.partySizeMax > 1 ? `This invitation is for up to ${guest.partySizeMax} guests.` : null,
    rsvpNote: `Replying online (RSVP) is coming soon. Until then, please let ${couple || 'the couple'} know if you can make it.`,
  };
}

export interface BuildInput {
  celebration: PublicCelebration;
  events: PublicEvent[];
  /** The public origin, e.g. https://risaina.app */
  siteUrl: string;
  mode: InvitationMode;
  guest?: PersonalInvitation['guest'];
  /**
   * The owner's preview (works for drafts): no links to the public event pages, and "Add to calendar" is a
   * file made right here instead of the public .ics route.
   */
  preview?: boolean;
}

export function buildInvitationView({ celebration, events, siteUrl, mode, guest, preview = false }: BuildInput): InvitationView {
  const site = siteUrl.replace(/\/+$/, '');
  const tz = celebration.timeZone;
  const couple = coupleNames(celebration.partnerNames);
  const title = celebration.title.trim();

  const views: InvitationEventView[] = events.map((event) => ({
    slug: event.slug,
    kind: event.kind,
    emoji: kindEmoji(event.kind),
    title: event.title,
    description: event.description,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    dateLabel: formatLongDate(event.startsAt, tz),
    timeLabel: formatTimeRange(event.startsAt, event.endsAt, tz),
    venueName: event.venue.name,
    venueAddress: event.venue.address,
    mapUrl: mapLinkFor(event.venue),
    schedule: event.schedule.map((row) => ({
      time: row.time,
      timeLabel: formatHHmm(row.time),
      title: row.title,
      note: row.note,
    })),
    dressCode: event.dressCode,
    path: mode === 'personal' || preview ? null : eventPath(celebration.slug, event.slug),
    calendar: {
      icsPath: preview
        ? `data:text/calendar;charset=utf-8,${encodeURIComponent(buildIcs(calendarEventFor(celebration, event, site)))}`
        : icsPath(celebration.slug, event.slug),
      googleUrl: googleCalendarUrl(calendarEventFor(celebration, event, site), tz),
    },
  }));

  const main = mode === 'event' ? (events[0] ?? null) : mainEvent(events);
  const countdown = main
    ? { target: main.startsAt, label: mode === 'event' || events.length === 1 ? main.title : `${main.title} · ${formatLongDate(main.startsAt, tz)}` }
    : null;

  let share: InvitationShare | null = null;
  if (mode === 'site') {
    const url = `${site}/${celebration.slug}`;
    share = {
      url,
      title: title || couple,
      text: invitationShareText({ names: celebration.partnerNames, url, dateLabel: main ? formatLongDate(main.startsAt, tz) : null }),
    };
  } else if (mode === 'event' && events[0]) {
    const event = events[0];
    const url = `${site}${eventPath(celebration.slug, event.slug)}`;
    share = {
      url,
      title: `${event.title} · ${couple}`,
      text: invitationShareText({
        names: celebration.partnerNames,
        url,
        eventTitle: event.title,
        dateLabel: formatLongDate(event.startsAt, tz),
      }),
    };
  }

  return {
    mode,
    templateId: celebration.templateId,
    templateSettings: celebration.templateSettings ?? {},
    settings: resolveSettings(celebration.templateId, celebration.templateSettings),
    preview,
    slug: celebration.slug,
    names: celebration.partnerNames,
    coupleLine: couple,
    title: title && title !== couple ? title : null,
    story: celebration.story?.trim() ? celebration.story : null,
    timeZone: tz,
    timeZoneLabel: timeZoneLabel(tz),
    events: views,
    presenceMessage: celebration.presence.enabled ? celebration.presence.message?.trim() || DEFAULT_PRESENCE : null,
    countdown,
    share,
    guest: mode === 'personal' && guest ? guestView(guest, couple) : null,
    homePath: `/${celebration.slug}`,
  };
}
