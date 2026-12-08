import { randomUUID } from 'node:crypto';
import type { MongoClient } from 'mongodb';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supportsTransactions, withTransaction } from '../src/db/transactions.js';
import type { RegistryItemDoc } from '../src/db/types.js';
import { VALIDATORS } from '../src/db/validators.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { PUBLIC_REGISTRY_WRITES_PER_MIN } from '../src/modules/celebrations/registry-public-routes.js';
import {
  MAX_PER_GUEST_PER_ITEM,
  MAX_PRICE_PAISE,
  MAX_REGISTRY_ITEMS,
} from '../src/modules/celebrations/registry-schemas.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;
const SECRET = 'r'.repeat(40);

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

/** Public calls come "through the website", each from its own visitor IP unless a test says otherwise. */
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

async function createCelebration(s: Session, body: Json = {}): Promise<{ id: string; slug: string }> {
  const res = await req(s, 'POST', '/celebrations', {
    title: 'Mira & Arjun',
    partnerNames: { a: 'Mira', b: 'Arjun' },
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`create failed: ${res.statusCode} ${res.body}`);
  return res.json().celebration;
}

async function addEvent(s: Session, id: string): Promise<{ id: string; slug: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/events`, {
    kind: 'wedding',
    title: 'The wedding',
    startsAt: '2027-02-20T18:30:00+05:30',
    rsvpOpen: true,
  });
  if (res.statusCode !== 201) throw new Error(`event failed: ${res.statusCode} ${res.body}`);
  return res.json().event;
}

async function addItem(s: Session, id: string, body: Json = {}): Promise<Json & { id: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/registry/items`, {
    name: 'Pressure cooker',
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`item failed: ${res.statusCode} ${res.body}`);
  return res.json().item;
}

async function addGuest(s: Session, id: string, body: Json = {}): Promise<{ id: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/guests`, { name: 'Asha Rao', ...body });
  if (res.statusCode !== 201) throw new Error(`guest failed: ${res.statusCode} ${res.body}`);
  return res.json().guest;
}

async function makeLink(s: Session, id: string, guestId: string): Promise<string> {
  const res = await req(s, 'POST', `/celebrations/${id}/guests/${guestId}/link`, {});
  if (res.statusCode !== 201) throw new Error(`link failed: ${res.statusCode} ${res.body}`);
  return res.json().token;
}

/** A published site with an event, personal links on and the physical registry on (by default). */
async function site(prefix: string, opts: { physical?: boolean } = {}) {
  const owner = await register(t.app, `${prefix}Owner`);
  const c = await createCelebration(owner);
  await addEvent(owner, c.id);
  expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
  const patch = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
    personalLinks: true,
    gifts: { physical: opts.physical ?? true },
  });
  expect(patch.statusCode).toBe(200);
  return { owner, c };
}

const reserve = (slug: string, itemId: string, body: Json = {}, ip?: string) =>
  pub(
    'POST',
    '/public/registry/reserve',
    {
      slug,
      itemId,
      quantity: 1,
      idempotencyKey: randomUUID(),
      name: 'Kabir Singh',
      phone: '+91 90000 11111',
      ...body,
    },
    ip,
  );

const itemDoc = (id: string) => t.db.registryItems.findOne({ _id: new ObjectId(id) });

/**
 * The invariant every test leaves behind: an item's quantityReserved is the sum over its active and
 * delivered reservations, quantityDelivered the sum over delivered ones, and reserved ≤ required.
 */
async function expectCountersConsistent(celebrationId: string): Promise<void> {
  const items = await t.db.registryItems.find({ celebrationId: new ObjectId(celebrationId) }).toArray();
  for (const item of items) {
    const rows = await t.db.reservations.find({ itemId: item._id }).toArray();
    const sum = (statuses: string[]) =>
      rows.filter((r) => statuses.includes(r.status)).reduce((s, r) => s + r.quantity, 0);
    expect(item.quantityReserved, item.name).toBe(sum(['active', 'delivered']));
    expect(item.quantityDelivered, item.name).toBe(sum(['delivered']));
    expect(item.quantityReserved).toBeLessThanOrEqual(item.quantityRequired);
  }
}

describe('owner: registry items', () => {
  it('creates items with defaults, in order, and validates every field', async () => {
    const { owner, c } = await site('Items');
    const first = await addItem(owner, c.id, {
      name: '  Dinner set  ',
      description: 'Twelve plates',
      imageUrl: 'https://shop.example/plate.jpg',
      productUrl: 'https://shop.example/plates',
      pricePaise: 349_900,
      quantityRequired: 2,
    });
    expect(first).toEqual({
      id: expect.any(String),
      celebrationId: c.id,
      name: 'Dinner set',
      description: 'Twelve plates',
      imageUrl: 'https://shop.example/plate.jpg',
      imageMediaId: null,
      productUrl: 'https://shop.example/plates',
      pricePaise: 349_900,
      quantityRequired: 2,
      quantityReserved: 0,
      quantityDelivered: 0,
      remaining: 2,
      fullyReserved: false,
      status: 'available',
      order: 0,
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    const second = await addItem(owner, c.id, { name: 'Kettle', status: 'hidden', imageUrl: '' });
    expect(second).toMatchObject({
      quantityRequired: 1,
      status: 'hidden',
      order: 1,
      imageUrl: null,
      pricePaise: null,
    });
    const max = await addItem(owner, c.id, {
      name: 'Car',
      pricePaise: MAX_PRICE_PAISE,
      quantityRequired: 100,
    });
    expect(max.pricePaise).toBe(100_000_000);

    const bad: Json[] = [
      { name: '' },
      { name: 'x'.repeat(121) },
      { name: 'A', imageUrl: 'http://shop.example/a.jpg' },
      { name: 'A', productUrl: 'javascript:alert(1)' },
      { name: 'A', pricePaise: MAX_PRICE_PAISE + 1 },
      { name: 'A', pricePaise: -1 },
      { name: 'A', pricePaise: 10.5 },
      { name: 'A', quantityRequired: 0 },
      { name: 'A', quantityRequired: 101 },
      { name: 'A', description: 'x'.repeat(1001) },
      { name: 'A', status: 'fully_reserved' },
      { name: 'A', quantityReserved: 3 },
    ];
    for (const body of bad) {
      const res = await req(owner, 'POST', `/celebrations/${c.id}/registry/items`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const list = await req(owner, 'GET', `/celebrations/${c.id}/registry/items`);
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((i: Json) => i.name)).toEqual(['Dinner set', 'Kettle', 'Car']);
  });

  it(`at most ${MAX_REGISTRY_ITEMS} items per celebration (409 limit_reached)`, async () => {
    const { owner, c } = await site('Cap');
    const now = new Date();
    const docs: RegistryItemDoc[] = Array.from({ length: MAX_REGISTRY_ITEMS - 1 }, (_, i) => ({
      _id: new ObjectId(),
      celebrationId: new ObjectId(c.id),
      name: `Gift ${i}`,
      description: null,
      imageUrl: null,
      productUrl: null,
      pricePaise: null,
      quantityRequired: 1,
      quantityReserved: 0,
      quantityDelivered: 0,
      status: 'available',
      order: i,
      version: 1,
      updatedBy: new ObjectId(owner.user.id),
      createdAt: now,
      updatedAt: now,
    }));
    await t.db.registryItems.insertMany(docs);
    const last = await addItem(owner, c.id, { name: 'The last one' });
    expect(last.order).toBe(MAX_REGISTRY_ITEMS - 1);
    const over = await req(owner, 'POST', `/celebrations/${c.id}/registry/items`, { name: 'One too many' });
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe('limit_reached');
  });

  it('PATCH changes fields, clears with null or blank, bumps version, and honours expectedVersion', async () => {
    const { owner, c } = await site('Patch');
    const item = await addItem(owner, c.id, { description: 'Five litres', pricePaise: 100 });
    const url = `/celebrations/${c.id}/registry/items/${item.id}`;
    const res = await req(owner, 'PATCH', url, {
      name: 'Big cooker',
      description: '',
      pricePaise: null,
      imageUrl: 'https://img.example/c.png',
      status: 'hidden',
      expectedVersion: 1,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().item).toMatchObject({
      name: 'Big cooker',
      description: null,
      pricePaise: null,
      imageUrl: 'https://img.example/c.png',
      status: 'hidden',
      version: 2,
    });
    const stale = await req(owner, 'PATCH', url, { name: 'Again', expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('version_conflict');
    expect(stale.json().error.details.item).toMatchObject({ version: 2, name: 'Big cooker' });
    expect((await req(owner, 'PATCH', url, { imageUrl: 'http://x.example' })).statusCode).toBe(400);
    expect((await req(owner, 'PATCH', url, { quantityReserved: 0 })).statusCode).toBe(400);
    const unknown = `/celebrations/${c.id}/registry/items/${new ObjectId().toHexString()}`;
    expect((await req(owner, 'PATCH', unknown, { name: 'X' })).statusCode).toBe(404);
  });

  it('quantityRequired cannot go below quantityReserved (409 below_reserved)', async () => {
    const { owner, c } = await site('Below');
    const item = await addItem(owner, c.id, { quantityRequired: 5 });
    const r = await reserve(c.slug, item.id, { quantity: 3 });
    expect(r.statusCode).toBe(201);
    const url = `/celebrations/${c.id}/registry/items/${item.id}`;
    const below = await req(owner, 'PATCH', url, { quantityRequired: 2 });
    expect(below.statusCode).toBe(409);
    expect(below.json().error).toMatchObject({ code: 'below_reserved', details: { quantityReserved: 3 } });
    expect((await itemDoc(item.id))?.quantityRequired).toBe(5);
    const exact = await req(owner, 'PATCH', url, { quantityRequired: 3 });
    expect(exact.statusCode).toBe(200);
    expect(exact.json().item).toMatchObject({ quantityRequired: 3, remaining: 0, fullyReserved: true });
    const list = await pub('GET', `/public/c/${c.slug}/registry`);
    expect(list.json().items[0]).toMatchObject({ remaining: 0, status: 'fully_reserved' });
    await expectCountersConsistent(c.id);
  });

  it('reorder takes every item id exactly once and changes the public order', async () => {
    const { owner, c } = await site('Order');
    const a = await addItem(owner, c.id, { name: 'A' });
    const b = await addItem(owner, c.id, { name: 'B' });
    const d = await addItem(owner, c.id, { name: 'C' });
    const url = `/celebrations/${c.id}/registry/items/reorder`;
    const res = await req(owner, 'POST', url, { itemIds: [d.id, a.id, b.id] });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((i: Json) => [i.name, i.order, i.version])).toEqual([
      ['C', 0, 1],
      ['A', 1, 1],
      ['B', 2, 1],
    ]);
    const list = await pub('GET', `/public/c/${c.slug}/registry`);
    expect(list.json().items.map((i: Json) => i.name)).toEqual(['C', 'A', 'B']);
    for (const itemIds of [
      [d.id, a.id],
      [d.id, a.id, a.id],
      [d.id, a.id, new ObjectId().toHexString()],
      [d.id, a.id, b.id, 'nope'],
    ]) {
      expect((await req(owner, 'POST', url, { itemIds })).statusCode, JSON.stringify(itemIds)).toBe(400);
    }
  });
});

describe('GET /public/c/:slug/registry', () => {
  it('lists visible items in order with availability only: no names, no counts per person', async () => {
    const { owner, c } = await site('PubList');
    const cooker = await addItem(owner, c.id, { name: 'Cooker', quantityRequired: 4, pricePaise: 250_000 });
    await addItem(owner, c.id, { name: 'Secret', status: 'hidden' });
    const kettle = await addItem(owner, c.id, { name: 'Kettle' });
    expect(
      (
        await reserve(c.slug, cooker.id, {
          quantity: 2,
          name: 'Neha Verma',
          email: 'neha@example.test',
          note: 'Love!',
        })
      ).statusCode,
    ).toBe(201);
    expect((await reserve(c.slug, kettle.id, { name: 'Ravi K', phone: '98765 43210' })).statusCode).toBe(201);

    const res = await pub('GET', `/public/c/${c.slug}/registry`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      items: [
        {
          id: cooker.id,
          name: 'Cooker',
          description: null,
          imageUrl: null,
          productUrl: null,
          pricePaise: 250_000,
          quantityRequired: 4,
          remaining: 2,
          status: 'available',
        },
        {
          id: kettle.id,
          name: 'Kettle',
          description: null,
          imageUrl: null,
          productUrl: null,
          pricePaise: null,
          quantityRequired: 1,
          remaining: 0,
          status: 'fully_reserved',
        },
      ],
    });
    for (const secret of [
      'Neha',
      'neha@example.test',
      'Ravi',
      '98765',
      'Love!',
      'Secret',
      'quantityReserved',
      'guest',
      'manageToken',
    ]) {
      expect(res.body).not.toContain(secret);
    }
  });

  it('404 (no-store) when the registry is off, the site is unpublished or unknown', async () => {
    const { owner, c } = await site('Off', { physical: false });
    await addItem(owner, c.id);
    const off = await pub('GET', `/public/c/${c.slug}/registry`);
    expect(off.statusCode).toBe(404);
    expect(off.headers['cache-control']).toBe('private, no-store');
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: true } });
    expect((await pub('GET', `/public/c/${c.slug}/registry`)).statusCode).toBe(200);
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await pub('GET', `/public/c/${c.slug}/registry`)).statusCode).toBe(404);
    expect((await pub('GET', '/public/c/no-such-site/registry')).statusCode).toBe(404);
    // the site page itself is unaffected by the registry route
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect((await pub('GET', `/public/c/${c.slug}`)).statusCode).toBe(200);
  });
});

describe('POST /public/registry/reserve', () => {
  it('a public reservation makes a public_rsvp guest; tokens are 32 characters and stored only as hashes', async () => {
    const { owner, c } = await site('Res');
    const item = await addItem(owner, c.id, { name: 'Mixer', quantityRequired: 3 });
    const res = await reserve(c.slug, item.id, {
      quantity: 2,
      name: '  Kabir Singh ',
      email: 'Kabir@Example.test',
      note: '  Bringing it on the day  ',
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['manageToken', 'reservation', 'responseToken']);
    expect(body.reservation).toEqual({
      id: expect.any(String),
      itemId: item.id,
      itemName: 'Mixer',
      quantity: 2,
      status: 'active',
    });
    expect(body.manageToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(body.responseToken).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const stored = await t.db.reservations.findOne({ _id: new ObjectId(body.reservation.id) });
    expect(stored).toMatchObject({
      quantity: 2,
      status: 'active',
      via: 'public',
      note: 'Bringing it on the day',
      manageTokenHash: sha256Hex(body.manageToken),
    });
    expect(JSON.stringify(stored)).not.toContain(body.manageToken);
    const guest = await t.db.guests.findOne({ _id: stored!.guestId });
    expect(guest).toMatchObject({
      name: 'Kabir Singh',
      email: 'kabir@example.test',
      phone: '+91 90000 11111',
      source: 'public_rsvp',
      partySizeMax: 1,
      eventIds: [],
      responseTokenHash: sha256Hex(body.responseToken),
    });
    expect((await itemDoc(item.id))?.quantityReserved).toBe(2);
    await expectCountersConsistent(c.id);
  });

  it('shares one guest per browser with RSVP through the response token, both ways', async () => {
    const { owner, c } = await site('Share');
    const item = await addItem(owner, c.id, { quantityRequired: 10 });
    // RSVP first, then the registry with that token: the same guest, no name needed
    const rsvp = await pub('POST', '/public/rsvp', {
      slug: c.slug,
      name: 'Meera',
      phone: '91111 22222',
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 2 }],
    });
    expect(rsvp.statusCode).toBe(201);
    const responseToken = rsvp.json().responseToken;
    const guestsBefore = await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) });
    const r = await reserve(c.slug, item.id, { responseToken, name: undefined, phone: undefined });
    expect(r.statusCode).toBe(201);
    expect(r.json().responseToken).toBe(responseToken);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(guestsBefore);
    const meera = await t.db.guests.findOne({ responseTokenHash: sha256Hex(responseToken) });
    const held = await t.db.reservations.findOne({ _id: new ObjectId(r.json().reservation.id) });
    expect(held?.guestId.equals(meera!._id)).toBe(true);

    // the registry first, then RSVP with the token it returned: still one guest
    const first = await reserve(c.slug, item.id, { name: 'Tara', phone: '93333 44444' });
    const token2 = first.json().responseToken;
    const count = await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) });
    const rsvp2 = await pub('POST', '/public/rsvp', {
      slug: c.slug,
      name: 'Tara',
      phone: '93333 44444',
      responseToken: token2,
      responses: [{ eventSlug: 'wedding', status: 'maybe', partySize: 1 }],
    });
    expect(rsvp2.json().responseToken).toBe(token2);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(count);

    // an unknown or other site's token falls back to name and contact (400 without them)
    const other = await site('ShareOther');
    const foreign = await reserve(c.slug, item.id, {
      responseToken: (
        await pub('POST', '/public/rsvp', {
          slug: other.c.slug,
          name: 'X',
          phone: '1',
          responses: [{ eventSlug: 'wedding', status: 'declined', partySize: 0 }],
        })
      ).json().responseToken,
      name: undefined,
      phone: undefined,
    });
    expect(foreign.statusCode).toBe(400);
    expect(
      foreign
        .json()
        .error.details.map((d: Json) => d.path)
        .sort(),
    ).toEqual(['/name', '/phone']);
  });

  it('a personal link reserves as that guest (via personal); it must work and be of this site', async () => {
    const { owner, c } = await site('Personal');
    const item = await addItem(owner, c.id, { quantityRequired: 3 });
    const g = await addGuest(owner, c.id, { name: 'Dadi', phone: '90000 00000' });
    const token = await makeLink(owner, c.id, g.id);
    const res = await reserve(c.slug, item.id, { token, name: 'Ignored', phone: undefined });
    expect(res.statusCode).toBe(201);
    expect(res.json().responseToken).toBeNull();
    const stored = await t.db.reservations.findOne({ _id: new ObjectId(res.json().reservation.id) });
    expect(stored?.via).toBe('personal');
    expect(stored?.guestId.toHexString()).toBe(g.id);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);

    expect((await reserve(c.slug, item.id, { token: 'A'.repeat(32) })).statusCode).toBe(404);
    expect((await reserve(c.slug, item.id, { token: 'short' })).statusCode).toBe(404);
    const other = await site('PersonalOther');
    const otherItem = await addItem(other.owner, other.c.id);
    expect((await reserve(other.c.slug, otherItem.id, { token })).statusCode).toBe(404);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: false });
    expect((await reserve(c.slug, item.id, { token })).statusCode).toBe(404);
    await expectCountersConsistent(c.id);
  });

  it('validates the body and 404s unknown, hidden or foreign items and closed registries', async () => {
    const { owner, c } = await site('Valid');
    const item = await addItem(owner, c.id, { quantityRequired: 10 });
    const hidden = await addItem(owner, c.id, { status: 'hidden' });
    const cases: [Json, number][] = [
      [{ quantity: 0 }, 400],
      [{ quantity: MAX_PER_GUEST_PER_ITEM + 1 }, 400],
      [{ quantity: 1.5 }, 400],
      [{ idempotencyKey: 'not-a-uuid' }, 400],
      [{ note: 'x'.repeat(301) }, 400],
      [{ email: 'nope' }, 400],
      [{ name: '' }, 400],
      [{ phone: '', email: '' }, 400],
      [{ itemId: 'bad' }, 400],
      [{ extra: true }, 400],
      [{ itemId: new ObjectId().toHexString() }, 404],
      [{ itemId: hidden.id }, 404],
    ];
    for (const [body, code] of cases) {
      const res = await reserve(c.slug, item.id, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(code);
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
    const other = await site('ValidOther');
    expect((await reserve(other.c.slug, item.id)).statusCode).toBe(404);
    expect((await reserve('no-such-site', item.id)).statusCode).toBe(404);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: false } });
    expect((await reserve(c.slug, item.id)).statusCode).toBe(404);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: true } });
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    expect((await reserve(c.slug, item.id)).statusCode).toBe(404);
    expect(await t.db.reservations.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
  });

  it('409 not_enough_left with details.remaining; nothing is held and no guest is left behind', async () => {
    const { owner, c } = await site('Left');
    const item = await addItem(owner, c.id, { quantityRequired: 3 });
    expect((await reserve(c.slug, item.id, { quantity: 2 })).statusCode).toBe(201);
    const guests = await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) });
    const tooMany = await reserve(c.slug, item.id, { quantity: 2, name: 'Late', phone: '1' });
    expect(tooMany.statusCode).toBe(409);
    expect(tooMany.headers['cache-control']).toBe('private, no-store');
    expect(tooMany.json().error).toMatchObject({ code: 'not_enough_left', details: { remaining: 1 } });
    // the new guest was inserted in the same transaction, so it is rolled back too
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(guests);
    expect((await reserve(c.slug, item.id, { quantity: 1 })).statusCode).toBe(201);
    const none = await reserve(c.slug, item.id);
    expect(none.json().error).toMatchObject({ code: 'not_enough_left', details: { remaining: 0 } });
    expect((await itemDoc(item.id))?.quantityReserved).toBe(3);
    await expectCountersConsistent(c.id);
  });

  it(`a guest holds at most ${MAX_PER_GUEST_PER_ITEM} of one item across active reservations`, async () => {
    const { owner, c } = await site('PerGuest');
    const item = await addItem(owner, c.id, { quantityRequired: 20 });
    const other = await addItem(owner, c.id, { quantityRequired: 20 });
    const first = await reserve(c.slug, item.id, { quantity: 3 });
    const responseToken = first.json().responseToken;
    const again = await reserve(c.slug, item.id, { quantity: 3, responseToken });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatchObject({
      code: 'limit_reached',
      details: { maxPerGuest: 5, alreadyReserved: 3 },
    });
    expect((await reserve(c.slug, item.id, { quantity: 2, responseToken })).statusCode).toBe(201);
    expect((await reserve(c.slug, item.id, { quantity: 1, responseToken })).statusCode).toBe(409);
    // another item is a separate budget; another guest too
    expect((await reserve(c.slug, other.id, { quantity: 5, responseToken })).statusCode).toBe(201);
    expect((await reserve(c.slug, item.id, { quantity: 5 })).statusCode).toBe(201);
    // cancelling frees the guest's budget
    const cancel = await pub('POST', '/public/registry/cancel', { manageToken: first.json().manageToken });
    expect(cancel.statusCode).toBe(200);
    expect((await reserve(c.slug, item.id, { quantity: 3, responseToken })).statusCode).toBe(201);
    // personal links count the same way
    const g = await addGuest(owner, c.id, { name: 'Linked' });
    const token = await makeLink(owner, c.id, g.id);
    expect((await reserve(c.slug, item.id, { quantity: 5, token })).statusCode).toBe(201);
    expect((await reserve(c.slug, item.id, { quantity: 1, token })).statusCode).toBe(409);
    await expectCountersConsistent(c.id);
  });

  it('idempotent: a repeat returns the first reservation (200, manageToken null) and holds nothing more', async () => {
    const { owner, c } = await site('Idem');
    const item = await addItem(owner, c.id, { quantityRequired: 5 });
    const key = randomUUID();
    const first = await reserve(c.slug, item.id, { quantity: 2, idempotencyKey: key });
    expect(first.statusCode).toBe(201);
    const repeat = await reserve(c.slug, item.id, { quantity: 2, idempotencyKey: key });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.headers['cache-control']).toBe('private, no-store');
    expect(repeat.json()).toEqual({
      reservation: first.json().reservation,
      manageToken: null,
      responseToken: null,
    });
    expect((await itemDoc(item.id))?.quantityReserved).toBe(2);
    expect(await t.db.reservations.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);
    // the repeat shows the reservation as it is now
    await pub('POST', '/public/registry/cancel', { manageToken: first.json().manageToken });
    const later = await reserve(c.slug, item.id, { quantity: 2, idempotencyKey: key });
    expect(later.statusCode).toBe(200);
    expect(later.json().reservation.status).toBe('cancelled');
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);
    // the same key on another site is a different reservation
    const other = await site('IdemOther');
    const otherItem = await addItem(other.owner, other.c.id);
    expect((await reserve(other.c.slug, otherItem.id, { idempotencyKey: key })).statusCode).toBe(201);
    await expectCountersConsistent(c.id);
  });

  it('idempotent under a race: simultaneous requests with one key make one reservation', async () => {
    const { owner, c } = await site('IdemRace');
    const item = await addItem(owner, c.id, { quantityRequired: 10 });
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => reserve(c.slug, item.id, { quantity: 2, idempotencyKey: key })),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 200, 200, 200, 200, 201]);
    const ids = new Set(results.map((r) => r.json().reservation.id));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.json().manageToken !== null)).toHaveLength(1);
    expect((await itemDoc(item.id))?.quantityReserved).toBe(2);
    expect(await t.db.reservations.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);
  });

  it('10 concurrent reserves for the last unit: exactly one 201, nine 409 not_enough_left, exact counter', async () => {
    const { owner, c } = await site('Race');
    const item = await addItem(owner, c.id, { quantityRequired: 3 });
    expect((await reserve(c.slug, item.id, { quantity: 2 })).statusCode).toBe(201);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        reserve(c.slug, item.id, { name: `Racer ${i}`, phone: `9000000${String(i).padStart(3, '0')}` }),
      ),
    );
    const winners = results.filter((r) => r.statusCode === 201);
    const losers = results.filter((r) => r.statusCode === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(9);
    for (const l of losers) {
      expect(l.json().error).toEqual({
        code: 'not_enough_left',
        message: expect.any(String),
        details: { remaining: 0 },
      });
    }
    const doc = await itemDoc(item.id);
    expect(doc?.quantityReserved).toBe(3);
    expect(await t.db.reservations.countDocuments({ itemId: new ObjectId(item.id), status: 'active' })).toBe(
      2,
    );
    // the losers' new guests were rolled back with their transactions
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(2);
    await expectCountersConsistent(c.id);
  });

  it('honeypot: a filled website field gets a believable 201 and nothing is stored or looked up', async () => {
    const { owner, c } = await site('Honey');
    const item = await addItem(owner, c.id);
    const res = await reserve(c.slug, item.id, { website: 'http://spam.example' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      reservation: { id: expect.any(String), itemId: item.id, itemName: '', quantity: 1, status: 'active' },
      manageToken: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
      responseToken: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
    });
    expect((await reserve('no-such-site', item.id, { website: 'x' })).statusCode).toBe(201);
    expect(await t.db.reservations.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);
    // the fake manage token leads nowhere
    const cancel = await pub('POST', '/public/registry/cancel', { manageToken: res.json().manageToken });
    expect(cancel.statusCode).toBe(404);
  });

  it(`is rate-limited per visitor IP (${PUBLIC_REGISTRY_WRITES_PER_MIN} a minute), 429s not cached`, async () => {
    const { owner, c } = await site('Flood');
    const item = await addItem(owner, c.id);
    const ip = '192.0.2.201';
    for (let i = 0; i < PUBLIC_REGISTRY_WRITES_PER_MIN; i++) {
      expect((await reserve(c.slug, item.id, { website: 'x' }, ip)).statusCode).toBe(201);
    }
    const limited = await reserve(c.slug, item.id, {}, ip);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['cache-control']).toBe('private, no-store');
    expect((await reserve(c.slug, item.id, { website: 'x' })).statusCode).toBe(201);
  });
});

describe('POST /public/registry/cancel and GET /public/registry/mine', () => {
  it('cancel frees the units once; a second cancel is 409 reservation_not_active', async () => {
    const { owner, c } = await site('Cancel');
    const item = await addItem(owner, c.id, { quantityRequired: 2 });
    const r = await reserve(c.slug, item.id, { quantity: 2 });
    const manageToken = r.json().manageToken;
    const res = await pub('POST', '/public/registry/cancel', { manageToken });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({ reservation: { ...r.json().reservation, status: 'cancelled' } });
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);
    const stored = await t.db.reservations.findOne({ _id: new ObjectId(r.json().reservation.id) });
    expect(stored).toMatchObject({ status: 'cancelled', cancelledBy: 'guest' });

    const twice = await pub('POST', '/public/registry/cancel', { manageToken });
    expect(twice.statusCode).toBe(409);
    expect(twice.headers['cache-control']).toBe('private, no-store');
    expect(twice.json().error).toMatchObject({
      code: 'reservation_not_active',
      details: { status: 'cancelled' },
    });
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);

    // concurrent cancels of one reservation release its units once
    const r2 = await reserve(c.slug, item.id, { quantity: 2 });
    const both = await Promise.all(
      [1, 2, 3].map(() => pub('POST', '/public/registry/cancel', { manageToken: r2.json().manageToken })),
    );
    expect(both.map((b) => b.statusCode).sort()).toEqual([200, 409, 409]);
    expect((await itemDoc(item.id))?.quantityReserved).toBe(0);

    expect((await pub('POST', '/public/registry/cancel', { manageToken: 'A'.repeat(32) })).statusCode).toBe(
      404,
    );
    expect((await pub('POST', '/public/registry/cancel', { manageToken: 'bad' })).statusCode).toBe(404);
    expect((await pub('POST', '/public/registry/cancel', {})).statusCode).toBe(400);
    // a closed registry: 404, nothing changes
    const r3 = await reserve(c.slug, item.id);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: false } });
    const closed = await pub('POST', '/public/registry/cancel', { manageToken: r3.json().manageToken });
    expect(closed.statusCode).toBe(404);
    expect((await itemDoc(item.id))?.quantityReserved).toBe(1);
    await expectCountersConsistent(c.id);
  });

  it("mine lists the visitor's own active reservations by manage tokens, personal link or response token", async () => {
    const { owner, c } = await site('Mine');
    const a = await addItem(owner, c.id, { name: 'Lamp', quantityRequired: 5 });
    const b = await addItem(owner, c.id, { name: 'Rug', quantityRequired: 5 });
    const r1 = await reserve(c.slug, a.id, { quantity: 2 });
    const responseToken = r1.json().responseToken;
    const r2 = await reserve(c.slug, b.id, { responseToken });
    const r3 = await reserve(c.slug, b.id, { responseToken });
    await pub('POST', '/public/registry/cancel', { manageToken: r3.json().manageToken });
    const stranger = await reserve(c.slug, a.id, { name: 'Someone Else', phone: '5' });

    const byTokens = await pub(
      'GET',
      `/public/registry/mine?slug=${c.slug}&manageTokens=${r1.json().manageToken},garbage,,${r3.json().manageToken}`,
    );
    expect(byTokens.statusCode).toBe(200);
    expect(byTokens.headers['cache-control']).toBe('private, no-store');
    expect(byTokens.json()).toEqual({
      reservations: [
        { id: r1.json().reservation.id, itemId: a.id, itemName: 'Lamp', quantity: 2, status: 'active' },
      ],
    });
    const byGuest = await pub('GET', `/public/registry/mine?slug=${c.slug}&responseToken=${responseToken}`);
    expect(byGuest.json().reservations.map((r: Json) => r.id)).toEqual([
      r1.json().reservation.id,
      r2.json().reservation.id,
    ]);
    expect(byGuest.body).not.toContain(stranger.json().reservation.id);
    expect(byGuest.body).not.toContain('Someone');

    const g = await addGuest(owner, c.id, { name: 'Linked' });
    const token = await makeLink(owner, c.id, g.id);
    const linked = await reserve(c.slug, a.id, { token });
    const byLink = await pub('GET', `/public/registry/mine?slug=${c.slug}&token=${token}`);
    expect(byLink.json().reservations.map((r: Json) => r.id)).toEqual([linked.json().reservation.id]);

    // union, without duplicates
    const all = await pub(
      'GET',
      `/public/registry/mine?slug=${c.slug}&token=${token}&responseToken=${responseToken}&manageTokens=${r1.json().manageToken}`,
    );
    expect(all.json().reservations).toHaveLength(3);
    // nothing, bad or other sites' tokens: an empty list
    expect((await pub('GET', `/public/registry/mine?slug=${c.slug}`)).json()).toEqual({ reservations: [] });
    const other = await site('MineOther');
    const foreign = await pub(
      'GET',
      `/public/registry/mine?slug=${other.c.slug}&manageTokens=${r1.json().manageToken}&responseToken=${responseToken}&token=${token}`,
    );
    expect(foreign.statusCode).toBe(200);
    expect(foreign.json()).toEqual({ reservations: [] });
    expect((await pub('GET', '/public/registry/mine')).statusCode).toBe(400);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: false } });
    const off = await pub('GET', `/public/registry/mine?slug=${c.slug}&responseToken=${responseToken}`);
    expect(off.statusCode).toBe(404);
    expect(off.headers['cache-control']).toBe('private, no-store');
  });
});

describe('owner: reservations and summary', () => {
  it('lists reservations newest first with guest name and contact, filters and pages', async () => {
    const { owner, c } = await site('OwnList');
    const lamp = await addItem(owner, c.id, { name: 'Lamp', quantityRequired: 5 });
    const rug = await addItem(owner, c.id, { name: 'Rug', quantityRequired: 5 });
    const r1 = await reserve(c.slug, lamp.id, { name: 'Neha', email: 'neha@example.test', note: 'For you' });
    t.clock.advance(1000);
    const r2 = await reserve(c.slug, rug.id, { quantity: 2, name: 'Ravi', phone: '98765' });
    t.clock.advance(1000);
    const r3 = await reserve(c.slug, lamp.id, { name: 'Tara', phone: '91234' });
    await pub('POST', '/public/registry/cancel', { manageToken: r3.json().manageToken });

    const url = `/celebrations/${c.id}/registry/reservations`;
    const res = await req(owner, 'GET', url);
    expect(res.statusCode).toBe(200);
    const items = res.json().items;
    expect(items.map((i: Json) => (i.reservation as Json).id)).toEqual([
      r3.json().reservation.id,
      r2.json().reservation.id,
      r1.json().reservation.id,
    ]);
    expect(items[2]).toEqual({
      reservation: {
        id: r1.json().reservation.id,
        celebrationId: c.id,
        itemId: lamp.id,
        guestId: expect.any(String),
        quantity: 1,
        status: 'active',
        via: 'public',
        note: 'For you',
        cancelledBy: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
      item: { id: lamp.id, name: 'Lamp' },
      guest: {
        id: expect.any(String),
        name: 'Neha',
        phone: '+91 90000 11111',
        email: 'neha@example.test',
        household: null,
      },
    });
    expect(items[0].reservation).toMatchObject({ status: 'cancelled', cancelledBy: 'guest' });
    expect(res.body).not.toContain('manageTokenHash');
    expect(res.body).not.toContain('idempotencyKey');
    expect(res.body).not.toContain(r1.json().manageToken);

    const byItem = await req(owner, 'GET', `${url}?itemId=${lamp.id}`);
    expect(byItem.json().items).toHaveLength(2);
    const active = await req(owner, 'GET', `${url}?status=active`);
    expect(active.json().items).toHaveLength(2);
    expect((await req(owner, 'GET', `${url}?status=expired`)).statusCode).toBe(400);

    const page1 = await req(owner, 'GET', `${url}?limit=2`);
    expect(page1.json().items).toHaveLength(2);
    const cursor = page1.json().nextCursor;
    expect(cursor).toEqual(expect.any(String));
    const page2 = await req(owner, 'GET', `${url}?limit=2&cursor=${cursor}`);
    expect(page2.json().items.map((i: Json) => (i.reservation as Json).id)).toEqual([
      r1.json().reservation.id,
    ]);
    expect(page2.json().nextCursor).toBeNull();
    expect((await req(owner, 'GET', `${url}?cursor=garbage`)).statusCode).toBe(400);
  });

  it('PATCH delivered adds to quantityDelivered and keeps reserved; cancelled frees; only from active', async () => {
    const { owner, c } = await site('Deliver');
    const item = await addItem(owner, c.id, { quantityRequired: 6 });
    const a = await reserve(c.slug, item.id, { quantity: 2 });
    const b = await reserve(c.slug, item.id, { quantity: 3 });
    const url = (id: string) => `/celebrations/${c.id}/registry/reservations/${id}`;

    const delivered = await req(owner, 'PATCH', url(a.json().reservation.id), { status: 'delivered' });
    expect(delivered.statusCode).toBe(200);
    expect(delivered.json().reservation).toMatchObject({
      status: 'delivered',
      cancelledBy: null,
      quantity: 2,
    });
    expect(await itemDoc(item.id)).toMatchObject({ quantityReserved: 5, quantityDelivered: 2 });
    await expectCountersConsistent(c.id);

    const cancelled = await req(owner, 'PATCH', url(b.json().reservation.id), { status: 'cancelled' });
    expect(cancelled.json().reservation).toMatchObject({ status: 'cancelled', cancelledBy: 'couple' });
    expect(await itemDoc(item.id)).toMatchObject({ quantityReserved: 2, quantityDelivered: 2 });
    await expectCountersConsistent(c.id);

    for (const [id, status, was] of [
      [a.json().reservation.id, 'cancelled', 'delivered'],
      [a.json().reservation.id, 'delivered', 'delivered'],
      [b.json().reservation.id, 'delivered', 'cancelled'],
    ] as const) {
      const res = await req(owner, 'PATCH', url(id), { status });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({ code: 'reservation_not_active', details: { status: was } });
    }
    // a guest cannot cancel a delivered reservation either
    const guestCancel = await pub('POST', '/public/registry/cancel', { manageToken: a.json().manageToken });
    expect(guestCancel.json().error).toMatchObject({
      code: 'reservation_not_active',
      details: { status: 'delivered' },
    });
    expect((await req(owner, 'PATCH', url(a.json().reservation.id), { status: 'active' })).statusCode).toBe(
      400,
    );
    expect(
      (await req(owner, 'PATCH', url(new ObjectId().toHexString()), { status: 'cancelled' })).statusCode,
    ).toBe(404);
    // delivered stays reserved: the public list still says how many are left
    const list = await pub('GET', `/public/c/${c.slug}/registry`);
    expect(list.json().items[0]).toMatchObject({ remaining: 4, status: 'available' });
    expect(await itemDoc(item.id)).toMatchObject({ quantityReserved: 2, quantityDelivered: 2 });
  });

  it('summary totals the registry', async () => {
    const { owner, c } = await site('Summary');
    const a = await addItem(owner, c.id, { quantityRequired: 2 });
    const b = await addItem(owner, c.id, { quantityRequired: 3, status: 'hidden' });
    await addItem(owner, c.id, { quantityRequired: 1 });
    const r = await reserve(c.slug, a.id, { quantity: 2 });
    await req(owner, 'PATCH', `/celebrations/${c.id}/registry/reservations/${r.json().reservation.id}`, {
      status: 'delivered',
    });
    expect(b.status).toBe('hidden');
    const res = await req(owner, 'GET', `/celebrations/${c.id}/registry/summary`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: 3,
      totalRequired: 6,
      totalReserved: 2,
      totalDelivered: 2,
      fullyReserved: 1,
    });
  });

  it('deleting an item with active reservations needs force, which cancels and removes them', async () => {
    const { owner, c } = await site('DelItem');
    const item = await addItem(owner, c.id, { quantityRequired: 5 });
    const r1 = await reserve(c.slug, item.id, { quantity: 2 });
    await reserve(c.slug, item.id, { quantity: 1 });
    const url = `/celebrations/${c.id}/registry/items/${item.id}`;
    const blocked = await req(owner, 'DELETE', url);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toMatchObject({
      code: 'has_reservations',
      details: { activeReservations: 2, activeQuantity: 3 },
    });
    expect(await itemDoc(item.id)).not.toBeNull();
    expect((await req(owner, 'DELETE', `${url}?force=false`)).statusCode).toBe(409);
    expect((await req(owner, 'DELETE', `${url}?force=yes`)).statusCode).toBe(400);

    expect((await req(owner, 'DELETE', `${url}?force=true`)).statusCode).toBe(204);
    expect(await itemDoc(item.id)).toBeNull();
    expect(await t.db.reservations.countDocuments({ itemId: new ObjectId(item.id) })).toBe(0);
    expect(
      (await pub('POST', '/public/registry/cancel', { manageToken: r1.json().manageToken })).statusCode,
    ).toBe(404);
    expect((await req(owner, 'DELETE', url)).statusCode).toBe(404);

    // only cancelled or delivered reservations: no force needed, and they go with the item
    const other = await addItem(owner, c.id, { quantityRequired: 2 });
    const done = await reserve(c.slug, other.id);
    const gone = await reserve(c.slug, other.id);
    await req(owner, 'PATCH', `/celebrations/${c.id}/registry/reservations/${done.json().reservation.id}`, {
      status: 'delivered',
    });
    await pub('POST', '/public/registry/cancel', { manageToken: gone.json().manageToken });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/registry/items/${other.id}`)).statusCode).toBe(
      204,
    );
    expect(await t.db.reservations.countDocuments({ itemId: new ObjectId(other.id) })).toBe(0);
  });

  it('the partner manages the registry; a stranger gets 404 and no token gets 401 on every owner route', async () => {
    const owner = await register(t.app, 'RegOwner');
    const partner = await register(t.app, 'RegPartner');
    await pair(t.app, owner, partner);
    const stranger = await register(t.app, 'RegStranger');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: true } });

    const created = await req(partner, 'POST', `/celebrations/${c.id}/registry/items`, {
      name: 'Partner gift',
    });
    expect(created.statusCode).toBe(201);
    const itemId = created.json().item.id;
    const r = await reserve(c.slug, itemId, { name: 'Asha', phone: '777' });
    const rid = r.json().reservation.id;
    expect(
      (await req(partner, 'GET', `/celebrations/${c.id}/registry/reservations`)).json().items,
    ).toHaveLength(1);

    const calls: [Method, string, Json?][] = [
      ['GET', `/celebrations/${c.id}/registry/items`],
      ['POST', `/celebrations/${c.id}/registry/items`, { name: 'X' }],
      ['PATCH', `/celebrations/${c.id}/registry/items/${itemId}`, { name: 'Y' }],
      ['POST', `/celebrations/${c.id}/registry/items/reorder`, { itemIds: [itemId] }],
      ['GET', `/celebrations/${c.id}/registry/reservations`],
      ['PATCH', `/celebrations/${c.id}/registry/reservations/${rid}`, { status: 'delivered' }],
      ['GET', `/celebrations/${c.id}/registry/summary`],
      ['DELETE', `/celebrations/${c.id}/registry/items/${itemId}?force=true`],
    ];
    for (const [method, url, body] of calls) {
      const res = await req(stranger, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body).not.toContain('Asha');
    }
    for (const [method, url, body] of calls) {
      expect((await req(null, method, url, body)).statusCode, `${method} ${url}`).toBe(401);
    }
    expect(await itemDoc(itemId)).toMatchObject({ name: 'Partner gift', quantityReserved: 1 });
    // the partner can do all of it (creating a second gift aside, so the one-id reorder stays valid)
    for (const [method, url, body] of calls.filter(([m, u]) => !(m === 'POST' && u.endsWith('/items')))) {
      expect((await req(partner, method, url, body)).statusCode, `${method} ${url}`).toBeLessThan(300);
    }
  });

  it('writes share the per-user celebration write limit', async () => {
    const t2 = await createTestApp({ envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '2' } });
    try {
      const owner = await register(t2.app, 'RegLimited');
      const r2 = (method: Method, url: string, payload?: Json) =>
        t2.app.inject({
          method,
          url: `${API}${url}`,
          headers: bearer(owner),
          ...(payload ? { payload } : {}),
        });
      const created = await r2('POST', '/celebrations', { title: 'T', partnerNames: { a: 'A', b: 'B' } });
      const id = created.json().celebration.id;
      expect((await r2('POST', `/celebrations/${id}/registry/items`, { name: 'G' })).statusCode).toBe(201);
      expect((await r2('POST', `/celebrations/${id}/registry/items`, { name: 'H' })).statusCode).toBe(429);
      expect((await r2('GET', `/celebrations/${id}/registry/items`)).statusCode).toBe(200);
    } finally {
      await t2.close();
    }
  }, 120_000);
});

