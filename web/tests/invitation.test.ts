import { describe, expect, it } from 'vitest';
import { countdownText, timeAgo } from '@/lib/countdown';
import { buildInvitationView, guestView, mainEvent, mapLinkFor } from '@/lib/invitation';
import { isPreviewBot } from '@/lib/public';
import { qrMatrix } from '@/lib/qr';
import { coupleNames, guestShareText, invitationShareText, whatsappShareUrl } from '@/lib/share';
import type { PublicCelebration, PublicEvent } from '@/lib/types';

const celebration: PublicCelebration = {
  slug: 'aanya-kabir',
  title: 'Aanya & Kabir',
  partnerNames: { a: 'Aanya', b: 'Kabir' },
  story: 'We met at college.',
  templateId: 'classic',
  templateSettings: {},
  presence: { enabled: true, message: null },
  gifts: { money: false, physical: false },
  timeZone: 'Asia/Kolkata',
  publishedAt: '2026-12-01T00:00:00Z',
};

const haldi: PublicEvent = {
  slug: 'haldi',
  kind: 'haldi',
  title: 'Haldi',
  description: null,
  startsAt: '2027-02-12T04:30:00.000Z',
  endsAt: null,
  venue: { name: 'Family home', address: '12 Lake Road, Udaipur', mapUrl: null },
  schedule: [{ time: '10:00', title: 'Haldi ceremony', note: null }],
  dressCode: 'Yellow',
  rsvpOpen: false,
  rsvpDeadline: null,
};

const wedding: PublicEvent = {
  ...haldi,
  slug: 'wedding',
  kind: 'wedding',
  title: 'Wedding',
  startsAt: '2027-02-14T14:00:00.000Z',
  endsAt: '2027-02-14T18:00:00.000Z',
  venue: { name: 'The Leela Palace', address: null, mapUrl: 'https://maps.app.goo.gl/abc' },
  schedule: [],
  dressCode: null,
};

const SITE = 'https://risaina.app';

describe('InvitationView', () => {
  it('maps the public site, formatted in the celebration zone', () => {
    const view = buildInvitationView({ celebration, events: [haldi, wedding], siteUrl: `${SITE}/`, mode: 'site' });
    expect(view.coupleLine).toBe('Aanya & Kabir');
    expect(view.title).toBeNull(); // the title only repeats the names
    expect(view.story).toBe('We met at college.');
    expect(view.timeZoneLabel).toMatch(/^India time \(GMT\+5:30\)$/);
    expect(view.presenceMessage).toMatch(/blessings/);
    expect(view.guest).toBeNull();
    expect(view.homePath).toBe('/aanya-kabir');

    const [h, w] = view.events;
    expect(h.emoji).toBe('🌼');
    expect(h.dateLabel).toBe('Friday, 12 February 2027');
    expect(h.timeLabel).toBe('10:00 am');
    expect(h.schedule[0]).toEqual({ time: '10:00', timeLabel: '10:00 am', title: 'Haldi ceremony', note: null });
    expect(h.path).toBe('/aanya-kabir/haldi');
    expect(h.calendar.icsPath).toBe('/aanya-kabir/haldi/calendar.ics');
    expect(h.calendar.googleUrl).toContain('dates=20270212T043000Z%2F20270212T073000Z');
    expect(h.mapUrl).toBe('https://www.google.com/maps/search/?api=1&query=Family%20home%2C%2012%20Lake%20Road%2C%20Udaipur');
    expect(w.mapUrl).toBe('https://maps.app.goo.gl/abc');
    expect(w.timeLabel).toBe('7:30 pm – 11:30 pm');

    // Counts down to the wedding, not the first event.
    expect(view.countdown?.target).toBe(wedding.startsAt);
    expect(view.share?.url).toBe('https://risaina.app/aanya-kabir');
    expect(view.share?.text).toContain('Aanya & Kabir');
    expect(view.share?.text).toContain('https://risaina.app/aanya-kabir');
  });

  it('maps one event page with its own share text', () => {
    const view = buildInvitationView({ celebration, events: [haldi], siteUrl: SITE, mode: 'event' });
    expect(view.countdown?.target).toBe(haldi.startsAt);
    expect(view.share?.url).toBe('https://risaina.app/aanya-kabir/haldi');
    expect(view.share?.text).toMatch(/^You’re invited to the Haldi of Aanya & Kabir on Friday, 12 February 2027!/);
  });

  it('maps a personal invitation: greeting, party size, RSVP note, no share bar, no public links', () => {
    const view = buildInvitationView({
      celebration: { ...celebration, presence: { enabled: false, message: null }, title: 'The Big Day' },
      events: [wedding],
      siteUrl: SITE,
      mode: 'personal',
      guest: { name: 'Rohan', household: null, partySizeMax: 3 },
    });
    expect(view.guest?.greeting).toBe('Dear Rohan');
    expect(view.guest?.partyNote).toBe('This invitation is for up to 3 guests.');
    // No event takes replies online here, so the page asks them to tell the couple.
    expect(view.guest?.rsvpNote).toBe('Please let Aanya & Kabir know if you can make it.');
    expect(view.rsvp).toBeNull();
    expect(view.share).toBeNull();
    expect(view.events[0].path).toBeNull();
    expect(view.presenceMessage).toBeNull();
    expect(view.title).toBe('The Big Day');
  });

  it('greets a family by household and one person by name', () => {
    expect(guestView({ name: 'Mr Sharma', household: 'The Sharma family', partySizeMax: 4 }, 'A & K').greeting).toBe(
      'Dear The Sharma family',
    );
    const single = guestView({ name: 'Meera', household: 'The Iyers', partySizeMax: 1 }, 'A & K');
    expect(single.greeting).toBe('Dear Meera');
    expect(single.partyNote).toBeNull();
  });

  it('picks the main event and builds map links only when there is a place', () => {
    expect(mainEvent([])).toBeNull();
    expect(mainEvent([wedding, haldi])?.slug).toBe('wedding');
    expect(mainEvent([{ ...haldi, startsAt: '2027-03-01T00:00:00Z' }, { ...haldi, slug: 'mehendi', startsAt: '2027-01-01T00:00:00Z' }])?.slug).toBe('mehendi');
    expect(mapLinkFor({ name: null, address: null, mapUrl: null })).toBeNull();
  });
});

