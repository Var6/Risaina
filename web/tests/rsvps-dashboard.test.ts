import { describe, expect, it, vi } from 'vitest';
import {
  answerBodyFrom,
  type DirectoryGuest,
  duplicateLabel,
  guestsWithoutReply,
  normalizeStats,
  reminderText,
  rsvpAdminErrorMessage,
  viaLabel,
} from '@/lib/rsvp-admin';
import { exportDisposition, exportResponse } from '@/lib/server/export';
import { backendFetch } from '@/lib/session/backend';

const guest = (id: string, eventIds: string[] = [], extra: Partial<DirectoryGuest> = {}): DirectoryGuest => ({
  id,
  name: `Guest ${id}`,
  household: null,
  phone: null,
  partySizeMax: 2,
  eventIds,
  hasLink: false,
  ...extra,
});

describe('RSVPs tab helpers', () => {
  it('lists guests with no reply, per event or overall', () => {
    const guests = [guest('a'), guest('b', ['haldi']), guest('c', ['wedding'])];
    expect(guestsWithoutReply(guests, new Set(['a']), 'haldi').map((g) => g.id)).toEqual(['b']);
    expect(guestsWithoutReply(guests, new Set(), 'wedding').map((g) => g.id)).toEqual(['a', 'c']);
    expect(guestsWithoutReply(guests, new Set(['a', 'b']), null).map((g) => g.id)).toEqual(['c']);
  });

  it('reads the stats in any wrapper, with missing numbers as 0', () => {
    const one = { eventId: 'e1', invitedGuests: 10, invitedPeople: 25, responded: 4, attending: 3, attendingPeople: 7, declined: 1, maybe: 0, noReply: 6 };
    expect(normalizeStats([one])).toEqual([one]);
    expect(normalizeStats({ items: [one] })).toEqual([one]);
    expect(normalizeStats({ events: [{ eventId: 'e2', attending: 'x' }] })[0]).toMatchObject({ eventId: 'e2', attending: 0, noReply: 0 });
    expect(normalizeStats(null)).toEqual([]);
    expect(normalizeStats([{ nope: 1 }])).toEqual([]);
  });

  it('labels possible duplicates by name', () => {
    const item = {
      guest: { id: 'g2', name: 'Rohan', household: null, phone: null, email: null, source: 'public_rsvp', possibleDuplicateOf: 'g1', possibleDuplicateOfName: null },
    };
    expect(duplicateLabel({ guest: { ...item.guest, possibleDuplicateOfName: 'Rohan M.' } }, () => 'x')).toBe('Possible duplicate of Rohan M.');
    expect(duplicateLabel(item, (id) => (id === 'g1' ? 'Rohan Mehta' : null))).toBe('Possible duplicate of Rohan Mehta');
    expect(duplicateLabel(item, () => null)).toBe('Possible duplicate of another guest');
    expect(duplicateLabel({ guest: { ...item.guest, possibleDuplicateOf: null } }, () => 'x')).toBeNull();
  });

  it('writes a reminder with the link and the deadline', () => {
    expect(
      reminderText({ guestName: 'Rohan', names: { a: 'Aanya', b: 'Kabir' }, url: 'https://risaina.app/i/abc', deadlineLabel: 'Friday, 5 February 2027, 11:59 pm' }),
    ).toBe(
      'Dear Rohan, a gentle reminder from Aanya & Kabir: please let us know if you can come by Friday, 5 February 2027, 11:59 pm. 💐 You can reply here: https://risaina.app/i/abc',
    );
    expect(viaLabel('public')).toBe('Public link');
    expect(viaLabel('something')).toBe('Recorded');
  });

  it('checks a recorded answer and caps it at the guest’s party size', () => {
    const base = { guestId: 'g', eventId: 'e', status: 'attending' as const, partySize: '3', giftIntent: 'undecided' as const, message: ' ', dietary: 'Jain' };
    expect(answerBodyFrom(base, 4)).toEqual({ ok: true, body: { status: 'attending', partySize: 3, giftIntent: 'undecided', message: null, dietary: 'Jain' } });
    expect(answerBodyFrom(base, 2)).toMatchObject({ ok: false, field: 'partySize' });
    expect(answerBodyFrom({ ...base, status: 'declined' }, 1)).toMatchObject({ ok: true, body: { partySize: 0 } });
    expect(answerBodyFrom({ ...base, guestId: '' }, 4)).toMatchObject({ ok: false, field: 'guest' });
    expect(answerBodyFrom({ ...base, status: '' }, 4)).toMatchObject({ ok: false, field: 'status' });
  });

  it('maps owner errors to plain sentences', () => {
    expect(rsvpAdminErrorMessage({ code: 'not_found' }, 404, 'delete')).toMatch(/already removed/);
    expect(rsvpAdminErrorMessage({ code: 'validation_failed', details: [{ path: '/partySize' }] }, 400, 'record')).toMatch(/party size in Guests/);
    expect(rsvpAdminErrorMessage({ code: 'network_unavailable' }, 0, 'list')).toMatch(/waking up/);
    expect(rsvpAdminErrorMessage({ code: 'rate_limited' }, 429, 'record')).toMatch(/wait a minute/);
  });
});

describe('CSV export passthrough', () => {
  it('keeps the API’s type and file name, and never caches', async () => {
    const upstream = new Response('﻿Name,Haldi\r\nरोहन,Attending\r\n', {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="aanya-kabir-rsvps.csv"',
        'content-length': '999',
        'set-cookie': 'x=1',
      },
    });
    const res = exportResponse(upstream);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="aanya-kabir-rsvps.csv"');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    // The bytes go through untouched, BOM included.
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('falls back to a safe file name and type', () => {
    expect(exportDisposition(null, 'rsvps-abc.csv')).toBe('attachment; filename="rsvps-abc.csv"');
    expect(exportDisposition('inline', 'x.csv')).toBe('attachment; filename="x.csv"');
    expect(exportDisposition('attachment; filename="a.csv"\r\nx-evil: 1', 'x.csv')).toBe('attachment; filename="x.csv"');
    const res = exportResponse(new Response('a,b', { headers: { 'content-type': 'text/html' } }));
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  });

  it('backendFetch hands back the raw response for a file, with the session token and accept header', async () => {
    const fetchImpl = vi.fn(async () => new Response('a,b\r\n', { headers: { 'content-type': 'text/csv' } }));
    const res = await backendFetch<Response>('/celebrations/x/rsvps/export.csv', {
      raw: true,
      accept: 'text/csv',
      accessToken: 'token-1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(await res.data.text()).toBe('a,b\r\n');
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    const headers = init.headers as Record<string, string>;
    expect(headers.accept).toBe('text/csv');
    expect(headers.authorization).toBe('Bearer token-1');
    expect(init.cache).toBe('no-store');
  });

  it('still reads errors as errors in raw mode', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 }));
    const res = await backendFetch<Response>('/x', { raw: true, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(res).toMatchObject({ ok: false, status: 404, error: { code: 'not_found' } });
  });
});
