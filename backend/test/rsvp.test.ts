import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Collections } from '../src/db/collections.js';
import { VALIDATORS } from '../src/db/validators.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { csvCell, toCsv } from '../src/modules/celebrations/csv.js';
import { normaliseName, normalisePhone } from '../src/modules/celebrations/guest-match.js';
import { MAX_GUESTS_PER_CELEBRATION } from '../src/modules/celebrations/guest-schemas.js';
import { PUBLIC_RSVP_WRITES_PER_MIN } from '../src/modules/celebrations/public-routes.js';
import { RsvpRepo } from '../src/modules/celebrations/rsvp-repo.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;
const SECRET = 'p'.repeat(40);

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

/**
 * Public calls come "through the website": each from its own visitor IP (X-Risaina-Client-IP proven
 * by the proxy secret), so the per-IP RSVP limit only bites where a test means it to.
 */
let ipCounter = 0;
const nextIp = () => {
  ipCounter++;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};
const pub = (method: Method, url: string, payload?: Json, ip = nextIp()) =>
  t.app.inject({
    method,
    url: `${API}${url}`,
    headers: { 'x-risaina-client-ip': ip, 'x-risaina-proxy': SECRET },
    ...(payload !== undefined ? { payload } : {}),
  });

async function createCelebration(s: Session, body: Json = {}): Promise<Json & { id: string; slug: string }> {
  const res = await req(s, 'POST', '/celebrations', {
    title: 'Mira & Arjun',
    partnerNames: { a: 'Mira', b: 'Arjun' },
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`create failed: ${res.statusCode} ${res.body}`);
  return res.json().celebration;
}

async function addEvent(
  s: Session,
  id: string,
  body: Json = {},
): Promise<Json & { id: string; slug: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/events`, {
    kind: 'wedding',
    title: 'The wedding',
    startsAt: '2027-02-20T18:30:00+05:30',
    rsvpOpen: true,
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`event failed: ${res.statusCode} ${res.body}`);
  return res.json().event;
}

async function addGuest(s: Session, id: string, body: Json = {}): Promise<Json & { id: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/guests`, { name: 'Asha Rao', ...body });
  if (res.statusCode !== 201) throw new Error(`guest failed: ${res.statusCode} ${res.body}`);
  return res.json().guest;
}

async function makeLink(s: Session, id: string, guestId: string): Promise<string> {
  const res = await req(s, 'POST', `/celebrations/${id}/guests/${guestId}/link`, {});
  if (res.statusCode !== 201) throw new Error(`link failed: ${res.statusCode} ${res.body}`);
  return res.json().token;
}

/** A published site with personal links on and two events taking replies (wedding, haldi). */
async function site(prefix: string) {
  const owner = await register(t.app, `${prefix}Owner`);
  const c = await createCelebration(owner);
  const wedding = await addEvent(owner, c.id);
  const haldi = await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi' });
  expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
  expect((await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true })).statusCode).toBe(200);
  return { owner, c, wedding, haldi };
}

const attending = (eventSlug: string, partySize = 2, extra: Json = {}) => ({
  eventSlug,
  status: 'attending',
  partySize,
  ...extra,
});

const publicReply = (slug: string, body: Json = {}) =>
  pub('POST', '/public/rsvp', {
    slug,
    name: 'Kabir Singh',
    phone: '+91 90000 11111',
    responses: [attending('wedding')],
    ...body,
  });

const personalReply = (token: string, responses: Json[], extra: Json = {}) =>
  pub('POST', '/public/rsvp/personal', { token, responses, ...extra });

const rsvpCount = (celebrationId: string) =>
  t.db.rsvps.countDocuments({ celebrationId: new ObjectId(celebrationId) });
const guestCount = (celebrationId: string) =>
  t.db.guests.countDocuments({ celebrationId: new ObjectId(celebrationId) });

