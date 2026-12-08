import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALIDATORS } from '../src/db/validators.js';
import {
  firstFree,
  isReservedCelebrationSlug,
  isValidSlug,
  slugFromKind,
  slugFromNames,
  slugify,
} from '../src/modules/celebrations/slugs.js';
import {
  CLASSIC_ACCENTS,
  CLASSIC_HEADING_STYLES,
  TEMPLATES,
  templateSettingsIssues,
} from '../src/modules/celebrations/templates.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000' } });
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

const names = (a: string, b: string) => ({ title: `${a} & ${b}`, partnerNames: { a, b } });

async function createCelebration(s: Session, body: Json = {}): Promise<Json & { id: string; slug: string }> {
  const res = await req(s, 'POST', '/celebrations', { ...names('Mira', 'Arjun'), ...body });
  if (res.statusCode !== 201) throw new Error(`create failed: ${res.statusCode} ${res.body}`);
  return res.json().celebration;
}

const wedding = { kind: 'wedding', title: 'The wedding', startsAt: '2026-12-20T18:30:00+05:30' };

async function addEvent(s: Session, celebrationId: string, body: Json = {}): Promise<Json & { id: string }> {
  const res = await req(s, 'POST', `/celebrations/${celebrationId}/events`, { ...wedding, ...body });
  if (res.statusCode !== 201) throw new Error(`event failed: ${res.statusCode} ${res.body}`);
  return res.json().event;
}

/** Each test makes its own users so pairing and unlinking never leak between tests. */
async function couple(prefix: string): Promise<{ owner: Session; partner: Session; coupleId: string }> {
  const owner = await register(t.app, `${prefix}Owner`);
  const partner = await register(t.app, `${prefix}Partner`);
  const coupleId = await pair(t.app, owner, partner);
  return { owner, partner, coupleId };
}

describe('slug helpers', () => {
  it('validates the pattern, including no double dash', () => {
    for (const ok of ['abc', 'aanya-kabir', 'a1-b2', '2026', 'a'.repeat(50)])
      expect(isValidSlug(ok), ok).toBe(true);
    for (const bad of ['ab', '-abc', 'abc-', 'a--b', 'Abc', 'a_b', 'a b', 'a'.repeat(51), 'zoë']) {
      expect(isValidSlug(bad), bad).toBe(false);
    }
  });

  it('derives addresses from names and kinds, with fallbacks', () => {
    expect(slugify('  Zoë  & Ánh ')).toBe('zoe-anh');
    expect(slugFromNames('Aanya', 'Kabir')).toBe('aanya-kabir');
    expect(slugFromNames('Mary Jane', "O'Neil")).toBe('mary-jane-o-neil');
    expect(slugFromNames('आन्या', 'कबीर')).toBe('celebration');
    expect(slugFromNames('A', 'आन्या')).toBe('celebration');
    expect(slugFromNames('A', 'B')).toBe('a-b');
    const long = slugFromNames('x'.repeat(60), 'y'.repeat(60));
    expect(long.length).toBeLessThanOrEqual(45);
    expect(isValidSlug(long)).toBe(true);
    expect(slugFromKind('haldi')).toBe('haldi');
    expect(slugFromKind('pre_wedding')).toBe('pre-wedding');
    expect(slugFromKind('x')).toBe('event');
  });

  it('finds the first free numbered variant, skipping reserved ones', () => {
    expect(firstFree('aanya-kabir', new Set())).toBe('aanya-kabir');
    expect(firstFree('aanya-kabir', new Set(['aanya-kabir']))).toBe('aanya-kabir-2');
    expect(firstFree('aanya-kabir', new Set(['aanya-kabir', 'aanya-kabir-2', 'aanya-kabir-4']))).toBe(
      'aanya-kabir-3',
    );
    expect(firstFree('admin', new Set(), isReservedCelebrationSlug)).toBe('admin-2');
    // stage 11: the website's design previews live at /templates/{id}
    expect(isReservedCelebrationSlug('templates')).toBe(true);
    const fifty = 'a'.repeat(50);
    const suggestion = firstFree(fifty, new Set([fifty]));
    expect(isValidSlug(suggestion)).toBe(true);
    expect(suggestion.endsWith('-2')).toBe(true);
  });
});

