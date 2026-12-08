import type { FastifyRequest } from 'fastify';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALIDATORS } from '../src/db/validators.js';
import { clientIp } from '../src/lib/client-ip.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { MAX_GUESTS_PER_CELEBRATION } from '../src/modules/celebrations/guest-schemas.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;
const SITE = 'https://invites.example.test';

beforeAll(async () => {
  t = await createTestApp({
    envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000', PUBLIC_SITE_URL: `${SITE}/` },
  });
});
afterAll(async () => {
  await t.close();
});

type Json = Record<string, unknown>;

const req = (
  s: Session | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
) =>
  t.app.inject({
    method,
    url: `${API}${url}`,
    ...(s ? { headers: bearer(s) } : {}),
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
    startsAt: '2026-12-20T18:30:00+05:30',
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

async function makeLink(s: Session, id: string, guestId: string): Promise<{ url: string; token: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/guests/${guestId}/link`, {});
  if (res.statusCode !== 201) throw new Error(`link failed: ${res.statusCode} ${res.body}`);
  return res.json();
}

/** A published celebration with personal links on and one event. */
async function liveSite(prefix: string) {
  const owner = await register(t.app, `${prefix}Owner`);
  const c = await createCelebration(owner);
  const wedding = await addEvent(owner, c.id);
  expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
  const on = await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true });
  expect(on.statusCode).toBe(200);
  return { owner, c, wedding };
}

const open = (token: string) => t.app.inject({ method: 'GET', url: `${API}/public/i/${token}` });

describe('guests CRUD and validation', () => {
  it('creates a guest with defaults, lists by name and pages with a cursor', async () => {
    const owner = await register(t.app, 'Host');
    const c = await createCelebration(owner);
    const res = await req(owner, 'POST', `/celebrations/${c.id}/guests`, {
      name: 'Zoya Khan',
      phone: '+91 98765 43210',
      email: 'Zoya@Example.test',
    });
    expect(res.statusCode).toBe(201);
    const g = res.json().guest;
    expect(g).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      celebrationId: c.id,
      name: 'Zoya Khan',
      phone: '+91 98765 43210',
      email: 'zoya@example.test',
      household: null,
      partySizeMax: 1,
      eventIds: [],
      hasLink: false,
      linkCreatedAt: null,
      openedAt: null,
      lastOpenedAt: null,
      openCount: 0,
      source: 'manual',
      notes: null,
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    await addGuest(owner, c.id, { name: 'asha', household: 'The Rao family', partySizeMax: 4 });
    await addGuest(owner, c.id, { name: 'Bela' });
    await addGuest(owner, c.id, { name: 'Asha' });

    const all = await req(owner, 'GET', `/celebrations/${c.id}/guests`);
    expect(all.statusCode).toBe(200);
    const names = all.json().items.map((x: Json) => x.name);
    expect(names.slice(2)).toEqual(['Bela', 'Zoya Khan']);
    expect(names.slice(0, 2).map((n: string) => n.toLowerCase())).toEqual(['asha', 'asha']);
    expect(all.json().nextCursor).toBeNull();

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/celebrations/${c.id}/guests?limit=1${cursor ? `&cursor=${cursor}` : ''}`;
      const page = await req(owner, 'GET', url);
      expect(page.statusCode).toBe(200);
      expect(page.json().items).toHaveLength(1);
      seen.push(page.json().items[0].id);
      cursor = page.json().nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.json().items.map((x: Json) => x.id));

    const search = await req(owner, 'GET', `/celebrations/${c.id}/guests?q=rao`);
    expect(search.json().items.map((x: Json) => x.name)).toEqual(['asha']);
    expect((await req(owner, 'GET', `/celebrations/${c.id}/guests?cursor=nope`)).statusCode).toBe(400);
    expect((await req(owner, 'GET', `/celebrations/${c.id}/guests?limit=201`)).statusCode).toBe(400);
  });

  it('rejects bad bodies with 400', async () => {
    const owner = await register(t.app, 'Strict');
    const c = await createCelebration(owner);
    const other = await createCelebration(owner, { title: 'Other', partnerNames: { a: 'X', b: 'Y' } });
    const otherEvent = await addEvent(owner, other.id);
    const e = await addEvent(owner, c.id);
    const bad: Json[] = [
      {},
      { name: '' },
      { name: 'x'.repeat(121) },
      { name: 'A', phone: '1'.repeat(31) },
      { name: 'A', email: 'not-an-email' },
      { name: 'A', household: 'h'.repeat(121) },
      { name: 'A', partySizeMax: 0 },
      { name: 'A', partySizeMax: 21 },
      { name: 'A', notes: 'n'.repeat(1001) },
      { name: 'A', eventIds: ['nope'] },
      { name: 'A', eventIds: [otherEvent.id] },
      { name: 'A', eventIds: [e.id, e.id] },
      { name: 'A', source: 'import' },
      { name: 'A', inviteTokenHash: 'x' },
    ];
    for (const body of bad) {
      const res = await req(owner, 'POST', `/celebrations/${c.id}/guests`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    const ok = await addGuest(owner, c.id, { email: '', phone: '  ', eventIds: [e.id], partySizeMax: 20 });
    expect(ok).toMatchObject({ email: null, phone: null, eventIds: [e.id], partySizeMax: 20 });
  });

  it('PATCH changes fields, clears with null, bumps version and enforces expectedVersion', async () => {
    const owner = await register(t.app, 'Editor');
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    const g = await addGuest(owner, c.id, { notes: 'vegetarian', phone: '123' });
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}/guests/${g.id}`, {
      name: 'Asha R.',
      notes: null,
      eventIds: [e.id],
      expectedVersion: 1,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().guest).toMatchObject({
      name: 'Asha R.',
      notes: null,
      phone: '123',
      eventIds: [e.id],
      version: 2,
    });
    const stale = await req(owner, 'PATCH', `/celebrations/${c.id}/guests/${g.id}`, {
      name: 'Late',
      expectedVersion: 1,
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('version_conflict');
    expect(stale.json().error.details.guest).toMatchObject({ name: 'Asha R.', version: 2 });
    // without expectedVersion it applies on the latest state
    const blind = await req(owner, 'PATCH', `/celebrations/${c.id}/guests/${g.id}`, { partySizeMax: 3 });
    expect(blind.json().guest).toMatchObject({ partySizeMax: 3, version: 3 });
    expect(
      (
        await req(owner, 'PATCH', `/celebrations/${c.id}/guests/${new ObjectId().toHexString()}`, {
          name: 'X',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('DELETE removes a guest; deleting an event takes it out of guests', async () => {
    const owner = await register(t.app, 'Remover');
    const c = await createCelebration(owner);
    const haldi = await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi' });
    const wedding = await addEvent(owner, c.id);
    const g = await addGuest(owner, c.id, { eventIds: [haldi.id, wedding.id] });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${haldi.id}`)).statusCode).toBe(204);
    const list = await req(owner, 'GET', `/celebrations/${c.id}/guests`);
    expect(list.json().items[0].eventIds).toEqual([wedding.id]);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(204);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(404);
    expect((await req(owner, 'GET', `/celebrations/${c.id}/guests`)).json().items).toEqual([]);
  });

  it(`at most ${MAX_GUESTS_PER_CELEBRATION} guests per celebration (409 limit_reached)`, async () => {
    const owner = await register(t.app, 'Crowd');
    const c = await createCelebration(owner);
    const now = new Date();
    const celebrationId = new ObjectId(c.id);
    await t.db.guests.insertMany(
      Array.from({ length: MAX_GUESTS_PER_CELEBRATION - 1 }, (_, i) => ({
        _id: new ObjectId(),
        celebrationId,
        name: `Guest ${i}`,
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
        updatedBy: new ObjectId(owner.user.id),
        createdAt: now,
        updatedAt: now,
      })),
    );
    await addGuest(owner, c.id, { name: 'Last one' });
    const res = await req(owner, 'POST', `/celebrations/${c.id}/guests`, { name: 'One too many' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('limit_reached');
  });
});