describe('POST /public/rsvp (public site)', () => {
  it('the first reply makes a public_rsvp guest and returns a 32-character token stored only as a hash', async () => {
    const { owner, c } = await site('Pub');
    const res = await publicReply(c.slug, {
      email: 'Kabir@Example.test',
      responses: [
        attending('wedding', 3, { giftIntent: 'money', message: '  See you there!  ', dietary: 'Jain' }),
        { eventSlug: 'haldi', status: 'declined', partySize: 4 },
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['responseToken', 'responses']);
    expect(body.responseToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(body.responses).toEqual([
      {
        eventSlug: 'wedding',
        status: 'attending',
        partySize: 3,
        giftIntent: 'money',
        message: 'See you there!',
        dietary: 'Jain',
        respondedAt: expect.any(String),
        updatedAt: expect.any(String),
      },
      {
        eventSlug: 'haldi',
        status: 'declined',
        partySize: 0, // declined is stored with 0
        giftIntent: 'undecided',
        message: null,
        dietary: null,
        respondedAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ]);
    const guest = await t.db.guests.findOne({ celebrationId: new ObjectId(c.id) });
    expect(guest).toMatchObject({
      name: 'Kabir Singh',
      phone: '+91 90000 11111',
      email: 'kabir@example.test',
      source: 'public_rsvp',
      partySizeMax: 3,
      responseTokenHash: sha256Hex(body.responseToken),
    });
    expect(guest?.eventIds).toHaveLength(2);
    expect(guest).not.toHaveProperty('possibleDuplicateOf');
    expect(JSON.stringify(guest)).not.toContain(body.responseToken);
    const rows = await t.db.rsvps.find({ guestId: guest!._id }).toArray();
    expect(rows.map((r) => r.via)).toEqual(['public', 'public']);
    // the couple's views never show the token or its hash
    const list = await req(owner, 'GET', `/celebrations/${c.id}/guests`);
    expect(list.body).not.toContain(body.responseToken);
    expect(list.body).not.toContain(sha256Hex(body.responseToken));
  });

  it('a reply with its token updates the same guest; unknown or foreign tokens start a new reply', async () => {
    const { c } = await site('Again');
    const first = await publicReply(c.slug, { responses: [attending('wedding', 2)] });
    const token = first.json().responseToken;
    const guestsBefore = await guestCount(c.id);

    const again = await publicReply(c.slug, {
      responseToken: token,
      responses: [attending('wedding', 5), { eventSlug: 'haldi', status: 'maybe', partySize: 1 }],
    });
    expect(again.statusCode).toBe(201);
    expect(again.json().responseToken).toBe(token);
    expect(again.json().responses.map((r: Json) => [r.eventSlug, r.status, r.partySize])).toEqual([
      ['wedding', 'attending', 5],
      ['haldi', 'maybe', 1],
    ]);
    expect(await guestCount(c.id)).toBe(guestsBefore);
    expect(await rsvpCount(c.id)).toBe(2);
    const wedding = await t.db.rsvps.findOne({ celebrationId: new ObjectId(c.id), partySize: 5 });
    expect(wedding?.version).toBe(2);
    expect(wedding!.respondedAt.getTime()).toBeLessThanOrEqual(wedding!.updatedAt.getTime());
    // the guest grows to the new answers so the couple's counts include them
    const guest = await t.db.guests.findOne({ responseTokenHash: sha256Hex(token) });
    expect(guest?.partySizeMax).toBe(5);
    expect(guest?.eventIds).toHaveLength(2);

    // an unknown token (a guest the couple deleted, say) makes a new guest and a new token
    const unknown = await publicReply(c.slug, { responseToken: 'Z'.repeat(32), name: 'Someone New' });
    expect(unknown.statusCode).toBe(201);
    expect(unknown.json().responseToken).not.toBe('Z'.repeat(32));
    expect(await guestCount(c.id)).toBe(guestsBefore + 1);
    // a malformed token is ignored the same way
    expect((await publicReply(c.slug, { responseToken: 'short', name: 'Other' })).statusCode).toBe(201);

    // another site's token never touches this site's guest
    const other = await site('Other');
    const foreign = await publicReply(other.c.slug, { responseToken: token });
    expect(foreign.statusCode).toBe(201);
    expect(foreign.json().responseToken).not.toBe(token);
    expect(await guestCount(other.c.id)).toBe(1);
    expect(await rsvpCount(c.id)).toBe(4);
  });

  it('validates the body: phone or email, sizes, events', async () => {
    const { c } = await site('Valid');
    const bad: [Json, string][] = [
      [{ phone: undefined }, '/phone'],
      [{ phone: '  ', email: '' }, '/phone'],
      [{ email: 'not-an-email', phone: undefined }, '/email'],
      [{ name: '' }, '/name'],
      [{ responses: [] }, '/responses'],
      [{ responses: [attending('wedding', 11)] }, '/responses/0/partySize'],
      [{ responses: [attending('wedding', 0)] }, '/responses/0/partySize'],
      [{ responses: [{ eventSlug: 'wedding', status: 'maybe', partySize: 0 }] }, '/responses/0/partySize'],
      [{ responses: [{ eventSlug: 'wedding', status: 'going', partySize: 1 }] }, '/responses/0/status'],
      [{ responses: [attending('wedding', 1, { giftIntent: 'cash' })] }, '/responses/0/giftIntent'],
      [{ responses: [attending('wedding', 1, { message: 'm'.repeat(501) })] }, '/responses/0/message'],
      [{ responses: [attending('wedding', 1, { dietary: 'd'.repeat(201) })] }, '/responses/0/dietary'],
      [{ responses: [attending('sangeet')] }, '/responses/0/eventSlug'],
      [{ responses: [attending('wedding'), attending('wedding')] }, '/responses/1/eventSlug'],
      [{ extra: 1 }, ''],
    ];
    for (const [body, path] of bad) {
      const res = await publicReply(c.slug, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.json().error.code).toBe('validation_failed');
      if (path) expect(JSON.stringify(res.json().error.details)).toContain(path);
    }
    // ten is the public cap; email alone is enough
    const ok = await publicReply(c.slug, {
      phone: undefined,
      email: 'ten@example.test',
      responses: [attending('wedding', 10)],
    });
    expect(ok.statusCode).toBe(201);
    expect(await rsvpCount(c.id)).toBe(1);
  });

  it('404 when the site is unknown, a draft or archived', async () => {
    const { owner, c } = await site('Gone');
    expect((await publicReply('no-such-site')).statusCode).toBe(404);
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    const draft = await publicReply(c.slug);
    expect(draft.statusCode).toBe(404);
    expect(draft.headers['cache-control']).toBe('private, no-store');
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $set: { status: 'archived' } });
    expect((await publicReply(c.slug)).statusCode).toBe(404);
    expect(await guestCount(c.id)).toBe(0);
  });

  it('honeypot: a filled website field gets a believable 201 and nothing is stored', async () => {
    const { c } = await site('Honey');
    const res = await publicReply(c.slug, { website: 'http://spam.example' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json().responseToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(res.json().responses).toEqual([
      expect.objectContaining({ eventSlug: 'wedding', status: 'attending', partySize: 2 }),
    ]);
    expect(await guestCount(c.id)).toBe(0);
    expect(await rsvpCount(c.id)).toBe(0);
    // even for an unknown site (no lookups happen)
    expect((await publicReply('no-such-site', { website: 'x' })).statusCode).toBe(201);
    // the fake token leads nowhere
    const mine = await pub('GET', `/public/rsvp/mine?slug=${c.slug}&token=${res.json().responseToken}`);
    expect(mine.statusCode).toBe(404);
    // an empty website field is a normal reply
    expect((await publicReply(c.slug, { website: '' })).statusCode).toBe(201);
    expect(await guestCount(c.id)).toBe(1);
  });

  it(`is rate-limited per visitor IP (${PUBLIC_RSVP_WRITES_PER_MIN} a minute), 429s not cached`, async () => {
    const { c } = await site('Flood');
    const ip = '192.0.2.200';
    const codes: number[] = [];
    for (let i = 0; i < PUBLIC_RSVP_WRITES_PER_MIN; i++) {
      codes.push(
        (
          await pub(
            'POST',
            '/public/rsvp',
            { slug: c.slug, name: 'Bot', phone: '1', responses: [attending('wedding')], website: 'x' },
            ip,
          )
        ).statusCode,
      );
    }
    expect(codes.every((code) => code === 201)).toBe(true);
    const limited = await pub('POST', '/public/rsvp', { slug: c.slug }, ip);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['cache-control']).toBe('private, no-store');
    // another visitor still gets through
    expect((await publicReply(c.slug, { website: 'x' })).statusCode).toBe(201);
  });
});

describe('closed replies and deadlines', () => {
  it('409 rsvp_closed with the event slug when rsvpOpen is off; nothing is stored', async () => {
    const { owner, c, haldi } = await site('Closed');
    await req(owner, 'PATCH', `/celebrations/${c.id}/events/${haldi.id}`, { rsvpOpen: false });
    const res = await publicReply(c.slug, {
      responses: [attending('wedding'), attending('haldi')],
    });
    expect(res.statusCode).toBe(409);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json().error).toMatchObject({
      code: 'rsvp_closed',
      details: { eventSlug: 'haldi', eventSlugs: ['haldi'] },
    });
    expect(await guestCount(c.id)).toBe(0);
    expect(await rsvpCount(c.id)).toBe(0);

    const g = await addGuest(owner, c.id);
    const token = await makeLink(owner, c.id, g.id);
    const personal = await personalReply(token, [attending('haldi', 1)]);
    expect(personal.statusCode).toBe(409);
    expect(personal.json().error.details.eventSlug).toBe('haldi');
    expect(await rsvpCount(c.id)).toBe(0);
    // the open event alone is fine
    expect((await personalReply(token, [attending('wedding', 1)])).statusCode).toBe(200);
  });

  it('replies are taken until rsvpDeadline, then 409 rsvp_closed', async () => {
    const { owner, c, wedding } = await site('Deadline');
    const deadline = new Date(t.clock.now().getTime() + 60 * 60_000);
    await req(owner, 'PATCH', `/celebrations/${c.id}/events/${wedding.id}`, {
      rsvpDeadline: deadline.toISOString(),
    });
    const first = await publicReply(c.slug);
    expect(first.statusCode).toBe(201);
    const g = await addGuest(owner, c.id);
    const token = await makeLink(owner, c.id, g.id);
    expect((await personalReply(token, [attending('wedding', 1)])).statusCode).toBe(200);

    // the deadline arrives (set to "now": by the time the next request runs it has passed)
    await t.db.celebrationEvents.updateOne(
      { _id: new ObjectId(wedding.id) },
      { $set: { rsvpDeadline: t.clock.now() } },
    );
    const late = await publicReply(c.slug, { responseToken: first.json().responseToken });
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatchObject({ code: 'rsvp_closed', details: { eventSlug: 'wedding' } });
    const latePersonal = await personalReply(token, [attending('wedding', 1)]);
    expect(latePersonal.statusCode).toBe(409);
    // the couple can still record an answer they got by phone
    const recorded = await req(owner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${wedding.id}`, {
      status: 'declined',
      partySize: 0,
    });
    expect(recorded.statusCode).toBe(200);
    // haldi has no deadline and stays open
    expect((await personalReply(token, [attending('haldi', 1)])).statusCode).toBe(200);
  });
});

describe('POST /public/rsvp/personal (personal link)', () => {
  it('stores one answer per guest per event; a resubmission updates it', async () => {
    const { owner, c, wedding } = await site('Personal');
    const g = await addGuest(owner, c.id, { partySizeMax: 4, phone: '5551234', notes: 'secret note' });
    const token = await makeLink(owner, c.id, g.id);
    const res = await personalReply(token, [attending('wedding', 4, { giftIntent: 'physical' })]);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      responses: [
        {
          eventSlug: 'wedding',
          status: 'attending',
          partySize: 4,
          giftIntent: 'physical',
          message: null,
          dietary: null,
          respondedAt: expect.any(String),
          updatedAt: expect.any(String),
        },
      ],
    });
    for (const secret of ['5551234', 'secret note', g.id, owner.user.id]) {
      expect(res.body).not.toContain(secret);
    }

    t.clock.advance(1000);
    const again = await personalReply(token, [
      { eventSlug: 'wedding', status: 'declined', partySize: 0, message: 'Sorry!' },
      attending('haldi', 1),
    ]);
    expect(again.statusCode).toBe(200);
    expect(
      again.json().responses.map((r: Json) => [r.eventSlug, r.status, r.partySize, r.giftIntent]),
    ).toEqual([
      ['wedding', 'declined', 0, 'undecided'],
      ['haldi', 'attending', 1, 'undecided'],
    ]);
    const rows = await t.db.rsvps.find({ guestId: new ObjectId(g.id) }).toArray();
    expect(rows).toHaveLength(2);
    const w = rows.find((r) => r.eventId.equals(new ObjectId(wedding.id)))!;
    expect(w).toMatchObject({ version: 2, via: 'personal', message: 'Sorry!' });
    expect(w.updatedAt.getTime()).toBeGreaterThan(w.respondedAt.getTime());
    // the guest record is untouched (no version bump, no new guest)
    expect(await guestCount(c.id)).toBe(1);
    expect((await t.db.guests.findOne({ _id: new ObjectId(g.id) }))?.version).toBe(1);

    // GET /public/i/:token shows the answers
    const page = await pub('GET', `/public/i/${token}`);
    expect(page.json().responses.map((r: Json) => r.eventSlug)).toEqual(['wedding', 'haldi']);
  });

  it("caps sizes at the guest's partySizeMax and takes only the guest's events", async () => {
    const { owner, c, haldi } = await site('Caps');
    const g = await addGuest(owner, c.id, { partySizeMax: 2, eventIds: [haldi.id] });
    const token = await makeLink(owner, c.id, g.id);
    const tooMany = await personalReply(token, [attending('haldi', 3)]);
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json().error.details).toEqual([{ path: '/responses/0/partySize', message: 'at most 2' }]);
    const notInvited = await personalReply(token, [attending('wedding', 1)]);
    expect(notInvited.statusCode).toBe(400);
    expect(notInvited.json().error.details).toEqual([
      { path: '/responses/0/eventSlug', message: 'not invited to this event' },
    ]);
    expect((await personalReply(token, [attending('haldi', 21)])).statusCode).toBe(400);
    expect(await rsvpCount(c.id)).toBe(0);
    const ok = await personalReply(token, [attending('haldi', 2)]);
    expect(ok.statusCode).toBe(200);
    // the personal page lists only their events and answers
    const page = await pub('GET', `/public/i/${token}`);
    expect(page.json().events.map((e: Json) => e.slug)).toEqual(['haldi']);
    expect(page.json().responses).toHaveLength(1);
  });

  it('404 under the same rules as GET /public/i/:token, with no-store', async () => {
    const { owner, c } = await site('Rules');
    const g = await addGuest(owner, c.id);
    const token = await makeLink(owner, c.id, g.id);
    const reply = () => personalReply(token, [attending('wedding', 1)]);
    expect((await reply()).statusCode).toBe(200);

    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: false });
    const off = await reply();
    expect(off.statusCode).toBe(404);
    expect(off.headers['cache-control']).toBe('private, no-store');
    expect((await pub('GET', `/public/i/${token}`)).statusCode).toBe(404);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true });

    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await reply()).statusCode).toBe(404);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect((await reply()).statusCode).toBe(200);

    const rotated = await makeLink(owner, c.id, g.id);
    expect((await reply()).statusCode).toBe(404); // the old link
    expect((await personalReply(rotated, [attending('wedding', 1)])).statusCode).toBe(200);
    await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}/link`);
    expect((await personalReply(rotated, [attending('wedding', 1)])).statusCode).toBe(404);
    for (const bad of ['A'.repeat(32), 'short', `${'A'.repeat(31)}!`]) {
      expect((await personalReply(bad, [attending('wedding', 1)])).statusCode).toBe(404);
    }
    // replies record no open (and the 404 page view above recorded nothing either)
    expect((await t.db.guests.findOne({ _id: new ObjectId(g.id) }))?.openCount).toBe(0);
  });

  it('honeypot: a filled website field gets a believable 200 and nothing is stored', async () => {
    const { owner, c } = await site('PHoney');
    const g = await addGuest(owner, c.id);
    const token = await makeLink(owner, c.id, g.id);
    const res = await personalReply(token, [attending('wedding', 1)], { website: 'spam' });
    expect(res.statusCode).toBe(200);
    expect(res.json().responses).toEqual([expect.objectContaining({ eventSlug: 'wedding', partySize: 1 })]);
    expect(await rsvpCount(c.id)).toBe(0);
  });
});

describe('uniqueness under races', () => {
  it('simultaneous first answers for one guest and event leave exactly one row', async () => {
    const { owner, c } = await site('Race');
    const g = await addGuest(owner, c.id, { partySizeMax: 5 });
    const token = await makeLink(owner, c.id, g.id);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => personalReply(token, [attending('wedding', (i % 5) + 1)])),
    );
    expect(results.map((r) => r.statusCode)).toEqual(Array(8).fill(200));
    expect(await rsvpCount(c.id)).toBe(1);
    expect((await t.db.rsvps.findOne({ celebrationId: new ObjectId(c.id) }))?.version).toBe(8);
  });

  it('an upsert that loses the insert race on the unique index is retried as an update', async () => {
    const celebrationId = new ObjectId();
    const eventId = new ObjectId();
    const guestId = new ObjectId();
    const now = new Date();
    const answer = {
      status: 'attending',
      partySize: 2,
      giftIntent: 'undecided',
      message: null,
      dietary: null,
    } as const;
    // the "other request" already inserted the row
    await new RsvpRepo(t.db).upsert({ celebrationId, eventId, guestId }, answer, 'public', now);
    const real = t.db.rsvps;
    const findOneAndUpdate = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }))
      .mockImplementation((...args: Parameters<typeof real.findOneAndUpdate>) =>
        real.findOneAndUpdate(...args),
      );
    const fake = { rsvps: { findOneAndUpdate } } as unknown as Collections;
    const doc = await new RsvpRepo(fake).upsert(
      { celebrationId, eventId, guestId },
      { ...answer, status: 'maybe', partySize: 1 },
      'public',
      now,
    );
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(findOneAndUpdate.mock.calls[1]![2]).not.toHaveProperty('upsert');
    expect(doc).toMatchObject({ status: 'maybe', partySize: 1, version: 2 });
    expect(await t.db.rsvps.countDocuments({ eventId, guestId })).toBe(1);
  });
});