describe('cascades and export', () => {
  it('deleting a guest cancels their active reservations and frees the units; history stays', async () => {
    const { owner, c } = await site('GuestDel');
    const item = await addItem(owner, c.id, { quantityRequired: 6 });
    const g = await addGuest(owner, c.id, { name: 'Leaving' });
    const token = await makeLink(owner, c.id, g.id);
    const a = await reserve(c.slug, item.id, { token, quantity: 2 });
    const b = await reserve(c.slug, item.id, { token, quantity: 1 });
    const keep = await reserve(c.slug, item.id, { quantity: 1, name: 'Staying', phone: '1' });
    await req(owner, 'PATCH', `/celebrations/${c.id}/registry/reservations/${b.json().reservation.id}`, {
      status: 'delivered',
    });
    expect(await itemDoc(item.id)).toMatchObject({ quantityReserved: 4, quantityDelivered: 1 });

    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(204);
    expect(await itemDoc(item.id)).toMatchObject({ quantityReserved: 2, quantityDelivered: 1 });
    expect(await t.db.reservations.findOne({ _id: new ObjectId(a.json().reservation.id) })).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'couple',
    });
    expect(await t.db.reservations.findOne({ _id: new ObjectId(b.json().reservation.id) })).toMatchObject({
      status: 'delivered',
    });
    expect(await t.db.reservations.findOne({ _id: new ObjectId(keep.json().reservation.id) })).toMatchObject({
      status: 'active',
    });
    const list = await req(owner, 'GET', `/celebrations/${c.id}/registry/reservations?itemId=${item.id}`);
    const byId = new Map(list.json().items.map((i: Json) => [(i.reservation as Json).id, i]));
    expect((byId.get(a.json().reservation.id) as Json).guest).toBeNull();
    expect((byId.get(keep.json().reservation.id) as Json).guest).toMatchObject({ name: 'Staying' });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(404);
    await expectCountersConsistent(c.id);
  });

  it('deleting the celebration deletes its items and reservations', async () => {
    const { owner, c } = await site('CelDel');
    const item = await addItem(owner, c.id);
    await reserve(c.slug, item.id);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    expect(await t.db.registryItems.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(await t.db.reservations.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
  });

  it("DELETE /me deletes the registry of my celebrations; my partner's stays", async () => {
    const owner = await register(t.app, 'RegLeaver', 'leaving-password-1');
    const partner = await register(t.app, 'RegStayer');
    await pair(t.app, owner, partner);
    const mine = await createCelebration(owner);
    const theirs = await createCelebration(partner, { title: 'T', partnerNames: { a: 'T', b: 'U' } });
    await addItem(owner, mine.id);
    await addItem(partner, theirs.id);
    expect((await req(owner, 'DELETE', '/me', { password: 'leaving-password-1' })).statusCode).toBe(204);
    expect(await t.db.registryItems.countDocuments({ celebrationId: new ObjectId(mine.id) })).toBe(0);
    expect(await t.db.registryItems.countDocuments({ celebrationId: new ObjectId(theirs.id) })).toBe(1);
  });

  it('GET /me/export includes items and reservations, without manage tokens, hashes or idempotency keys', async () => {
    const { owner, c } = await site('RegExport');
    const item = await addItem(owner, c.id, { name: 'Toaster', quantityRequired: 2 });
    const key = randomUUID();
    const r = await reserve(c.slug, item.id, { idempotencyKey: key, note: 'Yay' });
    const res = await req(owner, 'GET', '/me/export');
    expect(res.statusCode).toBe(200);
    const [entry] = res.json().celebrations;
    expect(entry.registryItems).toEqual([
      expect.objectContaining({ id: item.id, name: 'Toaster', quantityReserved: 1, remaining: 1 }),
    ]);
    expect(entry.reservations).toEqual([
      expect.objectContaining({
        id: r.json().reservation.id,
        itemId: item.id,
        note: 'Yay',
        status: 'active',
      }),
    ]);
    for (const secret of [
      r.json().manageToken,
      sha256Hex(r.json().manageToken),
      'manageTokenHash',
      key,
      'idempotencyKey',
      r.json().responseToken,
    ]) {
      expect(res.body).not.toContain(secret);
    }
  });
});

