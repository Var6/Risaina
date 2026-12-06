import { describe, expect, it } from 'vitest';
import { WAKING_UP } from '@/lib/errors';
import {
  emptyGuestValues,
  guestBodyFrom,
  guestErrorMessage,
  guestEventsLabel,
  guestPatchFrom,
  guestValues,
  linkStatus,
  sortGuests,
} from '@/lib/guests';
import type { Guest } from '@/lib/types';

const guest: Guest = {
  id: '6560a1b2c3d4e5f601234567',
  celebrationId: '6560a1b2c3d4e5f601234500',
  name: 'Rohan Mehta',
  phone: null,
  email: 'rohan@example.com',
  household: null,
  partySizeMax: 2,
  eventIds: [],
  notes: null,
  source: 'manual',
  hasLink: false,
  linkCreatedAt: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  version: 3,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

describe('guest error mapping', () => {
  it('maps the API errors to plain sentences', () => {
    expect(guestErrorMessage({ code: 'not_found' }, 404, 'update')).toMatch(/no longer exists/);
    expect(guestErrorMessage({ code: 'not_found' }, 404, 'list')).toMatch(/celebration/);
    expect(guestErrorMessage({ code: 'version_conflict' }, 409, 'update')).toMatch(/changed this guest/);
    expect(guestErrorMessage({ code: 'limit_reached' }, 409, 'create')).toBe('A guest list can have up to 2,000 guests.');
    expect(guestErrorMessage({ code: 'rate_limited' }, 429, 'link')).toMatch(/wait a minute/);
    expect(guestErrorMessage({ code: 'network_unavailable' }, 0, 'list')).toBe(WAKING_UP);
    expect(guestErrorMessage({ code: 'something_new' }, 500, 'create')).toMatch(/on our side/);
  });

  it('names the field a validation error is about', () => {
    const v = (path: string) => guestErrorMessage({ code: 'validation_failed', details: [{ path, message: 'x' }] }, 400, 'create');
    expect(v('/email')).toMatch(/email/);
    expect(v('/phone')).toMatch(/30 characters/);
    expect(v('/partySizeMax')).toMatch(/1 to 20/);
    expect(v('/eventIds/0')).toMatch(/no longer exists/);
    expect(v('/name')).toMatch(/name/);
    expect(guestErrorMessage({ code: 'validation_failed' }, 400, 'create')).toMatch(/aren’t quite right/);
  });
});

describe('guest form', () => {
  it('checks fields like the API and shapes the body', () => {
    expect(guestBodyFrom(emptyGuestValues())).toEqual({ ok: false, errors: { name: 'Please enter a name.' } });
    const bad = guestBodyFrom({ ...emptyGuestValues(), name: 'A', email: 'not-an-email', partySizeMax: '21', phone: '1'.repeat(31) });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['email', 'partySizeMax', 'phone']);

    const good = guestBodyFrom({
      ...emptyGuestValues(),
      name: '  The Sharmas ',
      email: ' Sharma@Example.com ',
      household: '  ',
      partySizeMax: '4',
      eventIds: ['e1', 'e1', 'e2'],
    });
    expect(good).toEqual({
      ok: true,
      body: { name: 'The Sharmas', phone: null, email: 'sharma@example.com', household: null, partySizeMax: 4, eventIds: ['e1', 'e2'], notes: null },
    });
  });

  it('patches only what changed', () => {
    const values = guestValues(guest);
    const same = guestBodyFrom(values);
    expect(same.ok && guestPatchFrom(same.body, guest)).toEqual({});
    const changed = guestBodyFrom({ ...values, household: 'The Mehtas', eventIds: ['e2'] });
    expect(changed.ok && guestPatchFrom(changed.body, guest)).toEqual({ household: 'The Mehtas', eventIds: ['e2'] });
  });

  it('labels events and keeps the list in name order', () => {
    const events = [
      { id: 'e1', title: 'Haldi' },
      { id: 'e2', title: 'Wedding' },
    ];
    expect(guestEventsLabel([], events)).toBe('All events');
    expect(guestEventsLabel(['e2'], events)).toBe('Wedding');
    expect(guestEventsLabel(['gone'], events)).toBe('All events');
    const sorted = sortGuests([{ ...guest, id: 'b', name: 'zara' }, { ...guest, id: 'a', name: 'Aarav' }, { ...guest, id: 'c', name: 'meera' }]);
    expect(sorted.map((g) => g.name)).toEqual(['Aarav', 'meera', 'zara']);
  });
});

describe('personal link status', () => {
  const ago = () => '2 days ago';
  it('says whether a link exists, was just made, is paused, and when it was opened', () => {
    expect(linkStatus(guest, { freshUrl: false, personalLinks: true }, ago)).toBe('No personal link yet');
    const linked = { ...guest, hasLink: true };
    expect(linkStatus(linked, { freshUrl: false, personalLinks: true }, ago)).toBe('Link created · Not opened yet');
    expect(linkStatus(linked, { freshUrl: true, personalLinks: true }, ago)).toBe('New link ready to send · Not opened yet');
    const opened = { ...linked, openedAt: '2026-12-04T10:00:00Z', lastOpenedAt: '2026-12-04T10:00:00Z', openCount: 1 };
    expect(linkStatus(opened, { freshUrl: false, personalLinks: true }, ago)).toBe('Link created · Opened 2 days ago');
    expect(linkStatus(opened, { freshUrl: false, personalLinks: false }, ago)).toBe('Link paused while personal links are off · Opened 2 days ago');
    // Before the browser knows the time (hydration), no relative time is shown.
    expect(linkStatus(opened, { freshUrl: false, personalLinks: true }, () => null)).toBe('Link created · Opened');
  });
});