describe('possible duplicates (public replies are flagged, never merged)', () => {
  it('flags a public reply with the same normalised name and phone or email', async () => {
    const { owner, c } = await site('Dupes');
    const asha = await addGuest(owner, c.id, { name: 'Asha Rao', phone: '+91 98765 43210' });
    const ravi = await addGuest(owner, c.id, { name: 'Ravi Kumar', email: 'ravi@example.test' });

    const byPhone = await publicReply(c.slug, { name: '  asha   RAO ', phone: '098765-43210' });
    const byEmail = await publicReply(c.slug, {
      name: 'Ravi kumar',
      phone: undefined,
      email: 'RAVI@example.test',
    });
    const sameNameOtherPhone = await publicReply(c.slug, { name: 'Asha Rao', phone: '11111 22222' });
    const otherName = await publicReply(c.slug, { name: 'Asha R', phone: '9876543210' });
    for (const r of [byPhone, byEmail, sameNameOtherPhone, otherName]) expect(r.statusCode).toBe(201);

    const find = async (token: string) => t.db.guests.findOne({ responseTokenHash: sha256Hex(token) });
    expect((await find(byPhone.json().responseToken))?.possibleDuplicateOf?.toHexString()).toBe(asha.id);
    expect((await find(byEmail.json().responseToken))?.possibleDuplicateOf?.toHexString()).toBe(ravi.id);
    expect(await find(sameNameOtherPhone.json().responseToken)).not.toHaveProperty('possibleDuplicateOf');
    expect(await find(otherName.json().responseToken)).not.toHaveProperty('possibleDuplicateOf');
    expect(await guestCount(c.id)).toBe(6); // nothing merged

    const list = await req(owner, 'GET', `/celebrations/${c.id}/rsvps`);
    const flagged = list.json().items.filter((i: Json & { guest: Json }) => i.guest.possibleDuplicateOf);
    expect(flagged.map((i: { guest: Json }) => i.guest.possibleDuplicateOfName).sort()).toEqual([
      'Asha Rao',
      'Ravi Kumar',
    ]);
    // the flagged guest deleted: the flag is dropped from the list
    await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${asha.id}`);
    const after = await req(owner, 'GET', `/celebrations/${c.id}/rsvps`);
    expect(
      after
        .json()
        .items.filter((i: { guest: Json }) => i.guest.possibleDuplicateOf)
        .map((i: { guest: Json }) => i.guest.possibleDuplicateOfName),
    ).toEqual(['Ravi Kumar']);
  });

  it('normalises names and phones as specified', () => {
    expect(normaliseName('  Asha \t  RAO ')).toBe('asha rao');
    expect(normalisePhone('+91 98765-43210')).toBe('9876543210');
    expect(normalisePhone('(0) 98765 43210')).toBe('9876543210');
    expect(normalisePhone('12345')).toBe('12345');
    expect(normalisePhone('n/a')).toBeNull();
  });
});

describe('GET /public/rsvp/mine', () => {
  it("shows the browser's own reply; 404 for unknown tokens, other sites and unpublished sites", async () => {
    const { owner, c } = await site('Mine');
    await addGuest(owner, c.id, { name: 'Other Guest', phone: '+91 98765 43210' });
    const first = await publicReply(c.slug, { name: 'Neha', email: 'neha@example.test' });
    const token = first.json().responseToken;
    const res = await pub('GET', `/public/rsvp/mine?slug=${c.slug}&token=${token}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      guest: { name: 'Neha' },
      responses: [expect.objectContaining({ eventSlug: 'wedding', status: 'attending', partySize: 2 })],
    });
    for (const secret of ['neha@example.test', '+91 90000 11111', 'Other Guest', '98765 43210']) {
      expect(res.body).not.toContain(secret);
    }
    expect((await pub('GET', `/public/rsvp/mine?slug=${c.slug}&token=${'A'.repeat(32)}`)).statusCode).toBe(
      404,
    );
    expect((await pub('GET', `/public/rsvp/mine?slug=${c.slug}&token=bad`)).statusCode).toBe(404);
    const other = await site('MineOther');
    expect((await pub('GET', `/public/rsvp/mine?slug=${other.c.slug}&token=${token}`)).statusCode).toBe(404);
    const missing = await pub('GET', `/public/rsvp/mine?slug=${c.slug}`);
    expect(missing.statusCode).toBe(400);
    expect(missing.headers['cache-control']).toBe('private, no-store');
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await pub('GET', `/public/rsvp/mine?slug=${c.slug}&token=${token}`)).statusCode).toBe(404);
  });
});