describe('celebrations CRUD', () => {
  it('creates a draft with defaults and a slug from the partner names, then lists and reads it', async () => {
    const owner = await register(t.app, 'Aanya');
    const res = await req(owner, 'POST', '/celebrations', {
      title: 'Aanya weds Kabir',
      partnerNames: { a: 'Aanya', b: 'Kabir' },
    });
    expect(res.statusCode).toBe(201);
    const c = res.json().celebration;
    expect(c).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      ownerUserId: owner.user.id,
      role: 'owner',
      slug: 'aanya-kabir',
      title: 'Aanya weds Kabir',
      partnerNames: { a: 'Aanya', b: 'Kabir' },
      story: null,
      status: 'draft',
      templateId: 'classic',
      templateSettings: {},
      personalLinks: false,
      presence: { enabled: false, message: null },
      gifts: { money: false, physical: false },
      upi: { upiId: null, payeeName: null, qrMediaId: null },
      contributorVisibility: 'anonymous',
      cover: null,
      timeZone: 'Asia/Kolkata',
      publishedAt: null,
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });

    // the same names again: numbered
    const second = await req(owner, 'POST', '/celebrations', {
      title: 'Reception',
      partnerNames: { a: 'Aanya', b: 'Kabir' },
      timeZone: 'europe/london',
      story: 'We met at a bus stop.',
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().celebration).toMatchObject({
      slug: 'aanya-kabir-2',
      timeZone: 'Europe/London',
      story: 'We met at a bus stop.',
    });

    const list = await req(owner, 'GET', '/celebrations');
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((x: Json) => x.slug)).toEqual(['aanya-kabir-2', 'aanya-kabir']); // newest first

    const detail = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual({ celebration: c, events: [] });
  });

  it('a taken or reserved slug is 409 slug_taken with a suggestion', async () => {
    const owner = await register(t.app, 'Slugger');
    await createCelebration(owner, { slug: 'riya-dev' });
    await createCelebration(owner, { slug: 'riya-dev-2' });
    const taken = await req(owner, 'POST', '/celebrations', { ...names('Riya', 'Dev'), slug: 'riya-dev' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toMatchObject({ code: 'slug_taken', details: { suggestion: 'riya-dev-3' } });

    // derived without a slug skips the taken ones too
    expect((await createCelebration(owner, names('Riya', 'Dev'))).slug).toBe('riya-dev-3');

    const reserved = await req(owner, 'POST', '/celebrations', { ...names('A', 'B'), slug: 'dashboard' });
    expect(reserved.statusCode).toBe(409);
    expect(reserved.json().error).toMatchObject({
      code: 'slug_taken',
      details: { suggestion: 'dashboard-2' },
    });

    // names that give a reserved word are numbered instead
    expect((await createCelebration(owner, { title: 'x', partnerNames: { a: 'Help', b: 'आ' } })).slug).toBe(
      'help-2',
    );
    // names with no Latin letters fall back to 'celebration'
    expect(
      (await createCelebration(owner, { title: 'x', partnerNames: { a: 'आन्या', b: 'कबीर' } })).slug,
    ).toMatch(/^celebration(-\d+)?$/);
  });

  it('GET /celebrations/slug-available answers free, taken, reserved and 400 for a bad pattern', async () => {
    const owner = await register(t.app, 'Checker');
    await createCelebration(owner, { slug: 'kiran-sam' });
    const ask = (slug: string) =>
      req(owner, 'GET', `/celebrations/slug-available?slug=${encodeURIComponent(slug)}`);
    expect((await ask('totally-free-slug')).json()).toEqual({ available: true });
    expect((await ask('kiran-sam')).json()).toEqual({ available: false, suggestion: 'kiran-sam-2' });
    expect((await ask('admin')).json()).toEqual({ available: false, suggestion: 'admin-2' });
    for (const bad of ['ab', 'a--b', 'Kiran', '-abc']) {
      const res = await ask(bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    expect((await req(null, 'GET', '/celebrations/slug-available?slug=abc')).statusCode).toBe(401);
  });

  it('rejects bodies that break the field rules with 400', async () => {
    const owner = await register(t.app, 'Validator');
    const bad: Json[] = [
      {},
      { title: 'x' },
      { ...names('A', 'B'), title: '' },
      { ...names('A', 'B'), title: 'x'.repeat(121) },
      { title: 'x', partnerNames: { a: 'x'.repeat(61), b: 'B' } },
      { title: 'x', partnerNames: { a: 'A' } },
      { ...names('A', 'B'), story: 'x'.repeat(4001) },
      { ...names('A', 'B'), timeZone: '+05:30' },
      { ...names('A', 'B'), timeZone: 'Mars/Olympus' },
      { ...names('A', 'B'), slug: 'a--b' },
      { ...names('A', 'B'), status: 'published' }, // not a create field
      { ...names('A', 'B'), templateId: 'royal-premium' }, // unknown template: 400, not 409
      { ...names('A', 'B'), templateSettings: {} }, // not a create field (PATCH sets it)
    ];
    for (const body of bad) {
      const res = await req(owner, 'POST', '/celebrations', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    expect((await req(null, 'POST', '/celebrations', names('A', 'B'))).statusCode).toBe(401);

    const c = await createCelebration(owner);
    const badPatch: Json[] = [
      { templateId: 'royal-premium' },
      { templateSettings: { 'bad key': 1 } },
      { templateSettings: { $where: 'x' } },
      { templateSettings: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } },
      { templateSettings: { big: 'x'.repeat(10_001) } },
      { presence: { message: 'x'.repeat(501) } },
      { gifts: { money: 'yes' } },
      { partnerNames: { c: 'C' } },
      { expectedVersion: 0 },
      { ownerUserId: owner.user.id },
    ];
    for (const body of badPatch) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await req(owner, 'GET', '/celebrations/not-an-id')).statusCode).toBe(400);
    expect((await req(owner, 'GET', `/celebrations/${new ObjectId().toHexString()}`)).statusCode).toBe(404);
  });

  it('PATCH merges nested objects, bumps version and enforces expectedVersion', async () => {
    const owner = await register(t.app, 'Patcher');
    const c = await createCelebration(owner);
    t.clock.advance(1000);
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      title: 'Mira & Arjun, forever',
      partnerNames: { b: 'Arjun K.' },
      story: '   ',
      personalLinks: true,
      presence: { enabled: true, message: 'Join us live' },
      gifts: { money: true },
      upi: { upiId: 'mira.arjun@okaxis' },
      timeZone: 'asia/dubai',
      templateId: 'classic',
      templateSettings: { palette: 'rose', sections: ['story', { id: 'events', on: true }], scale: 1.5 },
      expectedVersion: 1,
    });
    expect(res.statusCode).toBe(200);
    const v2 = res.json().celebration;
    expect(v2).toMatchObject({
      version: 2,
      title: 'Mira & Arjun, forever',
      partnerNames: { a: 'Mira', b: 'Arjun K.' },
      story: null,
      personalLinks: true,
      presence: { enabled: true, message: 'Join us live' },
      gifts: { money: true, physical: false },
      timeZone: 'Asia/Dubai',
      templateSettings: { palette: 'rose', sections: ['story', { id: 'events', on: true }], scale: 1.5 },
    });
    expect(v2.updatedAt).not.toBe(c.updatedAt);

    const partial = await req(owner, 'PATCH', `/celebrations/${c.id}`, { presence: { enabled: false } });
    expect(partial.json().celebration.presence).toEqual({ enabled: false, message: 'Join us live' });

    const stale = await req(owner, 'PATCH', `/celebrations/${c.id}`, { title: 'Late', expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('version_conflict');
    expect(stale.json().error.details.celebration).toMatchObject({ id: c.id, version: 3, title: v2.title });
  });

  it('changes the slug while a draft, refuses it while published, and checks it is free', async () => {
    const owner = await register(t.app, 'Mover');
    const other = await createCelebration(owner, { slug: 'already-mine' });
    const c = await createCelebration(owner, { slug: 'first-address' });
    const taken = await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: other.slug });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toMatchObject({
      code: 'slug_taken',
      details: { suggestion: 'already-mine-2' },
    });
    const reserved = await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'privacy' });
    expect(reserved.json().error.code).toBe('slug_taken');
    // its own slug is not "taken"
    expect((await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'first-address' })).statusCode).toBe(
      200,
    );
    const moved = await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'second-address' });
    expect(moved.json().celebration.slug).toBe('second-address');

    await addEvent(owner, c.id);
    expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
    const locked = await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'third-address' });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe('slug_locked');
    // other fields still change, and sending the same slug is fine
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'second-address', title: 'New' }))
        .statusCode,
    ).toBe(200);

    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await req(owner, 'PATCH', `/celebrations/${c.id}`, { slug: 'third-address' })).statusCode).toBe(
      200,
    );
  });

  it('publish needs an event, sets publishedAt once; unpublish goes back to draft', async () => {
    const owner = await register(t.app, 'Publisher');
    const c = await createCelebration(owner);
    const none = await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect(none.statusCode).toBe(422);
    expect(none.json().error.code).toBe('no_events');

    await addEvent(owner, c.id);
    const pub = await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect(pub.statusCode).toBe(200);
    const published = pub.json().celebration;
    expect(published).toMatchObject({ status: 'published', version: 2, publishedAt: expect.any(String) });

    // publishing again changes nothing
    expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).json().celebration).toEqual(published);

    t.clock.advance(60_000);
    const unpub = await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect(unpub.json().celebration).toMatchObject({
      status: 'draft',
      version: 3,
      publishedAt: published.publishedAt,
    });
    const again = await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect(again.json().celebration).toMatchObject({
      status: 'published',
      publishedAt: published.publishedAt,
    });
  });

  it('DELETE removes the celebration and its events', async () => {
    const owner = await register(t.app, 'Deleter');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi' });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    expect((await req(owner, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(404);
    expect(await t.db.celebrationEvents.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(404);
  });

  it('at most 20 celebrations per owner (409 limit_reached)', async () => {
    const owner = await register(t.app, 'Collector');
    for (let i = 0; i < 20; i++)
      await createCelebration(owner, { slug: `limit-${owner.user.id.slice(-6)}-${i}` });
    const res = await req(owner, 'POST', '/celebrations', names('One', 'More'));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('limit_reached');
  });
});

