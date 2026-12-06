import { describe, expect, it } from 'vitest';
import {
  buildIcs,
  effectiveEnd,
  escapeIcsText,
  foldIcsLine,
  googleCalendarUrl,
  icsFileName,
  icsUtc,
} from '@/lib/calendar';

const event = {
  uid: 'aanya-kabir.sangeet@risaina.app',
  title: 'Sangeet · Aanya & Kabir',
  startsAt: '2027-02-12T14:00:00.000Z', // 7:30 pm in India
  endsAt: '2027-02-12T19:30:00.000Z', // 1:00 am the next day
  description: 'Dance, music; and food, lots of it.\nBring your dancing shoes!',
  location: 'The Leela Palace, Udaipur',
  url: 'https://risaina.app/aanya-kabir/sangeet',
};
const NOW = new Date('2026-12-06T10:00:00Z');

describe('.ics', () => {
  it('writes times in UTC', () => {
    expect(icsUtc('2027-02-12T14:00:00.000Z')).toBe('20270212T140000Z');
    expect(icsUtc('2027-02-12T19:30:00+05:30')).toBe('20270212T140000Z');
    const ics = buildIcs(event, NOW);
    expect(ics).toContain('DTSTART:20270212T140000Z\r\n');
    expect(ics).toContain('DTEND:20270212T193000Z\r\n');
    expect(ics).toContain('DTSTAMP:20261206T100000Z\r\n');
  });

  it('escapes backslashes, semicolons, commas and line breaks', () => {
    expect(escapeIcsText('a\\b; c, d\ne\r\nf')).toBe('a\\\\b\\; c\\, d\\ne\\nf');
    const ics = buildIcs(event, NOW);
    expect(ics).toContain('LOCATION:The Leela Palace\\, Udaipur');
    expect(ics.replace(/\r\n /g, '')).toContain('DESCRIPTION:Dance\\, music\\; and food\\, lots of it.\\nBring your dancing shoes!');
  });

  it('is a well-formed calendar with CRLF endings', () => {
    const ics = buildIcs(event, NOW);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain(`UID:${event.uid}\r\n`);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('folds long lines at 75 octets without splitting a character', () => {
    const long = `SUMMARY:${'मेहंदी और संगीत '.repeat(10)}`;
    const folded = foldIcsLine(long);
    const lines = folded.split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    const enc = new TextEncoder();
    for (const [i, line] of lines.entries()) {
      expect(enc.encode(line).length).toBeLessThanOrEqual(75);
      if (i > 0) expect(line.startsWith(' ')).toBe(true);
      expect(line).not.toContain('�');
    }
    // Unfolding gives back the original line.
    expect(lines.map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(long);
    expect(foldIcsLine('SHORT:line')).toBe('SHORT:line');
  });

  it('keeps every line of a real file within 75 octets', () => {
    const ics = buildIcs({ ...event, description: 'x'.repeat(500) }, NOW);
    const enc = new TextEncoder();
    for (const line of ics.split('\r\n')) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
  });

  it('gives an event without an end (or a broken one) three hours', () => {
    expect(effectiveEnd('2027-02-12T14:00:00.000Z', null)).toBe('2027-02-12T17:00:00.000Z');
    expect(effectiveEnd('2027-02-12T14:00:00.000Z', '2027-02-12T13:00:00.000Z')).toBe('2027-02-12T17:00:00.000Z');
    expect(buildIcs({ ...event, endsAt: null }, NOW)).toContain('DTEND:20270212T170000Z');
  });

  it('leaves out empty fields and strips control characters', () => {
    const ics = buildIcs({ ...event, description: null, location: '  ', url: null, title: 'Haldi\u0007' }, NOW);
    expect(ics).not.toContain('DESCRIPTION');
    expect(ics).not.toContain('LOCATION');
    expect(ics).not.toContain('URL:');
    expect(ics).toContain('SUMMARY:Haldi\r\n');
  });

  it('names the download after the event', () => {
    expect(icsFileName('sangeet')).toBe('sangeet.ics');
    expect(icsFileName('../../etc')).toBe('etc.ics');
    expect(icsFileName('')).toBe('event.ics');
  });
});

describe('Google Calendar link', () => {
  it('prefills title, UTC dates, details, place and zone', () => {
    const url = new URL(googleCalendarUrl(event, 'Asia/Kolkata'));
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Sangeet · Aanya & Kabir');
    expect(url.searchParams.get('dates')).toBe('20270212T140000Z/20270212T193000Z');
    expect(url.searchParams.get('location')).toBe('The Leela Palace, Udaipur');
    expect(url.searchParams.get('details')).toContain('Bring your dancing shoes!');
    expect(url.searchParams.get('details')).toContain('https://risaina.app/aanya-kabir/sangeet');
    expect(url.searchParams.get('ctz')).toBe('Asia/Kolkata');
  });

  it('encodes & and spaces so the title survives', () => {
    expect(googleCalendarUrl(event)).toContain('text=Sangeet+%C2%B7+Aanya+%26+Kabir');
  });
});