describe('owner routes', () => {
  it('lists answers newest first with their guest, filters by event and status, and pages', async () => {
    const { owner, c, wedding, haldi } = await site('List');
    const g1 = await addGuest(owner, c.id, { name: 'One', partySizeMax: 3, household: 'The Ones' });
    const g2 = await addGuest(owner, c.id, { name: 'Two' });
    const put = (g: string, e: string, body: Json) =>
      req(owner, 'PUT', `/celebrations/${c.id}/guests/${g}/rsvps/${e}`, body);
    expect((await put(g1.id, wedding.id, { status: 'attending', partySize: 3 })).statusCode).toBe(200);
    expect((await put(g1.id, haldi.id, { status: 'maybe', partySize: 1 })).statusCode).toBe(200);
    expect((await put(g2.id, wedding.id, { status: 'declined', partySize: 0 })).statusCode).toBe(200);
    await publicReply(c.slug, { name: 'Public Person', responses: [attending('haldi', 2)] });

    const all = await req(owner, 'GET', `/celebrations/${c.id}/rsvps`);
    expect(all.statusCode).toBe(200);
    const items = all.json().items;
    expect(items).toHaveLength(4);
    expect(items[0].guest).toEqual({
      id: expect.any(String),
      name: 'Public Person',
      household: null,
      phone: '+91 90000 11111',
      email: null,
      source: 'public_rsvp',
      possibleDuplicateOf: null,
      possibleDuplicateOfName: null,
    });
    expect(items[3]).toEqual({
      rsvp: {
        id: expect.stringMatching(/^[a-f0-9]{24}$/),
        celebrationId: c.id,
        eventId: wedding.id,
        guestId: g1.id,
        status: 'attending',
        partySize: 3,
        giftIntent: 'undecided',
        message: null,
        dietary: null,
        via: 'personal',
        respondedAt: expect.any(String),
        updatedAt: expect.any(String),
        version: 1,
      },
      guest: expect.objectContaining({ id: g1.id, name: 'One', household: 'The Ones', source: 'manual' }),
    });
    const weddingOnly = await req(owner, 'GET', `/celebrations/${c.id}/rsvps?eventId=${wedding.id}`);
    expect(
      weddingOnly
        .json()
        .items.map((i: { guest: Json }) => i.guest.name)
        .sort(),
    ).toEqual(['One', 'Two']);
    const maybes = await req(owner, 'GET', `/celebrations/${c.id}/rsvps?status=maybe`);
    expect(maybes.json().items.map((i: { rsvp: Json }) => i.rsvp.status)).toEqual(['maybe']);
    expect((await req(owner, 'GET', `/celebrations/${c.id}/rsvps?status=going`)).statusCode).toBe(400);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await req(
        owner,
        'GET',
        `/celebrations/${c.id}/rsvps?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...page.json().items.map((i: { rsvp: Json }) => i.rsvp.id as string));
      cursor = page.json().nextCursor;
    } while (cursor);
    expect(seen).toEqual(items.map((i: { rsvp: Json }) => i.rsvp.id));
    expect((await req(owner, 'GET', `/celebrations/${c.id}/rsvps?cursor=nope`)).statusCode).toBe(400);
  });

  it('PUT records an answer (via personal), updates it, and checks the guest, event and size', async () => {
    const { owner, c, wedding, haldi } = await site('Put');
    const g = await addGuest(owner, c.id, { partySizeMax: 2, eventIds: [wedding.id] });
    const url = `/celebrations/${c.id}/guests/${g.id}/rsvps/${wedding.id}`;
    const first = await req(owner, 'PUT', url, { status: 'attending', partySize: 2, giftIntent: 'money' });
    expect(first.statusCode).toBe(200);
    expect(first.json().rsvp).toMatchObject({
      via: 'personal',
      partySize: 2,
      giftIntent: 'money',
      version: 1,
    });
    const second = await req(owner, 'PUT', url, { status: 'declined', partySize: 2 });
    expect(second.json().rsvp).toMatchObject({ status: 'declined', partySize: 0, version: 2 });
    expect(second.json().rsvp.id).toBe(first.json().rsvp.id);

    expect((await req(owner, 'PUT', url, { status: 'attending', partySize: 3 })).statusCode).toBe(400);
    expect((await req(owner, 'PUT', url, { status: 'attending', partySize: 0 })).statusCode).toBe(400);
    expect(
      (await req(owner, 'PUT', url, { status: 'attending', partySize: 1, via: 'public' })).statusCode,
    ).toBe(400);
    const notInvited = await req(owner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${haldi.id}`, {
      status: 'attending',
      partySize: 1,
    });
    expect(notInvited.statusCode).toBe(400);
    const ghost = new ObjectId().toHexString();
    expect(
      (
        await req(owner, 'PUT', `/celebrations/${c.id}/guests/${ghost}/rsvps/${wedding.id}`, {
          status: 'maybe',
          partySize: 1,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await req(owner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${ghost}`, {
          status: 'maybe',
          partySize: 1,
        })
      ).statusCode,
    ).toBe(404);
    expect(await rsvpCount(c.id)).toBe(1);
  });

  it('DELETE removes one answer (204, then 404)', async () => {
    const { owner, c, wedding } = await site('Del');
    const g = await addGuest(owner, c.id);
    const put = await req(owner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${wedding.id}`, {
      status: 'attending',
      partySize: 1,
    });
    const id = put.json().rsvp.id;
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/rsvps/${id}`)).statusCode).toBe(204);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/rsvps/${id}`)).statusCode).toBe(404);
    expect(await rsvpCount(c.id)).toBe(0);
  });

  it('stats count exactly as the contract defines', async () => {
    const { owner, c, wedding, haldi } = await site('Stats');
    // invited to all (3 people), wedding only (2), haldi only (1), all (4)
    const all3 = await addGuest(owner, c.id, { name: 'A', partySizeMax: 3 });
    const wed2 = await addGuest(owner, c.id, { name: 'B', partySizeMax: 2, eventIds: [wedding.id] });
    const hal1 = await addGuest(owner, c.id, { name: 'C', partySizeMax: 1, eventIds: [haldi.id] });
    await addGuest(owner, c.id, { name: 'D', partySizeMax: 4 });
    const put = (g: string, e: string, body: Json) =>
      req(owner, 'PUT', `/celebrations/${c.id}/guests/${g}/rsvps/${e}`, body);
    await put(all3.id, wedding.id, { status: 'attending', partySize: 3 });
    await put(wed2.id, wedding.id, { status: 'attending', partySize: 1 });
    await put(all3.id, haldi.id, { status: 'declined', partySize: 0 });
    await put(hal1.id, haldi.id, { status: 'maybe', partySize: 1 });
    // a public reply makes a guest invited to what they answered (wedding); declined, so partySizeMax 1
    await publicReply(c.slug, {
      name: 'E',
      responses: [{ eventSlug: 'wedding', status: 'declined', partySize: 0 }],
    });

    const res = await req(owner, 'GET', `/celebrations/${c.id}/rsvps/stats`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      events: [
        {
          eventId: wedding.id,
          invitedGuests: 4, // A, B, D, E
          invitedPeople: 3 + 2 + 4 + 1,
          responded: 3,
          attending: 2,
          attendingPeople: 4,
          declined: 1,
          maybe: 0,
          noReply: 1, // D
        },
        {
          eventId: haldi.id,
          invitedGuests: 3, // A, C, D
          invitedPeople: 3 + 1 + 4,
          responded: 2,
          attending: 0,
          attendingPeople: 0,
          declined: 1,
          maybe: 1,
          noReply: 1, // D
        },
      ],
    });
  });

  it('the partner manages RSVPs; a stranger gets 404 and no token gets 401 on every owner route', async () => {
    const owner = await register(t.app, 'ROwner');
    const partner = await register(t.app, 'RPartner');
    await pair(t.app, owner, partner);
    const stranger = await register(t.app, 'RStranger');
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    const g = await addGuest(owner, c.id);

    const put = await req(partner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${e.id}`, {
      status: 'attending',
      partySize: 1,
    });
    expect(put.statusCode).toBe(200);
    const rsvpId = put.json().rsvp.id;
    expect((await req(partner, 'GET', `/celebrations/${c.id}/rsvps`)).json().items).toHaveLength(1);
    expect((await req(partner, 'GET', `/celebrations/${c.id}/rsvps/stats`)).statusCode).toBe(200);
    expect((await req(partner, 'GET', `/celebrations/${c.id}/rsvps/export.csv`)).statusCode).toBe(200);
    const imported = await req(partner, 'POST', `/celebrations/${c.id}/guests/import`, {
      rows: [{ name: 'Via partner' }],
      dryRun: true,
    });
    expect(imported.statusCode).toBe(200);

    const calls: [Method, string, Json?][] = [
      ['GET', `/celebrations/${c.id}/rsvps`],
      ['GET', `/celebrations/${c.id}/rsvps/stats`],
      ['GET', `/celebrations/${c.id}/rsvps/export.csv`],
      ['PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${e.id}`, { status: 'maybe', partySize: 1 }],
      ['DELETE', `/celebrations/${c.id}/rsvps/${rsvpId}`],
      ['POST', `/celebrations/${c.id}/guests/import`, { rows: [{ name: 'X' }], dryRun: false }],
    ];
    for (const [method, url, body] of calls) {
      const res = await req(stranger, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body).not.toContain('Asha');
    }
    for (const [method, url, body] of calls) {
      expect((await req(null, method, url, body)).statusCode, `${method} ${url}`).toBe(401);
    }
    expect(await guestCount(c.id)).toBe(1);
    expect((await req(partner, 'DELETE', `/celebrations/${c.id}/rsvps/${rsvpId}`)).statusCode).toBe(204);
  });

  it('writes share the per-user celebration write limit', async () => {
    const t2 = await createTestApp({ envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '3' } });
    try {
      const owner = await register(t2.app, 'Limited');
      const r2 = (method: Method, url: string, payload?: Json) =>
        t2.app.inject({
          method,
          url: `${API}${url}`,
          headers: bearer(owner),
          ...(payload ? { payload } : {}),
        });
      const created = await r2('POST', '/celebrations', { title: 'T', partnerNames: { a: 'A', b: 'B' } });
      const id = created.json().celebration.id;
      const codes: number[] = [];
      for (let i = 0; i < 3; i++) {
        codes.push(
          (await r2('POST', `/celebrations/${id}/guests/import`, { rows: [{ name: `G${i}` }], dryRun: true }))
            .statusCode,
        );
      }
      expect(codes).toEqual([200, 200, 429]);
      // reads are not counted
      expect((await r2('GET', `/celebrations/${id}/rsvps/stats`)).statusCode).toBe(200);
    } finally {
      await t2.close();
    }
  }, 120_000); // builds its own app
});