describe('events', () => {
  it('creates events with defaults and slugs from the kind, sorted by order', async () => {
    const owner = await register(t.app, 'Planner');
    const c = await createCelebration(owner);
    const res = await req(owner, 'POST', `/celebrations/${c.id}/events`, wedding);
    expect(res.statusCode).toBe(201);
    const first = res.json().event;
    expect(first).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      celebrationId: c.id,
      slug: 'wedding',
      kind: 'wedding',
      title: 'The wedding',
      description: null,
      startsAt: '2026-12-20T13:00:00.000Z',
      endsAt: null,
      venue: { name: null, address: null, mapUrl: null },
      schedule: [],
      dressCode: null,
      rsvpOpen: false,
      rsvpDeadline: null,
      invitation: { mode: 'template', mediaIds: [] },
      order: 0,
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });

    const haldi = await addEvent(owner, c.id, {
      kind: 'haldi',
      title: 'Haldi',
      startsAt: '2026-12-19T04:30:00Z',
      endsAt: '2026-12-19T07:30:00Z',
      description: 'Wear yellow',
      venue: { name: 'Courtyard', address: '12 Lake Road', mapUrl: 'https://maps.example.com/x' },
      schedule: [
        { time: '10:00', title: 'Welcome' },
        { time: '11:00', title: 'Haldi', note: 'Old clothes!' },
      ],
      dressCode: 'Yellow',
      rsvpOpen: true,
      rsvpDeadline: '2026-12-10T00:00:00Z',
    });
    expect(haldi).toMatchObject({
      slug: 'haldi',
      order: 1,
      venue: { name: 'Courtyard', address: '12 Lake Road', mapUrl: 'https://maps.example.com/x' },
      schedule: [
        { time: '10:00', title: 'Welcome', note: null },
        { time: '11:00', title: 'Haldi', note: 'Old clothes!' },
      ],
      rsvpOpen: true,
      rsvpDeadline: '2026-12-10T00:00:00.000Z',
    });
    const second = await addEvent(owner, c.id, { title: 'Second wedding' });
    expect(second).toMatchObject({ slug: 'wedding-2', order: 2 });

    const taken = await req(owner, 'POST', `/celebrations/${c.id}/events`, { ...wedding, slug: 'haldi' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toMatchObject({ code: 'slug_taken', details: { suggestion: 'haldi-2' } });
    // event slugs are per celebration: another celebration may reuse them
    const other = await createCelebration(owner);
    expect((await addEvent(owner, other.id)).slug).toBe('wedding');

    const detail = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(detail.json().events.map((e: Json) => e.slug)).toEqual(['wedding', 'haldi', 'wedding-2']);
  });

  it('sorts events with the same order by startsAt', async () => {
    const owner = await register(t.app, 'Sorter');
    const c = await createCelebration(owner);
    const late = await addEvent(owner, c.id, {
      startsAt: '2026-12-21T10:00:00Z',
      kind: 'reception',
      title: 'R',
    });
    const early = await addEvent(owner, c.id, {
      startsAt: '2026-12-18T10:00:00Z',
      kind: 'mehendi',
      title: 'M',
    });
    await t.db.celebrationEvents.updateMany({ celebrationId: new ObjectId(c.id) }, { $set: { order: 0 } });
    const detail = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(detail.json().events.map((e: Json) => e.id)).toEqual([early.id, late.id]);
  });

  it('rejects bad event bodies with 400', async () => {
    const owner = await register(t.app, 'EventValidator');
    const c = await createCelebration(owner);
    const bad: Json[] = [
      {},
      { kind: 'wedding', title: 'x' },
      { ...wedding, kind: 'Wedding Day' },
      { ...wedding, title: 'x'.repeat(121) },
      { ...wedding, startsAt: '2026-12-20T18:30:00' }, // no offset
      { ...wedding, startsAt: 'tomorrow' },
      { ...wedding, endsAt: '2026-12-20T12:00:00Z' }, // before startsAt (13:00Z)
      { ...wedding, description: 'x'.repeat(4001) },
      { ...wedding, venue: { name: 'x'.repeat(301) } },
      { ...wedding, venue: { address: 'x'.repeat(301) } },
      { ...wedding, venue: { mapUrl: 'http://maps.example.com' } },
      { ...wedding, venue: { mapUrl: `https://${'x'.repeat(2000)}` } },
      { ...wedding, venue: { city: 'Pune' } },
      { ...wedding, schedule: [{ time: '25:00', title: 'x' }] },
      { ...wedding, schedule: [{ time: '10:00' }] },
      { ...wedding, schedule: Array.from({ length: 31 }, () => ({ time: '10:00', title: 'x' })) },
      { ...wedding, dressCode: 'x'.repeat(301) },
      { ...wedding, slug: 'A' },
      { ...wedding, order: 3 },
    ];
    for (const body of bad) {
      const res = await req(owner, 'POST', `/celebrations/${c.id}/events`, body);
      expect(res.statusCode, JSON.stringify(body).slice(0, 120)).toBe(400);
    }
    const e = await addEvent(owner, c.id, { endsAt: '2026-12-20T15:00:00Z' });
    // checked on the event as it will be stored
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}/events/${e.id}`, {
      startsAt: '2026-12-21T00:00:00Z',
    });
    expect(res.statusCode).toBe(400);
  });

  it('PATCH merges the venue, replaces the schedule, checks slugs and versions', async () => {
    const owner = await register(t.app, 'EventPatcher');
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id, { venue: { name: 'Hall', address: 'Main St' } });
    await addEvent(owner, c.id, { kind: 'sangeet', title: 'Sangeet' });
    const url = `/celebrations/${c.id}/events/${e.id}`;
    const res = await req(owner, 'PATCH', url, {
      venue: { address: 'Lake Rd', mapUrl: 'https://maps.example.com/y' },
      schedule: [{ time: '19:00', title: 'Pheras', note: '' }],
      endsAt: '2026-12-20T20:00:00Z',
      description: 'The big day',
      expectedVersion: 1,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().event).toMatchObject({
      version: 2,
      venue: { name: 'Hall', address: 'Lake Rd', mapUrl: 'https://maps.example.com/y' },
      schedule: [{ time: '19:00', title: 'Pheras', note: null }],
      endsAt: '2026-12-20T20:00:00.000Z',
      description: 'The big day',
    });
    const cleared = await req(owner, 'PATCH', url, {
      endsAt: null,
      venue: { name: null },
      description: null,
    });
    expect(cleared.json().event).toMatchObject({
      endsAt: null,
      venue: { name: null, address: 'Lake Rd' },
      description: null,
    });

    const taken = await req(owner, 'PATCH', url, { slug: 'sangeet' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toMatchObject({ code: 'slug_taken', details: { suggestion: 'sangeet-2' } });
    expect((await req(owner, 'PATCH', url, { slug: 'big-day' })).json().event.slug).toBe('big-day');

    const stale = await req(owner, 'PATCH', url, { title: 'Late', expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('version_conflict');
    expect(stale.json().error.details.event).toMatchObject({ id: e.id, version: 4, slug: 'big-day' });

    expect(
      (
        await req(owner, 'PATCH', `/celebrations/${c.id}/events/${new ObjectId().toHexString()}`, {
          title: 'x',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('DELETE removes one event; an event of another celebration is 404', async () => {
    const owner = await register(t.app, 'EventDeleter');
    const c = await createCelebration(owner);
    const other = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    const foreign = await addEvent(owner, other.id);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${foreign.id}`)).statusCode).toBe(404);
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}/events/${foreign.id}`, { title: 'x' })).statusCode,
    ).toBe(404);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${e.id}`)).statusCode).toBe(204);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${e.id}`)).statusCode).toBe(404);
    expect(await t.db.celebrationEvents.countDocuments({ _id: new ObjectId(foreign.id) })).toBe(1);
  });

  it('PUT …/events/order rewrites the order; it needs every id exactly once', async () => {
    const owner = await register(t.app, 'Reorderer');
    const c = await createCelebration(owner);
    const a = await addEvent(owner, c.id, { kind: 'haldi', title: 'A' });
    const b = await addEvent(owner, c.id, { kind: 'sangeet', title: 'B' });
    const d = await addEvent(owner, c.id, { kind: 'wedding', title: 'D' });
    const url = `/celebrations/${c.id}/events/order`;
    const res = await req(owner, 'PUT', url, { ids: [d.id, a.id, b.id] });
    expect(res.statusCode).toBe(200);
    expect(res.json().events.map((e: Json) => [e.id, e.order, e.version])).toEqual([
      [d.id, 0, 1],
      [a.id, 1, 1],
      [b.id, 2, 1],
    ]);
    const detail = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(detail.json().events.map((e: Json) => e.id)).toEqual([d.id, a.id, b.id]);
    // a new event goes last
    expect((await addEvent(owner, c.id, { kind: 'reception', title: 'E' })).order).toBe(3);
    const all = (await req(owner, 'GET', `/celebrations/${c.id}`))
      .json()
      .events.map((e: Json) => e.id as string);

    for (const ids of [
      all.slice(1), // missing one
      [...all, all[0]], // duplicate
      [...all.slice(1), new ObjectId().toHexString()], // unknown
      ['nope'],
    ]) {
      const bad = await req(owner, 'PUT', url, { ids });
      expect(bad.statusCode, JSON.stringify(ids)).toBe(400);
    }
  });

  it('at most 30 events per celebration (409 limit_reached)', async () => {
    const owner = await register(t.app, 'Busy');
    const c = await createCelebration(owner);
    for (let i = 0; i < 30; i++) await addEvent(owner, c.id, { kind: 'custom', title: `E${i}` });
    const res = await req(owner, 'POST', `/celebrations/${c.id}/events`, wedding);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('limit_reached');
  });
});

describe('access rule', () => {
  it('the active-couple partner can see, edit and publish, but not delete', async () => {
    const { owner, partner } = await couple('Access');
    const c = await createCelebration(owner);
    const partnerOwn = await createCelebration(partner, names('P', 'Q'));

    const list = (await req(partner, 'GET', '/celebrations')).json().items as Json[];
    expect(list.map((x) => [x.id, x.role])).toEqual(
      expect.arrayContaining([
        [c.id, 'partner'],
        [partnerOwn.id, 'owner'],
      ]),
    );
    expect(list).toHaveLength(2);
    expect((await req(owner, 'GET', `/celebrations/${partnerOwn.id}`)).json().celebration.role).toBe(
      'partner',
    );

    const got = await req(partner, 'GET', `/celebrations/${c.id}`);
    expect(got.json().celebration).toMatchObject({ role: 'partner', ownerUserId: owner.user.id });
    const edited = await req(partner, 'PATCH', `/celebrations/${c.id}`, { title: 'Edited by partner' });
    expect(edited.statusCode).toBe(200);
    expect(edited.json().celebration).toMatchObject({ role: 'partner', title: 'Edited by partner' });
    const e = await addEvent(partner, c.id);
    expect(
      (await req(partner, 'PATCH', `/celebrations/${c.id}/events/${e.id}`, { title: 'x' })).statusCode,
    ).toBe(200);
    expect(
      (await req(partner, 'PUT', `/celebrations/${c.id}/events/order`, { ids: [e.id] })).statusCode,
    ).toBe(200);
    expect((await req(partner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
    expect((await req(partner, 'POST', `/celebrations/${c.id}/unpublish`)).statusCode).toBe(200);

    const del = await req(partner, 'DELETE', `/celebrations/${c.id}`);
    expect(del.statusCode).toBe(403);
    expect(del.json().error.code).toBe('forbidden');
    expect((await req(owner, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(200);
    // but the partner may delete an event (only the celebration is owner-only)
    expect((await req(partner, 'DELETE', `/celebrations/${c.id}/events/${e.id}`)).statusCode).toBe(204);
  });

  it('an unpaired stranger gets 404 on every route', async () => {
    const owner = await register(t.app, 'Private');
    const stranger = await register(t.app, 'Stranger');
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    const base = `/celebrations/${c.id}`;
    const attempts: [Parameters<typeof req>[1], string, Json?][] = [
      ['GET', base],
      ['PATCH', base, { title: 'mine now' }],
      ['POST', `${base}/publish`],
      ['POST', `${base}/unpublish`],
      ['DELETE', base],
      ['POST', `${base}/events`, wedding],
      ['PATCH', `${base}/events/${e.id}`, { title: 'x' }],
      ['DELETE', `${base}/events/${e.id}`],
      ['PUT', `${base}/events/order`, { ids: [e.id] }],
    ];
    for (const [method, url, body] of attempts) {
      const res = await req(stranger, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    expect((await req(stranger, 'GET', '/celebrations')).json().items).toEqual([]);
    expect((await req(owner, 'GET', base)).json().celebration.title).toBe(c.title);
  });

  it('after unlink the owner keeps the celebration and the ex-partner gets 404', async () => {
    const { owner, partner } = await couple('Unlink');
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    expect((await req(partner, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(200);

    expect((await req(owner, 'POST', '/couple/unlink', { confirm: true })).statusCode).toBe(204);

    expect((await req(partner, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(404);
    expect((await req(partner, 'PATCH', `/celebrations/${c.id}`, { title: 'x' })).statusCode).toBe(404);
    expect((await req(partner, 'GET', '/celebrations')).json().items).toEqual([]);
    const kept = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(kept.statusCode).toBe(200);
    expect(kept.json().events.map((x: Json) => x.id)).toEqual([e.id]);
  });

  it('a pending couple grants nothing', async () => {
    const owner = await register(t.app, 'Inviter');
    const other = await register(t.app, 'Pending');
    const c = await createCelebration(owner);
    // the owner has an open invitation (a pending couple of one)
    expect((await req(owner, 'POST', '/invitations', {})).statusCode).toBe(201);
    // and, defensively, a pending couple naming both with activeCoupleId pointing at it
    const pendingId = new ObjectId();
    const now = new Date();
    await t.db.couples.insertOne({
      _id: pendingId,
      status: 'pending',
      memberIds: [new ObjectId(owner.user.id), new ObjectId(other.user.id)],
      createdBy: new ObjectId(owner.user.id),
      eventSeq: 0,
      relationshipStartDate: null,
      nextMeetingDate: null,
      nextMeetingLabel: null,
      sharedPreferences: {},
      createdAt: now,
      updatedAt: now,
      activatedAt: null,
      endedAt: null,
      endedBy: null,
    });
    await t.db.users.updateOne({ _id: new ObjectId(other.user.id) }, { $set: { activeCoupleId: pendingId } });
    expect((await req(other, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(404);
    expect((await req(other, 'GET', '/celebrations')).json().items).toEqual([]);
    expect((await req(owner, 'GET', `/celebrations/${c.id}`)).statusCode).toBe(200);
  });

  it('works without a couple and emits no couple sync events', async () => {
    const { owner, coupleId } = await couple('Quiet');
    const before = await t.db.events.countDocuments({ coupleId: new ObjectId(coupleId) });
    const c = await createCelebration(owner);
    const e = await addEvent(owner, c.id);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { title: 'x' });
    await req(owner, 'PATCH', `/celebrations/${c.id}/events/${e.id}`, { title: 'y' });
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    await req(owner, 'DELETE', `/celebrations/${c.id}`);
    expect(await t.db.events.countDocuments({ coupleId: new ObjectId(coupleId) })).toBe(before);
  });
});

describe('public pages', () => {
  const publicKeys = [
    'gifts',
    'partnerNames',
    'presence',
    'publishedAt',
    'slug',
    'story',
    'templateId',
    'templateSettings',
    'timeZone',
    'title',
  ];
  const publicEventKeys = [
    'description',
    'dressCode',
    'endsAt',
    'invitation',
    'kind',
    'rsvpDeadline',
    'rsvpOpen',
    'schedule',
    'slug',
    'startsAt',
    'title',
    'venue',
  ];

  it('drafts are 404; published ones answer guest-safe DTOs with the cache header', async () => {
    const owner = await register(t.app, 'Host');
    const c = await createCelebration(owner, { slug: `pub-${owner.user.id.slice(-8)}`, story: 'Our story' });
    const e = await addEvent(owner, c.id, {
      venue: { name: 'Lawn' },
      schedule: [{ time: '19:00', title: 'Dinner' }],
    });
    await addEvent(owner, c.id, { kind: 'haldi', title: 'Haldi', startsAt: '2026-12-19T04:30:00Z' });

    const draft = await req(null, 'GET', `/public/c/${c.slug}`);
    expect(draft.statusCode).toBe(404);
    expect(draft.json().error.code).toBe('not_found');
    expect((await req(null, 'GET', `/public/c/${c.slug}/wedding`)).statusCode).toBe(404);

    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    const res = await req(null, 'GET', `/public/c/${c.slug}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60, s-maxage=300');
    const body = res.json();
    // stage 10 adds the cover, gallery and album links
    expect(Object.keys(body).sort()).toEqual(['albumLinks', 'celebration', 'cover', 'events', 'gallery']);
    expect(body).toMatchObject({ cover: null, gallery: [], albumLinks: [] });
    for (const ev of body.events) expect(ev.invitation).toEqual({ mode: 'template', items: [] });
    expect(Object.keys(body.celebration).sort()).toEqual(publicKeys);
    expect(body.celebration).toMatchObject({
      slug: c.slug,
      title: c.title,
      story: 'Our story',
      publishedAt: expect.any(String),
    });
    expect(body.events.map((x: Json) => x.slug)).toEqual(['wedding', 'haldi']);
    for (const ev of body.events) expect(Object.keys(ev).sort()).toEqual(publicEventKeys);
    // nothing that identifies accounts or documents
    const raw = res.body;
    for (const secret of [owner.user.id, c.id, e.id]) expect(raw).not.toContain(secret);
    expect(raw).not.toMatch(/"(id|ownerUserId|celebrationId|version|role|order|status)"/);

    const one = await req(null, 'GET', `/public/c/${c.slug}/wedding`);
    expect(one.statusCode).toBe(200);
    expect(one.headers['cache-control']).toBe('public, max-age=60, s-maxage=300');
    expect(Object.keys(one.json()).sort()).toEqual([
      'albumLinks',
      'celebration',
      'cover',
      'event',
      'gallery',
    ]);
    expect(one.json().event).toMatchObject({
      slug: 'wedding',
      venue: { name: 'Lawn', address: null, mapUrl: null },
      schedule: [{ time: '19:00', title: 'Dinner', note: null }],
    });
    expect(one.body).not.toContain(e.id);
    expect((await req(null, 'GET', `/public/c/${c.slug}/no-such-event`)).statusCode).toBe(404);
    expect((await req(null, 'GET', `/public/c/${c.slug}/X`)).statusCode).toBe(404);

    // unpublished again: gone
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await req(null, 'GET', `/public/c/${c.slug}`)).statusCode).toBe(404);
  });

  it('archived celebrations, unknown and malformed slugs are 404', async () => {
    const owner = await register(t.app, 'Archivist');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect((await req(null, 'GET', `/public/c/${c.slug}`)).statusCode).toBe(200);
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $set: { status: 'archived' } });
    expect((await req(null, 'GET', `/public/c/${c.slug}`)).statusCode).toBe(404);
    expect((await req(null, 'GET', `/public/c/${c.slug}/wedding`)).statusCode).toBe(404);
    for (const slug of ['no-such-site', 'AB', 'a--b', '-x-']) {
      const res = await req(null, 'GET', `/public/c/${slug}`);
      expect(res.statusCode, slug).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
  });
});