describe('access rule', () => {
  it('the active-couple partner manages guests and links; a stranger gets 404 everywhere', async () => {
    const owner = await register(t.app, 'GOwner');
    const partner = await register(t.app, 'GPartner');
    await pair(t.app, owner, partner);
    const stranger = await register(t.app, 'GStranger');
    const c = await createCelebration(owner);

    const g = await addGuest(partner, c.id, { name: 'Added by partner' });
    expect((await req(partner, 'GET', `/celebrations/${c.id}/guests`)).json().items).toHaveLength(1);
    expect(
      (await req(partner, 'PATCH', `/celebrations/${c.id}/guests/${g.id}`, { name: 'Renamed' })).statusCode,
    ).toBe(200);
    expect((await makeLink(partner, c.id, g.id)).token).toHaveLength(32);
    expect((await req(partner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}/link`)).statusCode).toBe(204);

    const base = `/celebrations/${c.id}/guests`;
    const calls: [Parameters<typeof req>[1], string, Json?][] = [
      ['GET', base],
      ['POST', base, { name: 'X' }],
      ['PATCH', `${base}/${g.id}`, { name: 'X' }],
      ['DELETE', `${base}/${g.id}`],
      ['POST', `${base}/${g.id}/link`, {}],
      ['DELETE', `${base}/${g.id}/link`],
    ];
    for (const [method, url, body] of calls) {
      const res = await req(stranger, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    for (const [method, url, body] of calls) {
      expect((await req(null, method, url, body)).statusCode, `${method} ${url}`).toBe(401);
    }
    expect((await req(partner, 'DELETE', `${base}/${g.id}`)).statusCode).toBe(204);
  });

  it('a guest of another celebration is 404', async () => {
    const owner = await register(t.app, 'TwoSites');
    const a = await createCelebration(owner);
    const b = await createCelebration(owner, { title: 'B', partnerNames: { a: 'B', b: 'C' } });
    const g = await addGuest(owner, a.id);
    expect(
      (await req(owner, 'PATCH', `/celebrations/${b.id}/guests/${g.id}`, { name: 'X' })).statusCode,
    ).toBe(404);
    expect((await req(owner, 'POST', `/celebrations/${b.id}/guests/${g.id}/link`, {})).statusCode).toBe(404);
  });
});

describe('personal links', () => {
  it('creates a link on PUBLIC_SITE_URL whose token opens the personal page', async () => {
    const { owner, c } = await liveSite('Link');
    const g = await addGuest(owner, c.id, {
      name: 'Kavya',
      household: 'The Iyer family',
      partySizeMax: 3,
      phone: '999',
      email: 'kavya@example.test',
      notes: 'private note',
    });
    await addGuest(owner, c.id, { name: 'Someone Else' });
    const { url, token } = await makeLink(owner, c.id, g.id);
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(url).toBe(`${SITE}/i/${token}`);

    // only the hash is stored, and the owner's view never carries either
    const stored = await t.db.guests.findOne({ _id: new ObjectId(g.id) });
    expect(stored?.inviteTokenHash).toBe(sha256Hex(token));
    const list = await req(owner, 'GET', `/celebrations/${c.id}/guests`);
    expect(list.body).not.toContain(token);
    expect(list.body).not.toContain(sha256Hex(token));
    const mine = list.json().items.find((x: Json) => x.id === g.id);
    expect(mine).toMatchObject({ hasLink: true, linkCreatedAt: expect.any(String) });
    expect(mine).not.toHaveProperty('inviteTokenHash');

    const res = await open(token);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    // stage 5 adds the guest's own answers
    // stage 10 adds the cover, gallery and album links
    expect(Object.keys(body).sort()).toEqual([
      'albumLinks',
      'celebration',
      'cover',
      'events',
      'gallery',
      'guest',
      'responses',
    ]);
    expect(body.responses).toEqual([]);
    expect(body.guest).toEqual({ name: 'Kavya', household: 'The Iyer family', partySizeMax: 3 });
    expect(body.celebration).toMatchObject({ slug: c.slug, title: 'Mira & Arjun' });
    expect(body.celebration).not.toHaveProperty('id');
    expect(body.events.map((e: Json) => e.slug)).toEqual(['wedding']);
    for (const secret of ['999', 'kavya@example.test', 'private note', 'Someone Else', g.id, owner.user.id]) {
      expect(res.body).not.toContain(secret);
    }
  });

  it('records opens: openedAt once, lastOpenedAt and openCount every time', async () => {
    const { owner, c } = await liveSite('Opens');
    const g = await addGuest(owner, c.id);
    const { token } = await makeLink(owner, c.id, g.id);
    expect((await open(token)).statusCode).toBe(200);
    const first = (await req(owner, 'GET', `/celebrations/${c.id}/guests`)).json().items[0];
    expect(first.openCount).toBe(1);
    expect(first.openedAt).toBe(first.lastOpenedAt);
    expect(first.version).toBe(1); // an open is not an edit

    t.clock.advance(60_000);
    expect((await open(token)).statusCode).toBe(200);
    expect((await open(token)).statusCode).toBe(200);
    const later = (await req(owner, 'GET', `/celebrations/${c.id}/guests`)).json().items[0];
    expect(later.openCount).toBe(3);
    expect(later.openedAt).toBe(first.openedAt);
    expect(new Date(later.lastOpenedAt).getTime()).toBeGreaterThan(new Date(first.openedAt).getTime());
    expect(later.version).toBe(1);
  });

  it('a new link replaces the old one; removing the link makes it 404', async () => {
    const { owner, c } = await liveSite('Rotate');
    const g = await addGuest(owner, c.id);
    const first = await makeLink(owner, c.id, g.id);
    const second = await makeLink(owner, c.id, g.id);
    expect(second.token).not.toBe(first.token);
    expect((await open(first.token)).statusCode).toBe(404);
    expect((await open(second.token)).statusCode).toBe(200);

    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}/link`)).statusCode).toBe(204);
    expect((await open(second.token)).statusCode).toBe(404);
    const stored = await t.db.guests.findOne({ _id: new ObjectId(g.id) });
    expect(stored).not.toHaveProperty('inviteTokenHash');
    expect(stored).not.toHaveProperty('inviteTokenCreatedAt');
    const listed = (await req(owner, 'GET', `/celebrations/${c.id}/guests`)).json().items[0];
    expect(listed).toMatchObject({ hasLink: false, linkCreatedAt: null });
    // two guests without links do not clash on the sparse unique index
    await addGuest(owner, c.id, { name: 'No link either' });
  });

  it('is 404 when personal links are off, the site is unpublished or archived, or the guest is deleted', async () => {
    const { owner, c } = await liveSite('Gates');
    const g = await addGuest(owner, c.id);
    const { token } = await makeLink(owner, c.id, g.id);
    expect((await open(token)).statusCode).toBe(200);

    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: false });
    const off = await open(token);
    expect(off.statusCode).toBe(404);
    expect(off.json().error.code).toBe('not_found');
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true });
    expect((await open(token)).statusCode).toBe(200); // works again when turned back on

    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await open(token)).statusCode).toBe(404);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect((await open(token)).statusCode).toBe(200);

    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $set: { status: 'archived' } });
    expect((await open(token)).statusCode).toBe(404);
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $set: { status: 'published' } });

    const before = (await t.db.guests.findOne({ _id: new ObjectId(g.id) }))!.openCount;
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: false });
    await open(token);
    expect((await t.db.guests.findOne({ _id: new ObjectId(g.id) }))!.openCount).toBe(before); // 404s record nothing
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true });

    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(204);
    expect((await open(token)).statusCode).toBe(404);
    // unknown and malformed tokens
    expect((await open('A'.repeat(32))).statusCode).toBe(404);
    expect((await open('short')).statusCode).toBe(404);
    expect((await open(`${'A'.repeat(31)}!`)).statusCode).toBe(404);
  });

  it("shows only the guest's events; an empty list means every event", async () => {
    const { owner, c, wedding } = await liveSite('Filter');
    const haldi = await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi' });
    const reception = await addEvent(owner, c.id, { kind: 'reception', title: 'Reception' });
    const some = await addGuest(owner, c.id, { name: 'Some', eventIds: [reception.id, haldi.id] });
    const all = await addGuest(owner, c.id, { name: 'All' });
    const someLink = await makeLink(owner, c.id, some.id);
    const allLink = await makeLink(owner, c.id, all.id);
    expect((await open(someLink.token)).json().events.map((e: Json) => e.slug)).toEqual([
      'haldi',
      'reception',
    ]);
    expect((await open(allLink.token)).json().events.map((e: Json) => e.slug)).toEqual([
      wedding.slug,
      'haldi',
      'reception',
    ]);
    const publicPage = await t.app.inject({ method: 'GET', url: `${API}/public/c/${c.slug}` });
    expect((await open(allLink.token)).json().events).toEqual(publicPage.json().events);
  });
});

