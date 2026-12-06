/**
 * "Add to calendar" for one event: an iCalendar (.ics, RFC 5545) file and a Google Calendar link.
 * Pure functions, no dependencies. Times are written in UTC ("…Z"), so every calendar app shows them at the
 * right moment in the guest's own zone.
 */

export interface CalendarEvent {
  /** Stable across downloads, so re-importing updates the entry instead of duplicating it. */
  uid: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  description?: string | null;
  location?: string | null;
  url?: string | null;
}

/** Events without an end time get this long in calendars. */
export const DEFAULT_DURATION_MS = 3 * 60 * 60 * 1000;

/** 2027-02-14T14:00:00.000Z → 20270214T140000Z */
export function icsUtc(iso: string | number | Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid date');
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** The end to use: the event's own, or the start plus three hours when it has none (or a broken one). */
export function effectiveEnd(startsAt: string, endsAt: string | null): string {
  const start = Date.parse(startsAt);
  const end = endsAt ? Date.parse(endsAt) : Number.NaN;
  return new Date(Number.isNaN(end) || end <= start ? start + DEFAULT_DURATION_MS : end).toISOString();
}

/** RFC 5545 §3.3.11 TEXT: backslash, semicolon and comma escaped; line breaks become \n. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

const encoder = new TextEncoder();

/**
 * RFC 5545 §3.1: lines longer than 75 octets are folded with CRLF and one space. Splits only between
 * characters, never inside a multi-byte UTF-8 sequence (or an emoji's surrogate pair).
 */
export function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74; // continuation lines start with a space, which counts
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** Removes characters a calendar line can't carry (other control characters). */
function clean(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

/** A complete .ics file with one event, CRLF line endings. `now` is the DTSTAMP. */
export function buildIcs(event: CalendarEvent, now: Date = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Risaina//Wedding invitations//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${clean(event.uid)}`,
    `DTSTAMP:${icsUtc(now)}`,
    `DTSTART:${icsUtc(event.startsAt)}`,
    `DTEND:${icsUtc(effectiveEnd(event.startsAt, event.endsAt))}`,
    `SUMMARY:${escapeIcsText(clean(event.title))}`,
  ];
  if (event.description?.trim()) lines.push(`DESCRIPTION:${escapeIcsText(clean(event.description.trim()))}`);
  if (event.location?.trim()) lines.push(`LOCATION:${escapeIcsText(clean(event.location.trim()))}`);
  if (event.url) lines.push(`URL:${clean(event.url)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

/** Google Calendar's "create event" link, prefilled. `timeZone` only sets how Google shows the times. */
export function googleCalendarUrl(event: CalendarEvent, timeZone?: string): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${icsUtc(event.startsAt)}/${icsUtc(effectiveEnd(event.startsAt, event.endsAt))}`,
  });
  const details = [event.description?.trim(), event.url].filter(Boolean).join('\n\n');
  if (details) params.set('details', details);
  if (event.location?.trim()) params.set('location', event.location.trim());
  if (timeZone) params.set('ctz', timeZone);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** A safe download name: "haldi.ics". */
export function icsFileName(slug: string): string {
  const base = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'event';
  return `${base}.ics`;
}