describe('POST /celebrations/:id/guests/import', () => {
  it('a dry run reports exactly what the real run then does; the real run creates source: import guests', async () => {
    const owner = await register(t.app, 'Importer');
    const c = await createCelebration(owner);
    const wedding = await addEvent(owner, c.id);
    const haldi = await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi Ceremony' });
    const existing = await addGuest(owner, c.id, { name: 'Asha Rao', phone: '+91 98765 43210' });
    const rows = [
      {
        name: 'Meera Nair',
        phone: 9988776655,
        email: 'MEERA@example.test',
        household: 'Nairs',
        partySizeMax: '3',
        events: ['WEDDING', ' haldi ceremony '],
        notes: 'cousin',
      },
      { name: 'asha  rao', phone: '098765 43210' }, // duplicate of an existing guest
      { name: 'Meera  NAIR', email: 'meera@example.test' }, // duplicate of row 0
      { name: 'Dev', events: ['Sangeet'] }, // unknown event
      { name: '' }, // invalid
      { name: 'Bad Email', email: 'nope' },
      { name: 'Too Many', partySizeMax: 25 },
      { name: 'राहुल शर्मा', events: 'haldi; wedding', unknownColumn: 'ignored' },
      { name: 'No contact' },
      { name: 'No contact' }, // same name but no phone or email: not a duplicate
    ];
    const dry = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows, dryRun: true });
    expect(dry.statusCode).toBe(200);
    const expected = {
      created: 4,
      skipped: [
        { row: 3, reason: 'Unknown event: Sangeet' },
        { row: 4, reason: 'Name is missing' },
        { row: 5, reason: 'Email is not a valid address' },
        { row: 6, reason: 'Party size must be a whole number from 1 to 20' },
      ],
      duplicates: [
        { row: 1, guestId: existing.id, duplicateOfRow: null },
        { row: 2, guestId: null, duplicateOfRow: 0 },
      ],
    };
    expect(dry.json()).toEqual({ dryRun: true, ...expected });
    expect(await guestCount(c.id)).toBe(1); // nothing written

    const real = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows, dryRun: false });
    expect(real.statusCode).toBe(200);
    expect(real.json()).toEqual({ dryRun: false, ...expected });
    expect(await guestCount(c.id)).toBe(5);
    const meera = await t.db.guests.findOne({ celebrationId: new ObjectId(c.id), name: 'Meera Nair' });
    expect(meera).toMatchObject({
      phone: '9988776655',
      email: 'meera@example.test',
      household: 'Nairs',
      partySizeMax: 3,
      notes: 'cousin',
      source: 'import',
      version: 1,
    });
    expect(meera?.eventIds.map((e) => e.toHexString())).toEqual([wedding.id, haldi.id]);
    const rahul = await t.db.guests.findOne({ celebrationId: new ObjectId(c.id), name: 'राहुल शर्मा' });
    expect(rahul?.eventIds.map((e) => e.toHexString())).toEqual([haldi.id, wedding.id]);
    expect(rahul).not.toHaveProperty('unknownColumn');

    // importing the same file again: everything with a contact is now a duplicate
    const again = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, {
      rows: rows.slice(0, 3),
      dryRun: false,
    });
    expect(again.json().created).toBe(0);
    expect(again.json().duplicates.map((d: Json) => d.row)).toEqual([0, 1, 2]);
  });

  it(`at most 500 rows per call, and the ${MAX_GUESTS_PER_CELEBRATION}-guest cap applies`, async () => {
    const owner = await register(t.app, 'BigImport');
    const c = await createCelebration(owner);
    const tooMany = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, {
      rows: Array.from({ length: 501 }, (_, i) => ({ name: `G${i}` })),
      dryRun: true,
    });
    expect(tooMany.statusCode).toBe(400);
    expect(
      (await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows: [], dryRun: true }))
        .statusCode,
    ).toBe(400);
    expect(
      (await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows: [{ name: 'A' }] })).statusCode,
    ).toBe(400);

    const ok = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, {
      rows: Array.from({ length: 500 }, (_, i) => ({
        name: `G${i}`,
        phone: `90000${String(i).padStart(5, '0')}`,
      })),
      dryRun: false,
    });
    expect(ok.json().created).toBe(500);

    const now = new Date();
    await t.db.guests.insertMany(
      Array.from({ length: MAX_GUESTS_PER_CELEBRATION - 500 - 2 }, (_, i) => ({
        _id: new ObjectId(),
        celebrationId: new ObjectId(c.id),
        name: `Filler ${i}`,
        phone: null,
        email: null,
        household: null,
        partySizeMax: 1,
        eventIds: [],
        openedAt: null,
        lastOpenedAt: null,
        openCount: 0,
        source: 'manual',
        notes: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })),
    );
    const rows = [{ name: 'X1' }, { name: 'X2' }, { name: 'X3' }, { name: 'X4' }];
    const dry = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows, dryRun: true });
    expect(dry.json()).toEqual({
      dryRun: true,
      created: 2,
      skipped: [
        { row: 2, reason: 'Over the limit of 2,000 guests' },
        { row: 3, reason: 'Over the limit of 2,000 guests' },
      ],
      duplicates: [],
    });
    const real = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, { rows, dryRun: false });
    expect(real.json().created).toBe(2);
    expect(await guestCount(c.id)).toBe(MAX_GUESTS_PER_CELEBRATION);
    // a full site takes no more
    const full = await req(owner, 'POST', `/celebrations/${c.id}/guests/import`, {
      rows: [{ name: 'Y' }],
      dryRun: false,
    });
    expect(full.json()).toMatchObject({ created: 0, skipped: [{ row: 0 }] });
  }, 60_000);
});

