import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formatRupees,
  nextEventOf,
  pledgeSummary,
  reservationSummary,
  rsvpSummary,
} from '../src/modules/celebrations/overview-service.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;
const SECRET = 'o'.repeat(40);

beforeAll(async () => {
  t = await createTestApp({
    envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000', WEB_PROXY_SECRET: SECRET },
  });
});
afterAll(async () => {
  await t.close();
});

type Json = Record<string, unknown>;
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const req = (s: Session | null, method: Method, url: string, payload?: Json) =>
  t.app.inject({
    method,
    url: `${API}${url}`,
    ...(s ? { headers: bearer(s) } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });
const ok = async (s: Session, method: Method, url: string, payload?: Json) => {
  const res = await req(s, method, url, payload);
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
  return res.json();
};
let ip = 0;
const pub = async (method: Method, url: string, payload?: Json) => {
  ip++;
  const res = await t.app.inject({
    method,
    url: `${API}${url}`,
    headers: { 'x-risaina-client-ip': `10.7.${ip >> 8}.${ip & 255}`, 'x-risaina-proxy': SECRET },
    ...(payload !== undefined ? { payload } : {}),
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
  return res.json();
};

async function createCelebration(s: Session): Promise<{ id: string; slug: string }> {
  return (
    await ok(s, 'POST', '/celebrations', { title: 'Mira & Arjun', partnerNames: { a: 'Mira', b: 'Arjun' } })
  ).celebration;
}
const addEvent = async (s: Session, id: string, body: Json) =>
  (await ok(s, 'POST', `/celebrations/${id}/events`, { rsvpOpen: true, ...body })).event as { id: string };
const overview = (s: Session | null, id: string) => req(s, 'GET', `/celebrations/${id}/overview`);
/** Each step one second after the last, so "newest first" is deterministic. */
const tick = () => t.clock.advance(1000);

describe('GET /celebrations/:id/overview', () => {
  let owner: Session;
  let partner: Session;
  let stranger: Session;
  let c: { id: string; slug: string };

  beforeAll(async () => {
    owner = await register(t.app, 'OvOwner');
    partner = await register(t.app, 'OvPartner');
    stranger = await register(t.app, 'OvStranger');
    await pair(t.app, owner, partner);
    c = await createCelebration(owner);
    const wedding = await addEvent(owner, c.id, {
      kind: 'wedding',
      title: 'The wedding',
      startsAt: '2030-02-20T18:30:00+05:30',
    });
    const haldi = await addEvent(owner, c.id, {
      kind: 'haldi',
      title: 'Haldi',
      startsAt: '2030-02-19T10:00:00+05:30',
    });
    await addEvent(owner, c.id, {
      kind: 'engagement',
      title: 'Engagement',
      startsAt: '2020-01-01T10:00:00Z',
    });
    await ok(owner, 'POST', `/celebrations/${c.id}/publish`);
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, {
      personalLinks: true,
      gifts: { money: true, physical: true },
      upi: { upiId: 'mira.arjun@okaxis' },
    });

    const guest = async (body: Json) =>
      (await ok(owner, 'POST', `/celebrations/${c.id}/guests`, body)).guest.id;
    const g1 = await guest({ name: 'Asha', partySizeMax: 4 }); // all events
    const g2 = await guest({ name: 'Bilal', partySizeMax: 2, eventIds: [wedding.id] });
    const g3 = await guest({ name: 'Chitra', partySizeMax: 1, eventIds: [wedding.id, haldi.id] });
    const link = async (g: string) =>
      (await ok(owner, 'POST', `/celebrations/${c.id}/guests/${g}/link`, {})).token;
    const link1 = await link(g1);
    const link2 = await link(g2);
    await pub('GET', `/public/i/${link1}`); // opened

    tick();
    await pub('POST', '/public/rsvp/personal', {
      token: link1,
      responses: [
        { eventSlug: 'wedding', status: 'attending', partySize: 3 },
        { eventSlug: 'haldi', status: 'maybe', partySize: 2 },
      ],
    });
    tick();
    await pub('POST', '/public/rsvp/personal', {
      token: link2,
      responses: [{ eventSlug: 'wedding', status: 'declined', partySize: 0 }],
    });
    tick();
    await ok(owner, 'PUT', `/celebrations/${c.id}/guests/${g3}/rsvps/${haldi.id}`, {
      status: 'attending',
      partySize: 1,
    });
    tick();
    const publicReply = await pub('POST', '/public/rsvp', {
      slug: c.slug,
      name: 'Dev',
      phone: '+91 90000 22222',
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 2 }],
    });
    const devToken = publicReply.responseToken as string;

    const item = async (body: Json) =>
      (await ok(owner, 'POST', `/celebrations/${c.id}/registry/items`, body)).item.id;
    const toaster = await item({ name: 'Toaster', quantityRequired: 3 });
    const lamp = await item({ name: 'Lamp', quantityRequired: 2 });
    const reserve = (body: Json) =>
      pub('POST', '/public/registry/reserve', { slug: c.slug, idempotencyKey: randomUUID(), ...body });
    tick();
    await reserve({ itemId: toaster, quantity: 2, token: link1 });
    tick();
    const lampRes = await reserve({ itemId: lamp, quantity: 1, responseToken: devToken });
    await ok(owner, 'PATCH', `/celebrations/${c.id}/registry/reservations/${lampRes.reservation.id}`, {
      status: 'delivered',
    });
    tick();
    const cancelled = await reserve({ itemId: toaster, quantity: 1, token: link2 });
    await pub('POST', '/public/registry/cancel', { manageToken: cancelled.manageToken });

    const goal = (await ok(owner, 'POST', `/celebrations/${c.id}/gifts/goals`, { title: 'Honeymoon' })).goal
      .id;
    const pledge = (body: Json) =>
      pub('POST', '/public/gifts/pledge', { slug: c.slug, idempotencyKey: randomUUID(), ...body });
    tick();
    await pledge({ amountPaise: 110_000, goalId: goal, token: link1 });
    tick();
    const received = await pledge({ amountPaise: 50_000, responseToken: devToken });
    await ok(owner, 'PATCH', `/celebrations/${c.id}/gifts/pledges/${received.pledge.id}`, {
      status: 'received',
    });
    tick();
    await pledge({ amountPaise: 25_050, token: link2 });
  });

  it('gives the numbers of a seeded site', async () => {
    const res = await overview(owner, c.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(body.site).toEqual({
      status: 'published',
      publishedAt: expect.any(String),
      slug: c.slug,
      eventsCount: 3,
      nextEvent: { title: 'Haldi', startsAt: '2030-02-19T04:30:00.000Z' },
    });
    // Asha 4 + Bilal 2 + Chitra 1 + Dev (public reply, party of 2) 2
    expect(body.guests).toEqual({ total: 4, people: 9, withLink: 2, opened: 1 });
    // Invitations: Asha 3 events, Bilal 1, Chitra 2, Dev 1 = 7; answered 5, so 2 without a reply.
    expect(body.rsvp).toEqual({ responded: 5, attendingPeople: 6, declined: 1, maybe: 1, noReply: 2 });
    expect(body.registry).toEqual({
      enabled: true,
      items: 2,
      totalRequired: 5,
      totalReserved: 3,
      totalDelivered: 1,
    });
    expect(body.money).toEqual({
      enabled: true,
      upiReady: true,
      confirmedPaise: 50_000,
      pendingCount: 2,
      pendingPaise: 135_050,
    });
  });

  it('agrees with the RSVP stats summed over the events', async () => {
    const stats = (await ok(owner, 'GET', `/celebrations/${c.id}/rsvps/stats`)).events as Record<
      string,
      number
    >[];
    const sum = (k: string) => stats.reduce((s, e) => s + (e[k] ?? 0), 0);
    const { rsvp } = (await overview(owner, c.id)).json();
    expect(rsvp).toEqual({
      responded: sum('responded'),
      attendingPeople: sum('attendingPeople'),
      declined: sum('declined'),
      maybe: sum('maybe'),
      noReply: sum('noReply'),
    });
  });

  it('lists the newest 10 across RSVPs, reservations and pledges, with names, couple-only', async () => {
    const { recent } = (await overview(owner, c.id)).json() as {
      recent: { type: string; at: string; guestName: string | null; summary: string }[];
    };
    expect(recent).toHaveLength(10); // 5 answers + 3 reservations + 3 pledges = 11: the oldest drops out
    const times = recent.map((r) => Date.parse(r.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(recent[0]).toEqual({
      type: 'pledge',
      at: expect.any(String),
      guestName: 'Bilal',
      summary: '₹250.50 to General gift (waiting for you to confirm)',
    });
    expect(recent[1]).toMatchObject({
      type: 'pledge',
      guestName: 'Dev',
      summary: '₹500 to General gift (received)',
    });
    expect(recent[2]).toMatchObject({
      type: 'pledge',
      guestName: 'Asha',
      summary: '₹1,100 to Honeymoon (waiting for you to confirm)',
    });
    expect(recent[3]).toMatchObject({
      type: 'reservation',
      guestName: 'Bilal',
      summary: 'Reserved 1 × Toaster (cancelled)',
    });
    expect(recent[4]).toMatchObject({
      type: 'reservation',
      guestName: 'Dev',
      summary: 'Reserved 1 × Lamp (delivered)',
    });
    expect(recent[5]).toMatchObject({
      type: 'reservation',
      guestName: 'Asha',
      summary: 'Reserved 2 × Toaster',
    });
    expect(recent[6]).toMatchObject({
      type: 'rsvp',
      guestName: 'Dev',
      summary: 'The wedding: attending (2 people)',
    });
    expect(recent[7]).toMatchObject({
      type: 'rsvp',
      guestName: 'Chitra',
      summary: 'Haldi: attending (1 person)',
    });
    expect(recent[8]).toMatchObject({ type: 'rsvp', guestName: 'Bilal', summary: 'The wedding: not coming' });
    expect(recent[9]).toMatchObject({ type: 'rsvp', guestName: 'Asha' });
  });

  it('is the same for the partner; a stranger gets 404 and no token 401', async () => {
    const mine = (await overview(owner, c.id)).json();
    const theirs = await overview(partner, c.id);
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json()).toEqual(mine);
    expect((await overview(stranger, c.id)).statusCode).toBe(404);
    expect((await overview(stranger, new ObjectId().toHexString())).statusCode).toBe(404);
    expect((await overview(null, c.id)).statusCode).toBe(401);
    expect((await overview(owner, 'nope')).statusCode).toBe(400);
  });

  it('shows a section the couple turned off while it still has data, with enabled: false', async () => {
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { money: false, physical: false } });
    const body = (await overview(owner, c.id)).json();
    expect(body.registry).toMatchObject({ enabled: false, items: 2 });
    expect(body.money).toMatchObject({ enabled: false, upiReady: true, pendingCount: 2 });
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { money: true, physical: true } });
  });

  it('a deleted guest’s pledge stays in recent without a name', async () => {
    const guests = (await ok(owner, 'GET', `/celebrations/${c.id}/guests`)).items as {
      id: string;
      name: string;
    }[];
    const bilal = guests.find((g) => g.name === 'Bilal')!;
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${bilal.id}`)).statusCode).toBe(204);
    const { recent } = (await overview(owner, c.id)).json();
    expect(recent[0]).toMatchObject({ type: 'pledge', guestName: null });
  });
});

describe('overview sections and an empty site', () => {
  it('a new draft: zeros, no next event, sections off and unused are null', async () => {
    const owner = await register(t.app, 'OvFresh');
    const c = await createCelebration(owner);
    const res = await overview(owner, c.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      site: { status: 'draft', publishedAt: null, slug: c.slug, eventsCount: 0, nextEvent: null },
      guests: { total: 0, people: 0, withLink: 0, opened: 0 },
      rsvp: { responded: 0, attendingPeople: 0, declined: 0, maybe: 0, noReply: 0 },
      registry: null,
      money: null,
      recent: [],
    });
  });

  it('enabled sections show even when empty; upiReady says whether money has somewhere to go', async () => {
    const owner = await register(t.app, 'OvSections');
    const c = await createCelebration(owner);
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, {
      gifts: { money: true, physical: true },
      upi: { upiId: 'mira@okaxis' },
    });
    let body = (await overview(owner, c.id)).json();
    expect(body.registry).toEqual({
      enabled: true,
      items: 0,
      totalRequired: 0,
      totalReserved: 0,
      totalDelivered: 0,
    });
    expect(body.money).toEqual({
      enabled: true,
      upiReady: true,
      confirmedPaise: 0,
      pendingCount: 0,
      pendingPaise: 0,
    });
    // A site that turned money on before stage 7 has no UPI: money shows, not ready.
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $unset: { upi: '' } });
    body = (await overview(owner, c.id)).json();
    expect(body.money).toEqual({
      enabled: true,
      upiReady: false,
      confirmedPaise: 0,
      pendingCount: 0,
      pendingPaise: 0,
    });
  });

  it('is fast enough at 2,000 guests', async () => {
    const owner = await register(t.app, 'OvBig');
    const c = await createCelebration(owner);
    const cid = new ObjectId(c.id);
    const events: { id: string }[] = [];
    for (let i = 0; i < 3; i++) {
      events.push(
        await addEvent(owner, c.id, {
          kind: 'custom',
          title: `Event ${i}`,
          startsAt: '2030-01-01T10:00:00Z',
        }),
      );
    }
    const now = new Date();
    const guests = Array.from({ length: 2000 }, (_, i) => ({
      _id: new ObjectId(),
      celebrationId: cid,
      name: `Guest ${i}`,
      phone: null,
      email: null,
      household: null,
      partySizeMax: 2,
      eventIds: i % 2 === 0 ? [] : [new ObjectId(events[0]!.id)],
      openedAt: null,
      lastOpenedAt: null,
      openCount: 0,
      source: 'manual',
      notes: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }));
    await t.db.guests.insertMany(guests);
    await t.db.rsvps.insertMany(
      guests.map((g, i) => ({
        _id: new ObjectId(),
        celebrationId: cid,
        eventId: new ObjectId(events[0]!.id),
        guestId: g._id,
        status: i % 3 === 0 ? 'declined' : 'attending',
        partySize: i % 3 === 0 ? 0 : 2,
        giftIntent: 'undecided',
        message: null,
        dietary: null,
        via: 'personal',
        respondedAt: now,
        updatedAt: new Date(now.getTime() + i),
        version: 1,
      })),
    );
    const started = Date.now();
    const res = await overview(owner, c.id);
    const took = Date.now() - started;
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.guests).toEqual({ total: 2000, people: 4000, withLink: 0, opened: 0 });
    // 1,000 guests invited to all 3 events, 1,000 to the first only: 4,000 invitations, 2,000 answered.
    expect(body.rsvp.responded).toBe(2000);
    expect(body.rsvp.noReply).toBe(2000);
    expect(body.recent).toHaveLength(10);
    expect(took).toBeLessThan(1500);
  });
});

describe('the pure helpers', () => {
  it('formats rupees the Indian way', () => {
    expect(formatRupees(110_000)).toBe('₹1,100');
    expect(formatRupees(10_000_000)).toBe('₹1,00,000');
    expect(formatRupees(25_050)).toBe('₹250.50');
  });

  it('writes one line per kind', () => {
    expect(rsvpSummary('Haldi', 'maybe', 2)).toBe('Haldi: maybe');
    expect(rsvpSummary('Haldi', 'someday', 2)).toBe('Haldi: someday');
    expect(reservationSummary('Lamp', 2, 'active')).toBe('Reserved 2 × Lamp');
    expect(pledgeSummary(100, 'General gift', 'rejected')).toBe('₹1 to General gift (not received)');
    expect(pledgeSummary(100, 'General gift', 'withdrawn')).toBe(
      '₹1 to General gift (withdrawn by the guest)',
    );
  });

  it('picks the next event: the earliest that has not ended', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const at = (s: string) => new Date(s);
    expect(nextEventOf([], now)).toBeNull();
    expect(
      nextEventOf([{ title: 'Past', startsAt: at('2026-12-01T00:00:00Z'), endsAt: null }], now),
    ).toBeNull();
    expect(
      nextEventOf(
        [
          { title: 'Later', startsAt: at('2027-01-02T00:00:00Z'), endsAt: null },
          { title: 'Going on', startsAt: at('2026-12-09T10:00:00Z'), endsAt: at('2026-12-09T20:00:00Z') },
          { title: 'Soon', startsAt: at('2026-12-20T00:00:00Z'), endsAt: null },
        ],
        now,
      ),
    ).toEqual({ title: 'Going on', startsAt: '2026-12-09T10:00:00.000Z' });
  });
});