describe('account deletion and export', () => {
  it("export lists the celebrations I own with their events, not my partner's", async () => {
    const { owner, partner } = await couple('Export');
    const mine = await createCelebration(owner);
    const e = await addEvent(owner, mine.id);
    await createCelebration(partner, names('Not', 'Mine'));
    const res = await req(owner, 'GET', '/me/export');
    expect(res.statusCode).toBe(200);
    const exported = res.json().celebrations;
    expect(exported).toHaveLength(1);
    expect(exported[0].celebration).toMatchObject({ id: mine.id, role: 'owner' });
    expect(exported[0].events.map((x: Json) => x.id)).toEqual([e.id]);
  });

  it("DELETE /me deletes my own celebrations and their events; my partner's stay", async () => {
    const owner = await register(t.app, 'Leaver', 'leaving-password-1');
    const partner = await register(t.app, 'Stayer');
    await pair(t.app, owner, partner);
    const mine = await createCelebration(owner);
    await addEvent(owner, mine.id);
    const theirs = await createCelebration(partner, names('Stay', 'Here'));
    const theirEvent = await addEvent(partner, theirs.id);

    const del = await req(owner, 'DELETE', '/me', { password: 'leaving-password-1' });
    expect(del.statusCode).toBe(204);
    expect(await t.db.celebrations.countDocuments({ _id: new ObjectId(mine.id) })).toBe(0);
    expect(await t.db.celebrationEvents.countDocuments({ celebrationId: new ObjectId(mine.id) })).toBe(0);
    expect(await t.db.celebrations.countDocuments({ _id: new ObjectId(theirs.id) })).toBe(1);
    expect(await t.db.celebrationEvents.countDocuments({ _id: new ObjectId(theirEvent.id) })).toBe(1);
    expect((await req(partner, 'GET', `/celebrations/${theirs.id}`)).statusCode).toBe(200);
  });
});