describe('share messages', () => {
  it('builds a warm WhatsApp message for the site and for a guest', () => {
    expect(coupleNames({ a: ' Aanya ', b: 'Kabir' })).toBe('Aanya & Kabir');
    const site = invitationShareText({ names: { a: 'Aanya', b: 'Kabir' }, url: 'https://risaina.app/aanya-kabir' });
    expect(site).toBe('You’re invited to celebrate with Aanya & Kabir! 💐 All the details are here: https://risaina.app/aanya-kabir');
    const guest = guestShareText({ guestName: 'Rohan', names: { a: 'Aanya', b: 'Kabir' }, url: 'https://risaina.app/i/abc' });
    expect(guest).toBe('Dear Rohan, Aanya & Kabir would love for you to celebrate with them. 💐 Here is your personal invitation: https://risaina.app/i/abc');
    const wa = whatsappShareUrl(guest);
    expect(wa.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(wa.slice('https://wa.me/?text='.length))).toBe(guest);
    expect(wa).not.toContain(' ');
    expect(wa).toContain('%26'); // the & in the names
  });
});

describe('QR code', () => {
  it('encodes a link into a square matrix with the three finder patterns', () => {
    const url = 'https://risaina.app/aanya-kabir';
    const { size, path, isDark } = qrMatrix(url);
    expect((size - 17) % 4).toBe(0); // version n has 17 + 4n modules
    expect(size).toBeGreaterThanOrEqual(25);
    // Finder patterns: dark 7×7 rings in three corners with a light ring inside.
    for (const [r, c] of [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ]) {
      expect(isDark(r, c)).toBe(true);
      expect(isDark(r + 6, c + 6)).toBe(true);
      expect(isDark(r + 1, c + 1)).toBe(false);
      expect(isDark(r + 3, c + 3)).toBe(true);
    }
    // Timing pattern: row 6 alternates dark and light between the finders.
    for (let c = 8; c < size - 8; c++) expect(isDark(6, c)).toBe(c % 2 === 0);
    expect(path).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
    // Same input, same code; a longer link needs a bigger code.
    expect(qrMatrix(url).path).toBe(path);
    expect(qrMatrix(`${url}/${'x'.repeat(120)}`).size).toBeGreaterThan(size);
  });
});

describe('countdown and opened times', () => {
  const start = Date.parse('2027-02-14T14:00:00Z');
  it('says how long is left, then that it is happening, then nothing', () => {
    expect(countdownText('2027-02-14T14:00:00Z', start - 38 * 86_400_000)).toBe('38 days to go');
    expect(countdownText('2027-02-14T14:00:00Z', start - (2 * 86_400_000 + 3 * 3_600_000))).toBe('2 days, 3 hours to go');
    expect(countdownText('2027-02-14T14:00:00Z', start - 86_400_000)).toBe('1 day to go');
    expect(countdownText('2027-02-14T14:00:00Z', start - 5 * 3_600_000)).toBe('5 hours to go');
    expect(countdownText('2027-02-14T14:00:00Z', start - 20 * 60_000)).toBe('Starting soon');
    expect(countdownText('2027-02-14T14:00:00Z', start + 60 * 60_000)).toBe('Happening now');
    expect(countdownText('2027-02-14T14:00:00Z', start + 7 * 3_600_000)).toBeNull();
    expect(countdownText('nope', start)).toBeNull();
  });

  it('describes when a link was opened', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    expect(timeAgo('2026-12-06T11:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-06T11:55:00Z', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-12-06T09:00:00Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-12-05T10:00:00Z', now)).toBe('yesterday');
    expect(timeAgo('2026-12-04T10:00:00Z', now)).toBe('2 days ago');
    expect(timeAgo('2026-09-01T10:00:00Z', now)).toBe('on 1 Sept 2026');
  });
});

describe('link-preview bots on personal links', () => {
  it('recognises chat preview fetchers but not phone browsers', () => {
    expect(isPreviewBot('WhatsApp/2.23.20.0 A')).toBe(true);
    expect(isPreviewBot('facebookexternalhit/1.1 Facebot Twitterbot/1.0')).toBe(true);
    expect(isPreviewBot('TelegramBot (like TwitterBot)')).toBe(true);
    expect(isPreviewBot('Mozilla/5.0 (Linux; Android 14; CUBOT X30) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36')).toBe(false);
    expect(isPreviewBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1')).toBe(false);
    expect(isPreviewBot(null)).toBe(false);
  });
});