describe('GET /celebrations/:id/rsvps/export.csv', () => {
  it('is UTF-8 with a BOM, RFC 4180 quoted, guarded against formulas, and an attachment', async () => {
    const { owner, c, wedding, haldi } = await site('Csv');
    const tricky = await addGuest(owner, c.id, {
      name: '=HYPERLINK("http://evil.example","x")',
      household: 'Rao, "the elders"',
      phone: '+91 98765 43210',
      email: 'tricky@example.test',
      notes: 'never exported',
      eventIds: [wedding.id],
    });
    await addGuest(owner, c.id, { name: 'राहुल शर्मा', household: '-minus', eventIds: [haldi.id] });
    await req(owner, 'PUT', `/celebrations/${c.id}/guests/${tricky.id}/rsvps/${wedding.id}`, {
      status: 'attending',
      partySize: 1,
      message: '@all Line one\nline two',
      dietary: '-2 spicy',
      giftIntent: 'physical',
    });

    const res = await req(owner, 'GET', `/celebrations/${c.id}/rsvps/export.csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${c.slug}-rsvps.csv"`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const raw = res.rawPayload.toString('utf8');
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    const text = raw.slice(1);
    expect(text.endsWith('\r\n')).toBe(true);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'Guest,Household,Phone,Email,Added by,Possible duplicate of,Event,Reply,Guests,Gift,Message,Dietary needs,Replied via,Replied at',
    );
    // the tricky guest: only the wedding (invited), every dangerous cell prefixed, quotes doubled
    expect(text).toContain(
      `"'=HYPERLINK(""http://evil.example"",""x"")","Rao, ""the elders""",'+91 98765 43210,tricky@example.test,Added by you,,The wedding,Attending,1,A gift from the registry,"'@all Line one\nline two",'-2 spicy,Personal link,`,
    );
    expect(text).toContain("राहुल शर्मा,'-minus,,,Added by you,,Haldi,No reply,,,,,,");
    expect(text).not.toContain('never exported');
    // two data rows: one per guest per invited event
    // header, then one row per guest per invited event (the quoted message keeps its bare LF)
    expect(lines.filter((l) => l.length > 0)).toHaveLength(3);
  });

  it('csvCell and toCsv follow the rules', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('x\ry')).toBe('"x\ry"');
    for (const s of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])
      expect(csvCell(s).replace(/^"/, '')).toMatch(/^'/);
    expect(csvCell('a=b')).toBe('a=b');
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('3');
    expect(toCsv(['a'], [['1']])).toBe('﻿a\r\n1\r\n');
  });
});

