import { resolveSettings } from '@/templates/registry';
import { buildIcs, type CalendarEvent, googleCalendarUrl } from './calendar';
import { kindEmoji } from './events';
import { coupleNames, invitationShareText } from './share';
import { giftsPath } from './gifts';
import { registryPath } from './registry';
import { RSVP_LIMITS, type RsvpEventInfo } from './rsvp';
import { formatHHmm, formatLongDate, formatTime, formatTimeRange, timeZoneLabel } from './time';
import {
  normalizeEventInvitation,
  photosPath,
  type PublicAlbumLink,
  type PublicCover,
  type PublicEventInvitation,
  type PublicMedia,
  publicMediaFrom,
  type PublicPhoto,
} from './media';
import type { PersonalInvitation, PublicCelebration, PublicEvent, PublicMediaFields, PublicRsvpResponse } from './types';

/**
 * Everything an invitation template needs, already formatted. Templates are pure rendering components that
 * take one InvitationView (decision D3), so a new template (stage 4) changes no data or logic.
 */

/** 'registry' is the public gift registry page (/{slug}/registry, stage 6); 'gifts' the money gifts page (stages 7–8). */
/** 'photos' is every photo of the gallery (/{slug}/photos, stage 10). */
export type InvitationMode = 'site' | 'event' | 'personal' | 'registry' | 'gifts' | 'photos';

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
  /**
   * Stage 10: the design's own look ('template', no items) or the couple's pictures, PDF or link ('media'). External
   * pictures whose link broke are already left out by the server.
   */
  invitation: PublicEventInvitation;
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
  /** When no event takes replies online: a plain note to tell the couple directly. Null when the form is there. */
  rsvpNote: string | null;
}

/**
 * The RSVP form's data (stage 5). Templates place it (templates/<id>/ renders `<RsvpSection rsvp={view.rsvp} />`
 * where it fits the design); the form follows the template's colours through CSS variables.
 */
export interface InvitationRsvpView {
  /** 'public': anyone with the site or event link. 'personal': a guest's own link, prefilled. */
  kind: 'public' | 'personal';
  slug: string;
  coupleLine: string;
  /** Events in this view that take replies (rsvpOpen), in page order. Deadlines are checked in the browser. */
  events: RsvpEventInfo[];
  /** Which gift answers to offer. */
  gifts: { physical: boolean; money: boolean };
  /** Most people one answer can count: 10 on public links, the guest's partySizeMax on a personal one. */
  maxPartySize: number;
  /** Personal: who the link is for. */
  guestName: string | null;
  /** Personal: the answers they gave before. */
  existing: PublicRsvpResponse[];
  /**
   * Personal: the link's token, which the form sends with the reply. Only on the never-cached personal page; the
   * form never stores or logs it.
   */
  token: string | null;
  /** The owner's preview: the form shows but can't send. */
  preview: boolean;
}

/**
 * The gift registry (stage 6), present when the couple turned it on (`gifts.physical`). On the site and personal
 * pages the template places a link to it; on the registry page (mode 'registry') it places
 * `<RegistrySection registry={view.registry} />`, the live list, where it suits its design.
 */
export interface InvitationRegistryView {
  /** 'personal': opened from a guest's own link, so reservations need no name or contact. */
  kind: 'public' | 'personal';
  slug: string;
  /** "/aanya-kabir/registry": never carries a token. */
  path: string;
  coupleLine: string;
  /** Personal: who the link is for. */
  guestName: string | null;
  /**
   * Personal page only (never cached): the link's token, which the registry link hands to the registry page
   * through this tab's sessionStorage when it is clicked. Never put in a URL and never in localStorage.
   */
  token: string | null;
  /** The owner's preview: the link shows but leads nowhere yet. */
  preview: boolean;
}

/**
 * Money gifts by UPI (stages 7–8), present when the couple turned them on (`gifts.money`). On the site and personal
 * pages the template places a "Send a gift" link (`<GiftsLink>`); on the gifts page (mode 'gifts') it places
 * `<MoneyGiftsSection gifts={view.money} />`, which loads the couple's UPI details and goals live. Same shape as
 * the registry's view, so the personal link's identity travels the same way (this tab's sessionStorage).
 */
export interface InvitationMoneyView {
  kind: 'public' | 'personal';
  slug: string;
  /** "/aanya-kabir/gifts": never carries a token. */
  path: string;
  coupleLine: string;
  guestName: string | null;
  /** Personal page only (never cached); handed on through sessionStorage when the link is clicked. */
  token: string | null;
  preview: boolean;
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
  /** The RSVP form, or null when none of these events takes replies online. */
  rsvp: InvitationRsvpView | null;
  /** The gift registry, or null when the couple hasn't turned it on. */
  registry: InvitationRegistryView | null;
  /** Money gifts by UPI, or null when the couple hasn't turned them on. */
  money: InvitationMoneyView | null;
  homePath: string;
  /** Stage 10: the cover photo in the hero, or null for the template's own artwork. */
  cover: PublicCover | null;
  /** Stage 10: every photo of the gallery, in the couple's order. The site page shows the first few. */
  gallery: PublicPhoto[];
  /** Stage 10: "Full album on Google Photos" and the like. */
  albumLinks: PublicAlbumLink[];
  /** "/aanya-kabir/photos", or null where the template shouldn't link to it (the owner's preview). */
  photosPath: string | null;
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
 * When none of their events takes replies online, the page asks them to tell the couple directly.
 */
export function guestView(guest: PersonalInvitation['guest'], couple: string, hasRsvp = false): InvitationGuestView {
  const household = guest.household?.trim();
  const addressee = household && guest.partySizeMax > 1 ? household : guest.name.trim() || household || '';
  return {
    greeting: addressee ? `Dear ${addressee}` : 'Dear guest',
    partyNote: guest.partySizeMax > 1 ? `This invitation is for up to ${guest.partySizeMax} guests.` : null,
    rsvpNote: hasRsvp ? null : `Please let ${couple || 'the couple'} know if you can make it.`,
  };
}

/** "Friday, 5 February 2027, 11:59 pm" in the celebration's zone. */
export function deadlineLabel(iso: string | null, timeZone: string): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  return `${formatLongDate(iso, timeZone)}, ${formatTime(iso, timeZone)}`;
}