describe('templates (stage 4)', () => {
  it('GET /templates lists the registry for signed-in callers only', async () => {
    const s = await register(t.app, 'TemplateReader');
    const res = await req(s, 'GET', '/templates');
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0]).toEqual({ id: 'classic', tier: 'free', selectable: true, comingSoon: false });
    expect((await req(null, 'GET', '/templates')).statusCode).toBe(401);
  });

  it('accepts every allowed classic value, alone or together, and keeps unknown keys', async () => {
    const owner = await register(t.app, 'Designer');
    const c = await createCelebration(owner);
    for (const accent of CLASSIC_ACCENTS) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings: { accent } });
      expect(res.statusCode, accent).toBe(200);
      expect(res.json().celebration.templateSettings).toEqual({ accent });
    }
    for (const headingStyle of CLASSIC_HEADING_STYLES) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings: { headingStyle } });
      expect(res.statusCode, headingStyle).toBe(200);
    }
    const full = {
      accent: 'emerald',
      headingStyle: 'sans',
      showCountdown: false,
      showSchedule: true,
      fromANewerWebsite: { layout: 'wide' },
    };
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      templateId: 'classic',
      templateSettings: full,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().celebration.templateSettings).toEqual(full);
    // every key is optional
    const empty = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings: {} });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().celebration.templateSettings).toEqual({});
  });

  it('a known key with a wrong value is 400 validation_failed with its path, and nothing is stored', async () => {
    const owner = await register(t.app, 'WrongValues');
    const c = await createCelebration(owner);
    const cases: [Json, string][] = [
      [{ accent: 'teal' }, '/templateSettings/accent'],
      [{ accent: 'Rose' }, '/templateSettings/accent'],
      [{ accent: null }, '/templateSettings/accent'],
      [{ accent: 3 }, '/templateSettings/accent'],
      [{ headingStyle: 'script' }, '/templateSettings/headingStyle'],
      [{ showCountdown: 'yes' }, '/templateSettings/showCountdown'],
      [{ showSchedule: 1 }, '/templateSettings/showSchedule'],
      [{ accent: 'rose', showSchedule: null, other: 'kept' }, '/templateSettings/showSchedule'],
    ];
    for (const [templateSettings, path] of cases) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings, title: 'Changed' });
      expect(res.statusCode, JSON.stringify(templateSettings)).toBe(400);
      const error = res.json().error;
      expect(error.code).toBe('validation_failed');
      expect(error.details.map((d: { path: string }) => d.path)).toContain(path);
    }
    // also when templateId: classic is sent with them
    const withId = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      templateId: 'classic',
      templateSettings: { accent: 'neon' },
    });
    expect(withId.statusCode).toBe(400);
    expect(withId.json().error.details[0].path).toBe('/templateSettings/accent');

    const after = (await req(owner, 'GET', `/celebrations/${c.id}`)).json().celebration;
    expect(after).toMatchObject({ version: 1, title: c.title, templateSettings: {} });
  });

  it('the generic bounds still apply to classic settings', async () => {
    const owner = await register(t.app, 'Bounds');
    const c = await createCelebration(owner);
    for (const templateSettings of [
      { accent: 'rose', 'bad key': 1 },
      { accent: 'rose', big: 'x'.repeat(10_001) },
    ]) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
  });

  it('stored settings from before stage 4 do not block unrelated changes', async () => {
    const owner = await register(t.app, 'Legacy');
    const c = await createCelebration(owner);
    await t.db.celebrations.updateOne(
      { _id: new ObjectId(c.id) },
      { $set: { templateSettings: { accent: 'teal', palette: 'rose' } } },
    );
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      title: 'Still fine',
      templateId: 'classic',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().celebration.templateSettings).toEqual({ accent: 'teal', palette: 'rose' });
    // replacing them is checked
    const bad = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateSettings: { accent: 'teal' } });
    expect(bad.statusCode).toBe(400);
  });

  it('the registry checks only templates with a schema, and reports nested paths', () => {
    expect(TEMPLATES.every((tpl) => tpl.tier === 'free' || tpl.tier === 'premium')).toBe(true);
    expect(templateSettingsIssues('classic', { accent: 'plum', extra: [1, { a: 2 }] })).toEqual([]);
    expect(templateSettingsIssues('unknown-template', { accent: 'teal' })).toEqual([]);
    expect(
      templateSettingsIssues('classic', { accent: 'teal', headingStyle: 'x' }).map((i) => i.path),
    ).toEqual(['/templateSettings/accent', '/templateSettings/headingStyle']);
  });
});