describe('cascades and export', () => {
  it('deleting a guest removes their answers; deleting an event removes its answers', async () => {
    const { owner, c, wedding, haldi } = await site('Cascade');
    const g1 = await addGuest(owner, c.id, { name: 'G1' });
    const g2 = await addGuest(owner, c.id, { name: 'G2' });
    for (const g of [g1, g2]) {
      for (const e of [wedding, haldi]) {
        await req(owner, 'PUT', `/celebrations/${c.id}/guests/${g.id}/rsvps/${e.id}`, {
          status: 'maybe',
          partySize: 1,
        });
      }
    }
    expect(await rsvpCount(c.id)).toBe(4);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g1.id}`)).statusCode).toBe(204);
    expect(await t.db.rsvps.countDocuments({ guestId: new ObjectId(g1.id) })).toBe(0);
    expect(await rsvpCount(c.id)).toBe(2);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${haldi.id}`)).statusCode).toBe(204);
    expect(await t.db.rsvps.countDocuments({ eventId: new ObjectId(haldi.id) })).toBe(0);
    expect(await rsvpCount(c.id)).toBe(1);
    const stats = await req(owner, 'GET', `/celebrations/${c.id}/rsvps/stats`);
    expect(stats.json().events.map((e: Json) => e.eventId)).toEqual([wedding.id]);
  });

  it('deleting the celebration deletes its answers', async () => {
    const { owner, c } = await site('CDel');
    await publicReply(c.slug);
    expect(await rsvpCount(c.id)).toBe(1);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    expect(await rsvpCount(c.id)).toBe(0);
    expect(await guestCount(c.id)).toBe(0);
  });

  it("DELETE /me deletes the answers of my celebrations; my partner's stay", async () => {
    const owner = await register(t.app, 'RLeaver', 'leaving-password-1');
    const partner = await register(t.app, 'RStayer');
    await pair(t.app, owner, partner);
    const mine = await createCelebration(owner);
    const myEvent = await addEvent(owner, mine.id);
    const myGuest = await addGuest(owner, mine.id);
    await req(owner, 'PUT', `/celebrations/${mine.id}/guests/${myGuest.id}/rsvps/${myEvent.id}`, {
      status: 'maybe',
      partySize: 1,
    });
    const theirs = await createCelebration(partner, { title: 'T', partnerNames: { a: 'T', b: 'U' } });
    const theirEvent = await addEvent(partner, theirs.id);
    const theirGuest = await addGuest(partner, theirs.id);
    await req(partner, 'PUT', `/celebrations/${theirs.id}/guests/${theirGuest.id}/rsvps/${theirEvent.id}`, {
      status: 'maybe',
      partySize: 1,
    });
    expect((await req(owner, 'DELETE', '/me', { password: 'leaving-password-1' })).statusCode).toBe(204);
    expect(await rsvpCount(mine.id)).toBe(0);
    expect(await rsvpCount(theirs.id)).toBe(1);
  });

  it('GET /me/export includes every answer of my celebrations, without token hashes', async () => {
    const { owner, c, wedding } = await site('RExport');
    const reply = await publicReply(c.slug, { responses: [attending('wedding', 2, { message: 'Yay' })] });
    const token = reply.json().responseToken;
    const res = await req(owner, 'GET', '/me/export');
    expect(res.statusCode).toBe(200);
    const [entry] = res.json().celebrations;
    expect(entry.rsvps).toEqual([
      expect.objectContaining({
        eventId: wedding.id,
        status: 'attending',
        partySize: 2,
        message: 'Yay',
        via: 'public',
      }),
    ]);
    expect(entry.guests[0]).toMatchObject({ source: 'public_rsvp' });
    expect(res.body).not.toContain(token);
    expect(res.body).not.toContain(sha256Hex(token));
    expect(res.body).not.toContain('responseTokenHash');
  });
});