describe('cascade and export', () => {
  it('deleting the celebration deletes its guests (and their links)', async () => {
    const { owner, c } = await liveSite('Cascade');
    const g = await addGuest(owner, c.id);
    const { token } = await makeLink(owner, c.id, g.id);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect((await open(token)).statusCode).toBe(404);
  });

  it("DELETE /me deletes the guests of my celebrations; my partner's stay", async () => {
    const owner = await register(t.app, 'GLeaver', 'leaving-password-1');
    const partner = await register(t.app, 'GStayer');
    await pair(t.app, owner, partner);
    const mine = await createCelebration(owner);
    await addGuest(owner, mine.id);
    const theirs = await createCelebration(partner, { title: 'T', partnerNames: { a: 'T', b: 'U' } });
    await addGuest(partner, theirs.id);
    expect((await req(owner, 'DELETE', '/me', { password: 'leaving-password-1' })).statusCode).toBe(204);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(mine.id) })).toBe(0);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(theirs.id) })).toBe(1);
  });

  it('GET /me/export includes the guest list of each celebration I own, without tokens', async () => {
    const owner = await register(t.app, 'GExport');
    const c = await createCelebration(owner);
    const g = await addGuest(owner, c.id, { phone: '555' });
    const { token } = await makeLink(owner, c.id, g.id);
    const res = await req(owner, 'GET', '/me/export');
    expect(res.statusCode).toBe(200);
    const [entry] = res.json().celebrations;
    expect(entry.guests).toHaveLength(1);
    expect(entry.guests[0]).toMatchObject({ id: g.id, phone: '555', hasLink: true });
    expect(res.body).not.toContain(token);
    expect(res.body).not.toContain(sha256Hex(token));
  });
});