describe('premium templates, "Coming soon" (stage 11)', () => {
  const PREMIUM = ['heritage', 'garden', 'minimal'];

  it('GET /templates lists classic as selectable and the premium ones as Coming soon', async () => {
    const s = await register(t.app, 'PremiumReader');
    const res = await req(s, 'GET', '/templates');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        { id: 'classic', tier: 'free', selectable: true, comingSoon: false },
        ...PREMIUM.map((id) => ({ id, tier: 'premium', selectable: false, comingSoon: true })),
      ],
    });
    expect(TEMPLATES.filter((tpl) => tpl.tier === 'premium').every((tpl) => !tpl.settingsSchema)).toBe(true);
  });

  it('PATCH with a premium templateId is 409 template_coming_soon and stores nothing', async () => {
    const owner = await register(t.app, 'PremiumPatcher');
    const c = await createCelebration(owner);
    for (const templateId of PREMIUM) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
        templateId,
        title: 'Should not stick',
        templateSettings: { accent: 'plum' },
      });
      expect(res.statusCode, templateId).toBe(409);
      expect(res.json().error.code).toBe('template_coming_soon');
    }
    // also with a current expectedVersion
    const withVersion = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      templateId: 'heritage',
      expectedVersion: 1,
    });
    expect(withVersion.statusCode).toBe(409);
    expect(withVersion.json().error.code).toBe('template_coming_soon');
    const after = (await req(owner, 'GET', `/celebrations/${c.id}`)).json().celebration;
    expect(after).toMatchObject({ version: 1, title: c.title, templateId: 'classic', templateSettings: {} });
    // an unknown id keeps the old answer
    const unknown = await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateId: 'royal-premium' });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe('validation_failed');
  });

  it('the partner is refused the same way', async () => {
    const owner = await register(t.app, 'PremiumOwner');
    const partner = await register(t.app, 'PremiumPartner');
    await pair(t.app, owner, partner);
    const c = await createCelebration(owner);
    const res = await req(partner, 'PATCH', `/celebrations/${c.id}`, { templateId: 'garden' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('template_coming_soon');
  });

  it('create with a premium templateId is 409 template_coming_soon and creates nothing', async () => {
    const owner = await register(t.app, 'PremiumCreator');
    for (const templateId of PREMIUM) {
      const res = await req(owner, 'POST', '/celebrations', { ...names('Pia', 'Dev'), templateId });
      expect(res.statusCode, templateId).toBe(409);
      expect(res.json().error.code).toBe('template_coming_soon');
    }
    expect(await t.db.celebrations.countDocuments({ ownerUserId: new ObjectId(owner.user.id) })).toBe(0);
  });

  it('classic is still selectable on create and PATCH', async () => {
    const owner = await register(t.app, 'ClassicStill');
    const created = await req(owner, 'POST', '/celebrations', {
      ...names('Ira', 'Om'),
      templateId: 'classic',
    });
    expect(created.statusCode).toBe(201);
    const c = created.json().celebration;
    expect(c.templateId).toBe('classic');
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      templateId: 'classic',
      templateSettings: { accent: 'emerald' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().celebration).toMatchObject({ templateId: 'classic', version: 2 });
  });

  it("a site's stored templateId never becomes premium", async () => {
    const owner = await register(t.app, 'StoredId');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    for (const templateId of PREMIUM) {
      await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateId });
      await req(owner, 'PATCH', `/celebrations/${c.id}`, { templateId, expectedVersion: 99 });
      await req(owner, 'POST', '/celebrations', { ...names('X', 'Y'), templateId });
    }
    const premium = await t.db.celebrations.countDocuments({
      ownerUserId: new ObjectId(owner.user.id),
      templateId: { $in: PREMIUM },
    });
    expect(premium).toBe(0);
    const doc = await t.db.celebrations.findOne({ _id: new ObjectId(c.id) });
    expect(doc?.templateId).toBe('classic');
    const pub = await req(null, 'GET', `/public/c/${c.slug}`);
    expect(pub.statusCode).toBe(200);
    expect(pub.json().celebration.templateId).toBe('classic');
  });
});