describe('storage rules', () => {
  it('the rsvps validator has no enums and no additionalProperties; the indexes are in place', async () => {
    const json = JSON.stringify(VALIDATORS.rsvps);
    expect(json).not.toContain('"enum"');
    expect(json).not.toContain('additionalProperties');
    expect(JSON.stringify(VALIDATORS.guests)).not.toContain('"enum"');
    const rsvpIndexes = await t.db.rsvps.indexes();
    expect(rsvpIndexes.find((i) => i.name === 'eventId_guestId_unique')).toMatchObject({
      key: { eventId: 1, guestId: 1 },
      unique: true,
    });
    expect(rsvpIndexes.find((i) => i.name === 'celebrationId_eventId')).toBeTruthy();
    const guestIndexes = await t.db.guests.indexes();
    expect(guestIndexes.find((i) => i.name === 'responseTokenHash_unique')).toMatchObject({
      unique: true,
      sparse: true,
    });
    // a later status or field passes the validator as it is
    await t.db.rsvps.insertOne({
      _id: new ObjectId(),
      celebrationId: new ObjectId(),
      eventId: new ObjectId(),
      guestId: new ObjectId(),
      status: 'waitlisted' as never,
      partySize: 1,
      giftIntent: 'undecided',
      message: null,
      dietary: null,
      via: 'kiosk' as never,
      respondedAt: new Date(),
      updatedAt: new Date(),
      version: 1,
      ...{ tableNumber: 4 },
    });
  });
});