describe('reserved event slugs', () => {
  it('an explicit reserved slug is 400; a derived one gets a suffix', async () => {
    const owner = await register(t.app, 'Reserved');
    const c = await createCelebration(owner);
    for (const slug of ['registry', 'gifts', 'rsvp', 'embed', 'photos', 'gallery', 'guests', 'admin']) {
      const res = await req(owner, 'POST', `/celebrations/${c.id}/events`, {
        kind: 'custom',
        title: 'X',
        startsAt: '2026-12-20T10:00:00Z',
        slug,
      });
      expect(res.statusCode, slug).toBe(400);
      expect(res.json().error).toMatchObject({
        code: 'validation_failed',
        details: [{ path: '/slug', message: 'reserved address' }],
      });
    }
    const e = await addEvent(owner, c.id, { kind: 'gifts', title: 'Gift opening' });
    expect(e.slug).toBe('gifts-2');
    const renamed = await req(owner, 'PATCH', `/celebrations/${c.id}/events/${e.id}`, { slug: 'rsvp' });
    expect(renamed.statusCode).toBe(400);
  });

  it('stage 10: photos and embed (the website’s /{slug}/photos and /{slug}/embed) are never event slugs', async () => {
    const owner = await register(t.app, 'ReservedWeb');
    const c = await createCelebration(owner);
    // derived from the kind: numbered instead
    const photos = await addEvent(owner, c.id, { kind: 'photos', title: 'Photo walk' });
    const embed = await addEvent(owner, c.id, { kind: 'embed', title: 'Embed' });
    expect([photos.slug, embed.slug]).toEqual(['photos-2', 'embed-2']);
    for (const slug of ['photos', 'embed']) {
      // explicit on create and on PATCH: the reserved-address error
      const created = await req(owner, 'POST', `/celebrations/${c.id}/events`, {
        kind: 'custom',
        title: 'X',
        startsAt: '2026-12-20T10:00:00Z',
        slug,
      });
      const renamed = await req(owner, 'PATCH', `/celebrations/${c.id}/events/${photos.id}`, { slug });
      for (const res of [created, renamed]) {
        expect(res.statusCode, slug).toBe(400);
        expect(res.json().error).toMatchObject({
          code: 'validation_failed',
          details: [{ path: '/slug', message: 'reserved address' }],
        });
      }
    }
  });
});