/** The registry's data, or null when the couple hasn't turned the registry on. */
export function registryView(input: {
  celebration: PublicCelebration;
  mode: InvitationMode;
  guest?: PersonalInvitation['guest'];
  token?: string | null;
  preview: boolean;
}): InvitationRegistryView | null {
  if (!input.celebration.gifts?.physical) return null;
  const personal = input.mode === 'personal' && !!input.guest;
  return {
    kind: personal ? 'personal' : 'public',
    slug: input.celebration.slug,
    path: registryPath(input.celebration.slug),
    coupleLine: coupleNames(input.celebration.partnerNames),
    guestName: personal ? input.guest!.name : null,
    token: personal && !input.preview ? (input.token ?? null) : null,
    preview: input.preview,
  };
}

/** Money gifts' data, or null when the couple hasn't turned them on. */
export function moneyView(input: {
  celebration: PublicCelebration;
  mode: InvitationMode;
  guest?: PersonalInvitation['guest'];
  token?: string | null;
  preview: boolean;
}): InvitationMoneyView | null {
  if (!input.celebration.gifts?.money) return null;
  const personal = input.mode === 'personal' && !!input.guest;
  return {
    kind: personal ? 'personal' : 'public',
    slug: input.celebration.slug,
    path: giftsPath(input.celebration.slug),
    coupleLine: coupleNames(input.celebration.partnerNames),
    guestName: personal ? input.guest!.name : null,
    token: personal && !input.preview ? (input.token ?? null) : null,
    preview: input.preview,
  };
}

/** The RSVP form's data, or null when no event here takes replies. */
export function rsvpView(input: {
  celebration: PublicCelebration;
  events: PublicEvent[];
  mode: InvitationMode;
  guest?: PersonalInvitation['guest'];
  responses?: PublicRsvpResponse[];
  token?: string | null;
  preview: boolean;
}): InvitationRsvpView | null {
  const tz = input.celebration.timeZone;
  const events: RsvpEventInfo[] = input.events
    .filter((e) => e.rsvpOpen)
    .map((e) => ({
      slug: e.slug,
      title: e.title,
      dateLabel: formatLongDate(e.startsAt, tz),
      deadline: e.rsvpDeadline,
      deadlineLabel: deadlineLabel(e.rsvpDeadline, tz),
    }));
  if (events.length === 0) return null;
  const personal = input.mode === 'personal' && !!input.guest;
  return {
    kind: personal ? 'personal' : 'public',
    slug: input.celebration.slug,
    coupleLine: coupleNames(input.celebration.partnerNames),
    events,
    gifts: { physical: !!input.celebration.gifts?.physical, money: !!input.celebration.gifts?.money },
    maxPartySize: personal
      ? Math.max(1, Math.min(input.guest!.partySizeMax, RSVP_LIMITS.partySize))
      : RSVP_LIMITS.publicPartySize,
    guestName: personal ? input.guest!.name : null,
    existing: personal ? (input.responses ?? []) : [],
    token: personal && !input.preview ? (input.token ?? null) : null,
    preview: input.preview,
  };
}

export interface BuildInput extends PublicMediaFields {
  celebration: PublicCelebration;
  events: PublicEvent[];
  /** The public origin, e.g. https://risaina.app */
  siteUrl: string;
  mode: InvitationMode;
  guest?: PersonalInvitation['guest'];
  /** Personal page: the guest's earlier answers and the link's token (for the RSVP form). */
  responses?: PublicRsvpResponse[];
  token?: string | null;
  /**
   * The owner's preview (works for drafts): no links to the public event pages, and "Add to calendar" is a
   * file made right here instead of the public .ics route.
   */
  preview?: boolean;
  /** Stage 10: the photos, already read (the owner's preview); otherwise read from the raw fields below. */
  media?: PublicMedia;
}

export function buildInvitationView({
  celebration,
  events,
  siteUrl,
  mode,
  guest,
  responses,
  token,
  preview = false,
  media,
  cover,
  gallery,
  albumLinks,
}: BuildInput): InvitationView {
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
    invitation: normalizeEventInvitation(event.invitation),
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

  // The registry and gifts pages show their own lists, not the replies.
  // The photos show on the site, the personal page and the photos page; not on an event's or the gift pages.
  const photos = media ?? publicMediaFrom({ celebration, cover, gallery, albumLinks });
  const withPhotos = mode === 'site' || mode === 'personal' || mode === 'photos';

  const rsvp = mode === 'registry' || mode === 'gifts' || mode === 'photos' ? null : rsvpView({ celebration, events, mode, guest, responses, token, preview });
  const registry = registryView({ celebration, mode, guest, token, preview });
  const money = moneyView({ celebration, mode, guest, token, preview });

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
    guest: mode === 'personal' && guest ? guestView(guest, couple, rsvp !== null) : null,
    rsvp,
    registry,
    money,
    homePath: `/${celebration.slug}`,
    cover: withPhotos && mode !== 'photos' ? photos.cover : null,
    gallery: withPhotos ? photos.gallery : [],
    albumLinks: withPhotos ? photos.albumLinks : [],
    photosPath: preview ? null : photosPath(celebration.slug),
  };
}