describe('storage rules', () => {
  it('validators have no enums and no additionalProperties, and accept later fields and statuses', async () => {
    for (const name of ['celebrations', 'celebrationEvents']) {
      const json = JSON.stringify(VALIDATORS[name]);
      expect(json, name).not.toContain('"enum"');
      expect(json, name).not.toContain('additionalProperties');
    }
    const now = new Date();
    const uid = new ObjectId();
    const id = new ObjectId();
    await t.db.celebrations.insertOne({
      _id: id,
      ownerUserId: uid,
      slug: `future-${id.toHexString().slice(-8)}`,
      title: 'From a later stage',
      partnerNames: { a: 'A', b: 'B' },
      story: null,
      status: 'scheduled' as 'draft',
      templateId: 'classic',
      templateSettings: {},
      personalLinks: false,
      presence: { enabled: false, message: null },
      gifts: { money: true, physical: false },
      timeZone: 'Asia/Kolkata',
      publishedAt: null,
      version: 1,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
      ...{ upi: { upiId: 'a@b', payeeName: 'A' }, contributorVisibility: 'anonymous' },
    });
    await t.db.celebrationEvents.insertOne({
      _id: new ObjectId(),
      celebrationId: id,
      slug: 'wedding',
      kind: 'cocktail_party',
      title: 'x',
      description: null,
      startsAt: now,
      endsAt: null,
      venue: { name: null, address: null, mapUrl: null },
      schedule: [],
      dressCode: null,
      rsvpOpen: false,
      rsvpDeadline: null,
      order: 0,
      version: 1,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
      ...{ invitation: { mode: 'template', mediaIds: [] } },
    });
    // the unique indexes hold
    await expect(
      t.db.celebrationEvents.insertOne({
        ...(await t.db.celebrationEvents.findOne({ celebrationId: id }))!,
        _id: new ObjectId(),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe('write rate limit', () => {
  it('more than RATE_LIMIT_CELEBRATION_WRITES_PER_MIN writes per user per minute is 429', async () => {
    const t2 = await createTestApp({ envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '3' } });
    try {
      const s = await register(t2.app, 'Hasty');
      const post = () =>
        t2.app.inject({
          method: 'POST',
          url: `${API}/celebrations`,
          headers: bearer(s),
          payload: names('A', 'B'),
        });
      for (let i = 0; i < 3; i++) expect((await post()).statusCode).toBe(201);
      const limited = await post();
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('rate_limited');
      expect(limited.headers['retry-after']).toBeDefined();
      // reads are not counted
      expect(
        (await t2.app.inject({ method: 'GET', url: `${API}/celebrations`, headers: bearer(s) })).statusCode,
      ).toBe(200);
    } finally {
      await t2.close();
    }
  });
});
