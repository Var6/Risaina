import { describe, expect, it } from 'vitest';
import { patchFrom, rebase, valuesOf } from '@/components/dashboard/settings-diff';
import { emptyValues, payloadFromValues, valuesFromEvent } from '@/lib/event-form';
import type { Celebration, CelebrationEvent } from '@/lib/types';

const TZ = 'Asia/Kolkata';

describe('event form → API payload', () => {
  const base = { ...emptyValues('sangeet'), date: '2027-02-12', start: '19:30' };

  it('converts wall-clock times in the celebration zone to ISO instants', () => {
    const r = payloadFromValues({ ...base, end: '23:00' }, TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.startsAt).toBe('2027-02-12T14:00:00.000Z');
    expect(r.payload.endsAt).toBe('2027-02-12T17:30:00.000Z');
    expect(r.payload.title).toBe('Sangeet');
    expect(r.payload.kind).toBe('sangeet');
  });

  it('puts an end time earlier than the start on the next day', () => {
    const r = payloadFromValues({ ...base, end: '01:30' }, TZ);
    expect(r.ok && r.payload.endsAt).toBe('2027-02-12T20:00:00.000Z');
  });

  it('honours an explicit end date and rejects an end before the start', () => {
    const r = payloadFromValues({ ...base, endDate: '2027-02-14', end: '10:00' }, TZ);
    expect(r.ok && r.payload.endsAt).toBe('2027-02-14T04:30:00.000Z');
    const bad = payloadFromValues({ ...base, endDate: '2027-02-12', end: '18:00' }, TZ);
    expect(bad).toMatchObject({ ok: false, field: 'end' });
  });

  it('turns blanks into nulls and drops empty schedule rows', () => {
    const r = payloadFromValues(
      {
        ...base,
        venueName: '  ',
        dressCode: 'Shades of yellow ',
        schedule: [
          { key: 'a', time: '19:30', title: 'Welcome', note: '' },
          { key: 'b', time: '', title: '', note: '' },
          { key: 'c', time: '23:30', title: 'Dinner', note: 'Rooftop' },
        ],
      },
      TZ,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.venue).toEqual({ name: null, address: null, mapUrl: null });
    expect(r.payload.dressCode).toBe('Shades of yellow');
    expect(r.payload.schedule).toEqual([
      { time: '19:30', title: 'Welcome', note: null },
      { time: '23:30', title: 'Dinner', note: 'Rooftop' },
    ]);
    expect(r.payload.endsAt).toBeNull();
    expect(r.payload.rsvpOpen).toBe(false);
  });

  it('explains what is missing', () => {
    expect(payloadFromValues({ ...base, title: ' ' }, TZ)).toMatchObject({ ok: false, field: 'title' });
    expect(payloadFromValues({ ...base, date: '' }, TZ)).toMatchObject({ ok: false, field: 'date' });
    expect(payloadFromValues({ ...base, mapUrl: 'http://maps.example' }, TZ)).toMatchObject({ ok: false, field: 'mapUrl' });
    expect(payloadFromValues({ ...base, kind: 'Bad Kind' }, TZ)).toMatchObject({ ok: false, field: 'kind' });
    expect(
      payloadFromValues({ ...base, schedule: [{ key: 'x', time: '', title: 'Pheras', note: '' }] }, TZ),
    ).toMatchObject({ ok: false, field: 'schedule-x' });
  });

  it('converts the RSVP deadline, defaulting to the end of the day', () => {
    const r = payloadFromValues({ ...base, rsvpOpen: true, deadlineDate: '2027-02-01', deadlineTime: '' }, TZ);
    expect(r.ok && r.payload.rsvpDeadline).toBe('2027-02-01T18:29:00.000Z');
  });

  it('round-trips an event from the API through the form', () => {
    const event: CelebrationEvent = {
      id: 'e1',
      celebrationId: 'c1',
      slug: 'sangeet',
      kind: 'sangeet',
      title: 'Sangeet night',
      description: null,
      startsAt: '2027-02-12T14:00:00.000Z',
      endsAt: '2027-02-12T20:00:00.000Z',
      venue: { name: 'Rambagh', address: null, mapUrl: 'https://maps.app.goo.gl/x' },
      schedule: [{ time: '19:30', title: 'Welcome', note: null }],
      dressCode: null,
      rsvpOpen: true,
      rsvpDeadline: null,
      order: 0,
      version: 3,
      createdAt: '',
      updatedAt: '',
    };
    const values = valuesFromEvent(event, TZ);
    expect(values).toMatchObject({ date: '2027-02-12', start: '19:30', endDate: '2027-02-13', end: '01:30' });
    const r = payloadFromValues(values, TZ);
    expect(r.ok && r.payload).toMatchObject({
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      venue: event.venue,
      schedule: event.schedule,
      rsvpOpen: true,
    });
  });
});

describe('settings diff', () => {
  const celebration: Celebration = {
    id: 'c1',
    ownerUserId: 'u1',
    role: 'owner',
    slug: 'aanya-kabir',
    title: 'Aanya & Kabir',
    partnerNames: { a: 'Aanya', b: 'Kabir' },
    story: null,
    status: 'draft',
    templateId: 'classic',
    templateSettings: {},
    personalLinks: false,
    presence: { enabled: false, message: null },
    gifts: { money: false, physical: false },
    timeZone: TZ,
    publishedAt: null,
    version: 1,
    createdAt: '',
    updatedAt: '',
  };

  it('sends only what changed, with merged sub-objects holding only changed keys', () => {
    const base = valuesOf(celebration);
    expect(patchFrom(base, base)).toEqual({});
    expect(patchFrom({ ...base, b: 'Kabir S', giftsMoney: true, story: '  ' }, base)).toEqual({
      partnerNames: { b: 'Kabir S' },
      gifts: { money: true },
    });
    expect(patchFrom({ ...base, presenceEnabled: true, presenceMessage: 'Bless us', slug: 'ak-' }, base)).toEqual({
      presence: { enabled: true, message: 'Bless us' },
      slug: 'ak',
    });
  });

  it('rebases onto newer server data, keeping only the fields the person edited', () => {
    const oldBase = valuesOf(celebration);
    const draft = { ...oldBase, title: 'Our wedding' };
    const newer = valuesOf({ ...celebration, story: 'Partner wrote this', version: 2 });
    const merged = rebase(draft, oldBase, newer);
    expect(merged.title).toBe('Our wedding');
    expect(merged.story).toBe('Partner wrote this');
    expect(patchFrom(merged, newer)).toEqual({ title: 'Our wedding' });
  });
});