describe('storage and transactions', () => {
  it('validators have no enums and no additionalProperties; the indexes are in place; later values pass', async () => {
    for (const v of [VALIDATORS.registryItems, VALIDATORS.reservations]) {
      const json = JSON.stringify(v);
      expect(json).not.toContain('"enum"');
      expect(json).not.toContain('additionalProperties');
    }
    const itemIndexes = await t.db.registryItems.indexes();
    expect(itemIndexes.find((i) => i.name === 'celebrationId_order')).toMatchObject({
      key: { celebrationId: 1, order: 1 },
    });
    const resIndexes = await t.db.reservations.indexes();
    expect(resIndexes.find((i) => i.name === 'itemId_status')).toMatchObject({
      key: { itemId: 1, status: 1 },
    });
    expect(resIndexes.find((i) => i.name === 'celebrationId_createdAt')).toBeTruthy();
    expect(resIndexes.find((i) => i.name === 'guestId')).toBeTruthy();
    expect(resIndexes.find((i) => i.name === 'manageTokenHash_unique')).toMatchObject({ unique: true });
    expect(resIndexes.find((i) => i.name === 'celebrationId_idempotencyKey_unique')).toMatchObject({
      key: { celebrationId: 1, idempotencyKey: 1 },
      unique: true,
    });
    const now = new Date();
    await t.db.registryItems.insertOne({
      _id: new ObjectId(),
      celebrationId: new ObjectId(),
      name: 'Later',
      description: null,
      imageUrl: null,
      productUrl: null,
      pricePaise: null,
      quantityRequired: 1,
      quantityReserved: 0,
      quantityDelivered: 0,
      status: 'archived' as never,
      order: 0,
      version: 1,
      updatedBy: new ObjectId(),
      createdAt: now,
      updatedAt: now,
      ...{ giftWrap: true },
    });
    await t.db.reservations.insertOne({
      _id: new ObjectId(),
      celebrationId: new ObjectId(),
      itemId: new ObjectId(),
      guestId: new ObjectId(),
      quantity: 1,
      status: 'expired' as never,
      manageTokenHash: sha256Hex(randomUUID()),
      via: 'kiosk' as never,
      note: null,
      idempotencyKey: randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...{ expiresAt: now },
    });
    // the database refuses a non-https image link and a negative counter
    await expect(
      t.db.registryItems.insertOne({
        _id: new ObjectId(),
        celebrationId: new ObjectId(),
        name: 'Bad',
        description: null,
        imageUrl: 'http://insecure.example/a.png',
        productUrl: null,
        pricePaise: null,
        quantityRequired: 1,
        quantityReserved: -1,
        quantityDelivered: 0,
        status: 'available',
        order: 0,
        version: 1,
        updatedBy: new ObjectId(),
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });

  it('the test database runs real transactions; a standalone server falls back to running without one', async () => {
    expect(await supportsTransactions(t.client)).toBe(true);
    // an aborted transaction leaves nothing behind
    const id = new ObjectId();
    const now = new Date();
    await expect(
      withTransaction(t.client, async (session) => {
        await t.db.registryItems.insertOne(
          {
            _id: id,
            celebrationId: new ObjectId(),
            name: 'Rolled back',
            description: null,
            imageUrl: null,
            productUrl: null,
            pricePaise: null,
            quantityRequired: 1,
            quantityReserved: 0,
            quantityDelivered: 0,
            status: 'available',
            order: 0,
            version: 1,
            updatedBy: new ObjectId(),
            createdAt: now,
            updatedAt: now,
          },
          { session },
        );
        expect(await t.db.registryItems.findOne({ _id: id }, { session })).not.toBeNull();
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await t.db.registryItems.findOne({ _id: id })).toBeNull();

    const standalone = {
      db: () => ({ command: async () => ({ ismaster: true, maxWireVersion: 25 }) }),
      startSession: () => {
        throw new Error('no sessions here');
      },
    } as unknown as MongoClient;
    expect(await supportsTransactions(standalone)).toBe(false);
    expect(
      await withTransaction(standalone, async (session) => (session === undefined ? 'plain' : 'tx')),
    ).toBe('plain');
  });
});