describe('storage rules', () => {
  it('the guests validator has no enums and no additionalProperties, and accepts later fields', async () => {
    const json = JSON.stringify(VALIDATORS.guests);
    expect(json).not.toContain('"enum"');
    expect(json).not.toContain('additionalProperties');
    const now = new Date();
    await t.db.guests.insertOne({
      _id: new ObjectId(),
      celebrationId: new ObjectId(),
      name: 'From a later stage',
      phone: null,
      email: null,
      household: null,
      partySizeMax: 2,
      eventIds: [],
      openedAt: null,
      lastOpenedAt: null,
      openCount: 0,
      source: 'public_rsvp',
      notes: null,
      version: 1,
      updatedBy: new ObjectId(),
      createdAt: now,
      updatedAt: now,
      ...{ rsvpToken: 'x', tags: ['family'] },
    });
  });
});

describe('client IP for rate limits', () => {
  const fakeReq = (headers: Record<string, string>) =>
    ({ headers, ip: '10.0.0.1' }) as unknown as FastifyRequest;
  const secret = 's'.repeat(40);

  it('trusts X-Risaina-Client-IP only with the right X-Risaina-Proxy secret', () => {
    const spoof = { 'x-risaina-client-ip': '203.0.113.9' };
    expect(clientIp(fakeReq(spoof), null)).toBe('10.0.0.1');
    expect(clientIp(fakeReq({ ...spoof, 'x-risaina-proxy': secret }), null)).toBe('10.0.0.1');
    expect(clientIp(fakeReq(spoof), secret)).toBe('10.0.0.1');
    expect(clientIp(fakeReq({ ...spoof, 'x-risaina-proxy': 'wrong' }), secret)).toBe('10.0.0.1');
    expect(clientIp(fakeReq({ ...spoof, 'x-risaina-proxy': secret }), secret)).toBe('203.0.113.9');
    expect(
      clientIp(fakeReq({ 'x-risaina-client-ip': '2001:db8::1', 'x-risaina-proxy': secret }), secret),
    ).toBe('2001:db8::1');
    expect(clientIp(fakeReq({ 'x-risaina-client-ip': 'not-an-ip', 'x-risaina-proxy': secret }), secret)).toBe(
      '10.0.0.1',
    );
  });

  it('a spoofed X-Risaina-Client-IP does not escape the per-IP limit; the proven one gets its own budget', async () => {
    const t2 = await createTestApp({
      envOverrides: { RATE_LIMIT_GLOBAL_MAX: '3', WEB_PROXY_SECRET: secret },
    });
    try {
      const hit = (headers: Record<string, string>) =>
        t2.app.inject({ method: 'GET', url: `${API}/celebrations`, headers });
      // spoofed: every request names a new IP, but without the secret they all count as one caller
      const spoofed = [];
      for (let i = 0; i < 4; i++) {
        spoofed.push(
          (await hit({ 'x-risaina-client-ip': `198.51.100.${i}`, 'x-risaina-proxy': 'guess' })).statusCode,
        );
      }
      expect(spoofed.slice(0, 3)).toEqual([401, 401, 401]);
      expect(spoofed[3]).toBe(429);
      // the website, proven by the secret: each visitor has their own budget
      for (let i = 0; i < 3; i++) {
        expect(
          (await hit({ 'x-risaina-client-ip': '192.0.2.7', 'x-risaina-proxy': secret })).statusCode,
        ).toBe(401);
      }
      expect((await hit({ 'x-risaina-client-ip': '192.0.2.7', 'x-risaina-proxy': secret })).statusCode).toBe(
        429,
      );
      expect((await hit({ 'x-risaina-client-ip': '192.0.2.8', 'x-risaina-proxy': secret })).statusCode).toBe(
        401,
      );
    } finally {
      await t2.close();
    }
  }, 120_000); // builds its own app

  it('without WEB_PROXY_SECRET the header is ignored entirely', async () => {
    const t3 = await createTestApp({ envOverrides: { RATE_LIMIT_GLOBAL_MAX: '2' } });
    try {
      const codes = [];
      for (let i = 0; i < 3; i++) {
        const res = await t3.app.inject({
          method: 'GET',
          url: `${API}/celebrations`,
          headers: { 'x-risaina-client-ip': `198.51.100.${i}`, 'x-risaina-proxy': 'anything' },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([401, 401, 429]);
      expect(t3.env.webProxySecret).toBeNull();
      expect(t3.env.publicSiteUrl).toBe('https://risaina.app');
    } finally {
      await t3.close();
    }
  }, 120_000); // builds its own app
});
