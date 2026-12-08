import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALIDATORS } from '../src/db/validators.js';
import { sha256Hex } from '../src/lib/crypto.js';
import {
  MAX_GIFT_GOALS,
  MAX_PLEDGE_PAISE,
  MIN_PLEDGE_PAISE,
  UPI_QR_MAX_BYTES,
} from '../src/modules/celebrations/gift-schemas.js';
import {
  API,
  bearer,
  createTestApp,
  pair,
  register,
  type Session,
  type TestApp,
  TINY_PNG,
} from './helpers/app.js';

let t: TestApp;
const SECRET = 'g'.repeat(40);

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

let ipCounter = 0;
const nextIp = () => {
  ipCounter++;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};
/** Public calls come "through the website", each from its own visitor IP. */
const pub = (method: Method, url: string, payload?: Json, ip = nextIp()) =>
  t.app.inject({
    method,
    url: `${API}${url}`,
    headers: { 'x-risaina-client-ip': ip, 'x-risaina-proxy': SECRET },
    ...(payload !== undefined ? { payload } : {}),
  });

const UPI = 'mira.arjun@okaxis';

async function createCelebration(s: Session, body: Json = {}): Promise<{ id: string; slug: string }> {
  const res = await req(s, 'POST', '/celebrations', {
    title: 'Mira & Arjun',
    partnerNames: { a: 'Mira', b: 'Arjun' },
    ...body,
  });
  if (res.statusCode !== 201) throw new Error(`create failed: ${res.statusCode} ${res.body}`);
  return res.json().celebration;
}

async function addEvent(s: Session, id: string): Promise<void> {
  const res = await req(s, 'POST', `/celebrations/${id}/events`, {
    kind: 'wedding',
    title: 'The wedding',
    startsAt: '2027-02-20T18:30:00+05:30',
    rsvpOpen: true,
  });
  if (res.statusCode !== 201) throw new Error(`event failed: ${res.statusCode} ${res.body}`);
}

/** A published site with an event, personal links on and money gifts on (to the couple's UPI ID). */
async function site(prefix: string, opts: { money?: boolean } = {}) {
  const owner = await register(t.app, `${prefix}Owner`);
  const c = await createCelebration(owner);
  await addEvent(owner, c.id);
  expect((await req(owner, 'POST', `/celebrations/${c.id}/publish`)).statusCode).toBe(200);
  const patch = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
    personalLinks: true,
    gifts: { money: opts.money ?? true },
    upi: { upiId: UPI, payeeName: 'Mira and Arjun' },
  });
  expect(patch.statusCode, patch.body).toBe(200);
  return { owner, c };
}

async function addGoal(s: Session, id: string, body: Json = {}): Promise<Json & { id: string }> {
  const res = await req(s, 'POST', `/celebrations/${id}/gifts/goals`, { title: 'Honeymoon', ...body });
  if (res.statusCode !== 201) throw new Error(`goal failed: ${res.statusCode} ${res.body}`);
  return res.json().goal;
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

const pledge = (slug: string, body: Json = {}, ip?: string) =>
  pub(
    'POST',
    '/public/gifts/pledge',
    {
      slug,
      amountPaise: 110_100,
      idempotencyKey: randomUUID(),
      name: 'Kabir Singh',
      phone: '+91 90000 11111',
      ...body,
    },
    ip,
  );

async function pledgeOk(
  slug: string,
  body: Json = {},
): Promise<{ id: string; manageToken: string; json: Json }> {
  const res = await pledge(slug, body);
  if (res.statusCode !== 201) throw new Error(`pledge failed: ${res.statusCode} ${res.body}`);
  const json = res.json();
  return { id: json.pledge.id, manageToken: json.manageToken, json };
}

const mark = (s: Session, cid: string, pid: string, status: string, extra: Json = {}) =>
  req(s, 'PATCH', `/celebrations/${cid}/gifts/pledges/${pid}`, { status, ...extra });

const goalDoc = (id: string) => t.db.giftGoals.findOne({ _id: new ObjectId(id) });
const pledgeDoc = (id: string) => t.db.contributions.findOne({ _id: new ObjectId(id) });

/**
 * The invariant every test leaves behind: each goal's confirmedPaise is exactly the sum of its
 * RECEIVED pledges (pending, rejected and withdrawn ones never count).
 */
async function expectConfirmedExact(celebrationId: string): Promise<void> {
  const goals = await t.db.giftGoals.find({ celebrationId: new ObjectId(celebrationId) }).toArray();
  for (const g of goals) {
    const rows = await t.db.contributions.find({ goalId: g._id, status: 'received' }).toArray();
    expect(g.confirmedPaise, g.title).toBe(rows.reduce((s, r) => s + r.amountPaise, 0));
  }
}

/** PUTs a body to a presigned local-storage URL. */
const putObject = (url: string, body: Buffer, contentType = 'image/png') =>
  t.app.inject({ method: 'PUT', url, headers: { 'content-type': contentType }, payload: body });

async function uploadQr(s: Session, cid: string, body: Buffer = TINY_PNG, contentType = 'image/png') {
  const up = await req(s, 'POST', `/celebrations/${cid}/upi-qr/upload`, {
    contentType,
    size: body.byteLength,
  });
  expect(up.statusCode, up.body).toBe(201);
  const { uploadUrl, mediaId } = up.json();
  expect((await putObject(uploadUrl, body, contentType)).statusCode).toBe(204);
  return {
    mediaId: mediaId as string,
    complete: () => req(s, 'POST', `/celebrations/${cid}/upi-qr/complete`, { mediaId }),
  };
}

// -------------------------------------------------------------------------------------------------

describe('UPI settings and the money switch', () => {
  it('PATCH stores the UPI ID and payee name (merged, trimmed, blank clears) and validates them', async () => {
    const owner = await register(t.app, 'UpiOwner');
    const c = await createCelebration(owner);
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      upi: { upiId: '  mira.arjun-1_x@okaxis  ', payeeName: ' Mira & Arjun ' },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().celebration.upi).toEqual({
      upiId: 'mira.arjun-1_x@okaxis',
      payeeName: 'Mira & Arjun',
      qrMediaId: null,
    });
    const partial = await req(owner, 'PATCH', `/celebrations/${c.id}`, { upi: { payeeName: '' } });
    expect(partial.json().celebration.upi).toEqual({
      upiId: 'mira.arjun-1_x@okaxis',
      payeeName: null,
      qrMediaId: null,
    });
    for (const upi of [
      { upiId: 'no-at-sign' },
      { upiId: 'a@okaxis' }, // one character before @
      { upiId: 'mira@b' }, // one character after @
      { upiId: 'mira@1bank' }, // the handle must start with a letter
      { upiId: 'mi ra@okaxis' },
      { upiId: `${'x'.repeat(257)}@okaxis` },
      { upiId: `mira@b${'x'.repeat(65)}` },
      { payeeName: 'x'.repeat(81) },
      { qrMediaId: new ObjectId().toHexString() }, // only through the QR routes
    ]) {
      const bad = await req(owner, 'PATCH', `/celebrations/${c.id}`, { upi });
      expect(bad.statusCode, JSON.stringify(upi)).toBe(400);
    }
    const ok = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      upi: { upiId: `${'x'.repeat(256)}@b${'y'.repeat(63)}` },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('money gifts need a UPI ID or QR: 409 upi_missing, and nothing changes', async () => {
    const owner = await register(t.app, 'SwitchOwner');
    const c = await createCelebration(owner);
    const off = await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { money: true } });
    expect(off.statusCode).toBe(409);
    expect(off.json().error.code).toBe('upi_missing');
    const after = await req(owner, 'GET', `/celebrations/${c.id}`);
    expect(after.json().celebration).toMatchObject({ version: 1, gifts: { money: false } });

    // in the same PATCH as the UPI ID: fine
    const on = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      gifts: { money: true },
      upi: { upiId: UPI },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json().celebration).toMatchObject({ gifts: { money: true }, upi: { upiId: UPI } });
    // clearing the only destination while money is on: refused
    for (const upiId of [null, '']) {
      const clear = await req(owner, 'PATCH', `/celebrations/${c.id}`, { upi: { upiId } });
      expect(clear.statusCode).toBe(409);
      expect(clear.json().error.code).toBe('upi_missing');
    }
    // turning money off and clearing it together: fine
    const both = await req(owner, 'PATCH', `/celebrations/${c.id}`, {
      gifts: { money: false },
      upi: { upiId: null },
    });
    expect(both.statusCode).toBe(200);
    expect(both.json().celebration.upi.upiId).toBeNull();
  });

  it('a site that turned money on before stage 7 keeps its other edits, but its gifts page is 404', async () => {
    const owner = await register(t.app, 'LegacyOwner');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $set: { 'gifts.money': true } });
    expect((await req(owner, 'PATCH', `/celebrations/${c.id}`, { title: 'Still editable' })).statusCode).toBe(
      200,
    );
    const page = await pub('GET', `/public/c/${c.slug}/gifts`);
    expect(page.statusCode).toBe(404);
    expect(page.headers['cache-control']).toBe('private, no-store');
  });
});

describe('the UPI QR', () => {
  it('upload → PUT → complete makes it the couple’s QR; the public page gets a 7-day signed URL', async () => {
    const { owner, c } = await site('Qr');
    const up = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/upload`, {
      contentType: 'image/png',
      size: TINY_PNG.byteLength,
    });
    expect(up.statusCode).toBe(201);
    expect(up.json()).toEqual({
      uploadUrl: expect.stringContaining('/api/v1/_local-storage/object?'),
      mediaId: expect.stringMatching(/^[a-f0-9]{24}$/),
      headers: { 'Content-Type': 'image/png', 'Content-Length': String(TINY_PNG.byteLength) },
      expiresAt: expect.any(String),
    });
    const { mediaId, uploadUrl } = up.json();
    const doc = await t.db.celebrationMedia.findOne({ _id: new ObjectId(mediaId) });
    expect(doc).toMatchObject({ album: 'upi_qr', status: 'pending', kind: 'upload', type: 'image' });
    expect(doc!.r2Key).toBe(`celebrations/${c.id}/upi_qr/${mediaId}.png`);

    // completing before the PUT
    const early = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, { mediaId });
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe('media_not_ready');

    expect((await putObject(uploadUrl, TINY_PNG)).statusCode).toBe(204);
    const done = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, { mediaId });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().celebration).toMatchObject({
      upi: { upiId: UPI, payeeName: 'Mira and Arjun', qrMediaId: mediaId },
    });
    expect(done.json().qr).toEqual({ mediaId, url: expect.any(String), expiresAt: expect.any(String) });
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(mediaId) }))?.status).toBe('ready');
    // completing again: the same answer
    expect((await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, { mediaId })).statusCode).toBe(
      200,
    );

    const mine = await req(owner, 'GET', `/celebrations/${c.id}/upi-qr`);
    expect(mine.json().qr.mediaId).toBe(mediaId);

    const page = await pub('GET', `/public/c/${c.slug}/gifts`);
    expect(page.statusCode).toBe(200);
    const { upi } = page.json();
    expect(upi).toEqual({ upiId: UPI, payeeName: 'Mira and Arjun', qrUrl: expect.any(String) });
    const exp = Number(new URL(upi.qrUrl).searchParams.get('exp'));
    expect(Math.abs(exp - t.clock.now().getTime() - 7 * 24 * 60 * 60 * 1000)).toBeLessThan(5_000);
    const img = await t.app.inject({ method: 'GET', url: upi.qrUrl });
    expect(img.statusCode).toBe(200);
    expect(img.rawPayload.equals(TINY_PNG)).toBe(true);
    // never the storage key or the media row's internals
    expect(page.body).not.toContain('r2Key');
  });

  it('replacing the QR deletes the old object; removing it is refused while it is the only destination', async () => {
    const owner = await register(t.app, 'QrSwap');
    const c = await createCelebration(owner);
    const first = await uploadQr(owner, c.id);
    expect((await first.complete()).statusCode).toBe(200);
    const firstKey = `celebrations/${c.id}/upi_qr/${first.mediaId}.png`;
    expect(await t.storage.head(firstKey)).not.toBeNull();

    // money gifts on with only the QR: allowed
    const on = await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { money: true } });
    expect(on.statusCode).toBe(200);

    const second = await uploadQr(owner, c.id);
    const replaced = await second.complete();
    expect(replaced.json().celebration.upi.qrMediaId).toBe(second.mediaId);
    expect(await t.storage.head(firstKey)).toBeNull();
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(first.mediaId) }))?.status).toBe(
      'deleted',
    );

    // the QR is the only destination while money is on
    const refused = await req(owner, 'DELETE', `/celebrations/${c.id}/upi-qr`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('upi_missing');
    expect((await req(owner, 'GET', `/celebrations/${c.id}/upi-qr`)).json().qr.mediaId).toBe(second.mediaId);

    await req(owner, 'PATCH', `/celebrations/${c.id}`, { upi: { upiId: UPI } });
    const removed = await req(owner, 'DELETE', `/celebrations/${c.id}/upi-qr`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({ celebration: { upi: { qrMediaId: null } }, qr: null });
    expect(await t.storage.head(`celebrations/${c.id}/upi_qr/${second.mediaId}.png`)).toBeNull();
    expect((await req(owner, 'GET', `/celebrations/${c.id}/upi-qr`)).json()).toEqual({ qr: null });
    // removing again changes nothing
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/upi-qr`)).statusCode).toBe(200);
  });

  it('checks type, size and content; a failed check discards the upload', async () => {
    const owner = await register(t.app, 'QrCheck');
    const c = await createCelebration(owner);
    const url = `/celebrations/${c.id}/upi-qr/upload`;
    const gif = await req(owner, 'POST', url, { contentType: 'image/gif', size: 10 });
    expect(gif.statusCode).toBe(415);
    expect(gif.json().error.code).toBe('unsupported_media');
    const big = await req(owner, 'POST', url, { contentType: 'image/png', size: UPI_QR_MAX_BYTES + 1 });
    expect(big.statusCode).toBe(413);
    for (const body of [{ contentType: 'image/png', size: 0 }, { contentType: 'image/png' }, { size: 10 }]) {
      expect((await req(owner, 'POST', url, body)).statusCode).toBe(400);
    }

    // not really a PNG
    const fake = Buffer.from('this is not an image, only text padded out to look like a file.....');
    const notPng = await uploadQr(owner, c.id, fake);
    const sniff = await notPng.complete();
    expect(sniff.statusCode).toBe(415);
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(notPng.mediaId) }))?.status).toBe(
      'deleted',
    );
    expect(await t.storage.head(`celebrations/${c.id}/upi_qr/${notPng.mediaId}.png`)).toBeNull();

    // not the declared size
    const up = await req(owner, 'POST', url, { contentType: 'image/png', size: TINY_PNG.byteLength + 5 });
    await putObject(up.json().uploadUrl, TINY_PNG);
    const mismatch = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, {
      mediaId: up.json().mediaId,
    });
    expect(mismatch.statusCode).toBe(400);

    // over 2 MB once uploaded (the size is checked on complete, whatever was declared)
    const huge = Buffer.concat([TINY_PNG, Buffer.alloc(UPI_QR_MAX_BYTES)]);
    const up2 = await req(owner, 'POST', url, { contentType: 'image/png', size: UPI_QR_MAX_BYTES });
    await putObject(up2.json().uploadUrl, huge);
    const tooBig = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, {
      mediaId: up2.json().mediaId,
    });
    expect(tooBig.statusCode).toBe(413);
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(up2.json().mediaId) }))?.status).toBe(
      'deleted',
    );

    // a JPEG declared as PNG
    const jpegBytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1,
    ]);
    const wrong = await uploadQr(owner, c.id, jpegBytes);
    expect((await wrong.complete()).statusCode).toBe(415);

    // a new upload discards an abandoned pending one
    const a = await req(owner, 'POST', url, { contentType: 'image/webp', size: 100 });
    const b = await req(owner, 'POST', url, { contentType: 'image/jpeg', size: 100 });
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(a.json().mediaId) }))?.status).toBe(
      'deleted',
    );
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(b.json().mediaId) }))?.r2Key).toMatch(
      /\.jpg$/,
    );
    // unknown or another celebration's media id
    const other = await createCelebration(owner, { title: 'Other', partnerNames: { a: 'O', b: 'P' } });
    const theirs = await uploadQr(owner, other.id);
    const cross = await req(owner, 'POST', `/celebrations/${c.id}/upi-qr/complete`, {
      mediaId: theirs.mediaId,
    });
    expect(cross.statusCode).toBe(404);
  });
});

describe('goals (owner)', () => {
  it('creates goals with defaults, in order, validates, and PATCH honours expectedVersion', async () => {
    const { owner, c } = await site('Goals');
    const g = await addGoal(owner, c.id, {
      title: '  Honeymoon in Goa ',
      description: 'Beach days',
      imageUrl: 'https://img.example/goa.jpg',
      targetPaise: 5_000_000,
    });
    expect(g).toEqual({
      id: expect.any(String),
      celebrationId: c.id,
      title: 'Honeymoon in Goa',
      description: 'Beach days',
      imageUrl: 'https://img.example/goa.jpg',
      imageMediaId: null,
      targetPaise: 5_000_000,
      confirmedPaise: 0,
      status: 'active',
      progressDisplay: 'amount',
      order: 0,
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    const second = await addGoal(owner, c.id, { title: 'Sofa', status: 'hidden', progressDisplay: 'none' });
    expect(second).toMatchObject({ order: 1, targetPaise: null, status: 'hidden', progressDisplay: 'none' });

    for (const body of [
      { title: '' },
      { title: 'x'.repeat(121) },
      { title: 'A', targetPaise: 99 },
      { title: 'A', targetPaise: 100.5 },
      { title: 'A', imageUrl: 'http://img.example/a.jpg' },
      { title: 'A', status: 'open' },
      { title: 'A', progressDisplay: 'bar' },
      { title: 'A', confirmedPaise: 100 },
      { title: 'A', description: 'x'.repeat(1001) },
    ]) {
      const res = await req(owner, 'POST', `/celebrations/${c.id}/gifts/goals`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }

    const url = `/celebrations/${c.id}/gifts/goals/${g.id}`;
    const patched = await req(owner, 'PATCH', url, {
      title: 'Goa trip',
      description: '',
      targetPaise: null,
      progressDisplay: 'percent',
      expectedVersion: 1,
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().goal).toMatchObject({
      title: 'Goa trip',
      description: null,
      targetPaise: null,
      progressDisplay: 'percent',
      version: 2,
    });
    const stale = await req(owner, 'PATCH', url, { title: 'Late', expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({ code: 'version_conflict', details: { goal: { version: 2 } } });
    expect((await req(owner, 'PATCH', url, { confirmedPaise: 999 })).statusCode).toBe(400);

    const reorder = await req(owner, 'POST', `/celebrations/${c.id}/gifts/goals/reorder`, {
      goalIds: [second.id, g.id],
    });
    expect(reorder.json().goals.map((x: Json) => x.id)).toEqual([second.id, g.id]);
    for (const goalIds of [[g.id], [g.id, g.id], [g.id, new ObjectId().toHexString()]]) {
      expect(
        (await req(owner, 'POST', `/celebrations/${c.id}/gifts/goals/reorder`, { goalIds })).statusCode,
      ).toBe(400);
    }
    const list = await req(owner, 'GET', `/celebrations/${c.id}/gifts/goals`);
    expect(list.json().goals.map((x: Json) => x.title)).toEqual(['Sofa', 'Goa trip']);
  });

  it(`at most ${MAX_GIFT_GOALS} goals per celebration (409 limit_reached)`, async () => {
    const { owner, c } = await site('GoalCap');
    const now = new Date();
    await t.db.giftGoals.insertMany(
      Array.from({ length: MAX_GIFT_GOALS }, (_, i) => ({
        _id: new ObjectId(),
        celebrationId: new ObjectId(c.id),
        title: `G${i}`,
        description: null,
        imageUrl: null,
        targetPaise: null,
        confirmedPaise: 0,
        status: 'active' as const,
        progressDisplay: 'amount' as const,
        order: i,
        version: 1,
        updatedBy: new ObjectId(owner.user.id),
        createdAt: now,
        updatedAt: now,
      })),
    );
    const res = await req(owner, 'POST', `/celebrations/${c.id}/gifts/goals`, { title: 'One more' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('limit_reached');
  });

  it('a goal with any pledge is never deleted (409 has_pledges); one without is', async () => {
    const { owner, c } = await site('GoalDel');
    const empty = await addGoal(owner, c.id, { title: 'Empty' });
    const used = await addGoal(owner, c.id, { title: 'Used' });
    const p = await pledgeOk(c.slug, { goalId: used.id });
    // even a withdrawn pledge is money history
    await pub('POST', '/public/gifts/withdraw', { manageToken: p.manageToken });
    const blocked = await req(owner, 'DELETE', `/celebrations/${c.id}/gifts/goals/${used.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toMatchObject({ code: 'has_pledges', details: { pledges: 1 } });
    expect(await goalDoc(used.id)).not.toBeNull();
    // closing or hiding it is the way
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}/gifts/goals/${used.id}`, { status: 'hidden' }))
        .statusCode,
    ).toBe(200);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/gifts/goals/${empty.id}`)).statusCode).toBe(
      204,
    );
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/gifts/goals/${empty.id}`)).statusCode).toBe(
      404,
    );
  });
});

describe('POST /public/gifts/pledge', () => {
  it('records a pending pledge for a public guest; tokens are stored only as hashes', async () => {
    const { owner, c } = await site('Pledge');
    const goal = await addGoal(owner, c.id, { title: 'Goa trip' });
    const res = await pledge(c.slug, {
      goalId: goal.id,
      amountPaise: 210_000,
      message: '  Have fun!  ',
      guestReference: ' 482913 ',
      name: ' Neha Verma ',
      email: 'Neha@Example.test',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['manageToken', 'pledge', 'responseToken']);
    expect(body.pledge).toEqual({
      id: expect.stringMatching(/^[a-f0-9]{24}$/),
      goalId: goal.id,
      goalTitle: 'Goa trip',
      amountPaise: 210_000,
      status: 'pending',
      createdAt: expect.any(String),
    });
    expect(body.manageToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(body.responseToken).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const stored = await pledgeDoc(body.pledge.id);
    expect(stored).toMatchObject({
      status: 'pending',
      method: 'upi_direct',
      via: 'public',
      message: 'Have fun!',
      guestReference: '482913',
      amountPaise: 210_000,
      decidedBy: null,
      decidedAt: null,
      version: 1,
      manageTokenHash: sha256Hex(body.manageToken),
    });
    expect(JSON.stringify(stored)).not.toContain(body.manageToken);
    expect(await t.db.guests.findOne({ _id: stored!.guestId! })).toMatchObject({
      name: 'Neha Verma',
      email: 'neha@example.test',
      source: 'public_rsvp',
      responseTokenHash: sha256Hex(body.responseToken),
    });
    // a pledge never moves the confirmed amount
    expect((await goalDoc(goal.id))?.confirmedPaise).toBe(0);
  });

  it('a pledge can never be created received: the body has no status, and amounts are bounded', async () => {
    const { c } = await site('PledgeRules');
    for (const status of ['received', 'rejected', 'pending']) {
      const res = await pledge(c.slug, { status });
      expect(res.statusCode).toBe(400);
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
    for (const extra of [
      { amountPaise: MIN_PLEDGE_PAISE - 1 },
      { amountPaise: MAX_PLEDGE_PAISE + 1 },
      { amountPaise: 1000.5 },
      { amountPaise: '1000' },
      { message: 'x'.repeat(501) },
      { guestReference: 'x'.repeat(41) },
      { idempotencyKey: 'not-a-uuid' },
      { goalId: 'nope' },
      { method: 'gateway' },
      { decidedBy: new ObjectId().toHexString() },
    ]) {
      expect((await pledge(c.slug, extra)).statusCode, JSON.stringify(extra)).toBe(400);
    }
    // who: name and phone or email
    const anon = await pledge(c.slug, { name: '', phone: '' });
    expect(anon.statusCode).toBe(400);
    expect(
      anon
        .json()
        .error.details.map((d: Json) => d.path)
        .sort(),
    ).toEqual(['/name', '/phone']);
    expect((await pledge(c.slug, { amountPaise: MIN_PLEDGE_PAISE })).statusCode).toBe(201);
    expect((await pledge(c.slug, { amountPaise: MAX_PLEDGE_PAISE })).statusCode).toBe(201);
    expect(await t.db.contributions.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(2);
    expect(
      await t.db.contributions.countDocuments({
        celebrationId: new ObjectId(c.id),
        status: { $ne: 'pending' },
      }),
    ).toBe(0);
  });

  it('General gift, personal links, and one guest per browser shared with RSVP', async () => {
    const { owner, c } = await site('PledgeWho');
    const general = await pledgeOk(c.slug, { goalId: null });
    expect(general.json.pledge).toMatchObject({ goalId: null, goalTitle: null });
    expect((await pledgeDoc(general.id))?.goalId).toBeNull();

    // the response token reuses the guest: no name needed
    const again = await pledgeOk(c.slug, {
      name: undefined,
      phone: undefined,
      responseToken: general.json.responseToken,
    });
    expect(again.json.responseToken).toBe(general.json.responseToken);
    expect((await pledgeDoc(again.id))?.guestId).toEqual((await pledgeDoc(general.id))?.guestId);

    // a personal link pledges as that guest (via personal); another site's link is 404
    const g = await addGuest(owner, c.id, { name: 'Linked Guest' });
    const token = await makeLink(owner, c.id, g.id);
    const personal = await pledgeOk(c.slug, { token, name: 'Ignored' });
    expect(personal.json.responseToken).toBeNull();
    expect(await pledgeDoc(personal.id)).toMatchObject({ via: 'personal', guestId: new ObjectId(g.id) });
    const other = await site('PledgeWhoOther');
    expect((await pledge(other.c.slug, { token })).statusCode).toBe(404);
    expect((await pledge(c.slug, { token: 'x'.repeat(32) })).statusCode).toBe(404);
  });

  it('409 goal_closed for a closed goal; 404 for hidden, unknown or foreign goals', async () => {
    const { owner, c } = await site('PledgeGoal');
    const closed = await addGoal(owner, c.id, { title: 'Closed', status: 'closed' });
    const hidden = await addGoal(owner, c.id, { title: 'Hidden', status: 'hidden' });
    const res = await pledge(c.slug, { goalId: closed.id });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('goal_closed');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect((await pledge(c.slug, { goalId: hidden.id })).statusCode).toBe(404);
    expect((await pledge(c.slug, { goalId: new ObjectId().toHexString() })).statusCode).toBe(404);
    const other = await site('PledgeGoalOther');
    const theirs = await addGoal(other.owner, other.c.id);
    expect((await pledge(c.slug, { goalId: theirs.id })).statusCode).toBe(404);
    // nothing was stored, not even a guest
    expect(await t.db.contributions.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
  });

  it('idempotent: a repeat returns the first pledge (200, tokens null), also under a race', async () => {
    const { c } = await site('PledgeIdem');
    const key = randomUUID();
    const first = await pledge(c.slug, { idempotencyKey: key });
    expect(first.statusCode).toBe(201);
    const repeat = await pledge(c.slug, { idempotencyKey: key, amountPaise: 999_900 });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toEqual({ pledge: first.json().pledge, manageToken: null, responseToken: null });

    const raceKey = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => pledge(c.slug, { idempotencyKey: raceKey, name: 'Racer' })),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.json().pledge.id)).size).toBe(1);
    expect(results.filter((r) => r.json().manageToken !== null)).toHaveLength(1);
    expect(await t.db.contributions.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(2);
    expect(await t.db.guests.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(2);
  });

  it('honeypot: a believable 201, nothing stored', async () => {
    const { c } = await site('PledgeHoney');
    const res = await pledge(c.slug, { website: 'http://spam.example' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      pledge: {
        id: expect.any(String),
        goalId: null,
        goalTitle: null,
        amountPaise: 110_100,
        status: 'pending',
        createdAt: expect.any(String),
      },
      manageToken: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
      responseToken: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
    });
    expect(await t.db.contributions.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(
      (await pub('POST', '/public/gifts/withdraw', { manageToken: res.json().manageToken })).statusCode,
    ).toBe(404);
  });

  it('every public route is 404 (no-store) unless the site is published and money gifts are on', async () => {
    const { owner, c } = await site('PubOff', { money: false });
    const p = { slug: c.slug, amountPaise: 1000, idempotencyKey: randomUUID(), name: 'A', phone: '1' };
    const check = async (expected: number) => {
      for (const res of [
        await pub('GET', `/public/c/${c.slug}/gifts`),
        await pub('POST', '/public/gifts/pledge', { ...p, idempotencyKey: randomUUID() }),
        await pub('GET', `/public/gifts/mine?slug=${c.slug}`),
      ]) {
        expect(res.statusCode).toBe(expected);
        expect(res.headers['cache-control']).toBe('private, no-store');
      }
    };
    await check(404);
    await req(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { money: true } });
    const page = await pub('GET', `/public/c/${c.slug}/gifts`);
    expect(page.statusCode).toBe(200);
    const made = await pledgeOk(c.slug);
    await req(owner, 'POST', `/celebrations/${c.id}/unpublish`);
    await check(404);
    expect((await pub('POST', '/public/gifts/withdraw', { manageToken: made.manageToken })).statusCode).toBe(
      404,
    );
    expect((await pub('GET', '/public/c/no-such-site/gifts')).statusCode).toBe(404);
    // the site page itself is unaffected
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    expect((await pub('GET', `/public/c/${c.slug}`)).statusCode).toBe(200);
  });
});

describe('the public gifts page (decision D6)', () => {
  it('lists active and closed goals in order with progress as the couple chose; never hidden ones', async () => {
    const { owner, c } = await site('Page');
    const amount = await addGoal(owner, c.id, { title: 'Amount', targetPaise: 300_000 });
    const percent = await addGoal(owner, c.id, {
      title: 'Percent',
      targetPaise: 300_000,
      progressDisplay: 'percent',
    });
    const none = await addGoal(owner, c.id, { title: 'None', progressDisplay: 'none' });
    const noTarget = await addGoal(owner, c.id, { title: 'No target', progressDisplay: 'percent' });
    await addGoal(owner, c.id, { title: 'Secret goal', status: 'hidden' });
    const closed = await addGoal(owner, c.id, { title: 'Closed', status: 'closed', targetPaise: 1000 });

    for (const g of [amount, percent, none, noTarget]) {
      const p = await pledgeOk(c.slug, { goalId: g.id, amountPaise: 100_000 });
      expect((await mark(owner, c.id, p.id, 'received')).statusCode).toBe(200);
    }
    const res = await pub('GET', `/public/c/${c.slug}/gifts`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      upi: { upiId: UPI, payeeName: 'Mira and Arjun', qrUrl: null },
      goals: [
        {
          id: amount.id,
          title: 'Amount',
          description: null,
          imageUrl: null,
          targetPaise: 300_000,
          closed: false,
          progress: { confirmedPaise: 100_000, targetPaise: 300_000 },
        },
        {
          id: percent.id,
          title: 'Percent',
          description: null,
          imageUrl: null,
          targetPaise: null, // hidden: target × percent would reveal the confirmed amount
          closed: false,
          progress: { percent: 33 }, // 33.33… rounded down
        },
        {
          id: none.id,
          title: 'None',
          description: null,
          imageUrl: null,
          targetPaise: null,
          closed: false,
          progress: null,
        },
        {
          id: noTarget.id,
          title: 'No target',
          description: null,
          imageUrl: null,
          targetPaise: null,
          closed: false,
          progress: null,
        },
        {
          id: closed.id,
          title: 'Closed',
          description: null,
          imageUrl: null,
          targetPaise: 1000,
          closed: true,
          progress: { confirmedPaise: 0, targetPaise: 1000 },
        },
      ],
    });
    expect(res.body).not.toContain('Secret goal');

    // percent caps at 100 when more than the target arrives
    const over = await pledgeOk(c.slug, { goalId: percent.id, amountPaise: 900_000 });
    await mark(owner, c.id, over.id, 'received');
    const after = await pub('GET', `/public/c/${c.slug}/gifts`);
    expect(after.json().goals[1].progress).toEqual({ percent: 100 });
  });

  it('never shows other guests’ names, amounts, messages, references, counts or pending sums; progress moves only on received', async () => {
    const { owner, c } = await site('Privacy');
    const goal = await addGoal(owner, c.id, { title: 'Home', targetPaise: 10_000_000 });
    const neha = await pledgeOk(c.slug, {
      goalId: goal.id,
      amountPaise: 777_123,
      name: 'Neha Verma',
      email: 'neha.private@example.test',
      message: 'Secret love note',
      guestReference: 'REF991177',
    });
    const ravi = await pledgeOk(c.slug, {
      goalId: goal.id,
      amountPaise: 888_457,
      name: 'Ravi Kumar',
      phone: '98765 43210',
      message: 'From the Kumars',
      guestReference: 'REF552244',
    });
    const general = await pledgeOk(c.slug, { amountPaise: 654_329, name: 'Gita General', phone: '555' });

    const secrets = [
      'Neha',
      'neha.private',
      'Ravi',
      '98765',
      'Gita',
      'Secret love note',
      'From the Kumars',
      'REF991177',
      'REF552244',
      '777123',
      '888457',
      '654329',
      '1665580', // pending sum of the goal
      '2319909', // pending sum of everything
      'pending',
      'pendingPaise',
      'pendingCount',
      'count',
      'guest',
      'message',
      'manageToken',
      'amountPaise',
    ];
    const expectNoSecrets = (body: string, allowed: string[] = []) => {
      for (const s of secrets) if (!allowed.includes(s)) expect(body, s).not.toContain(s);
    };
    const progress = async () => {
      const res = await pub('GET', `/public/c/${c.slug}/gifts`);
      expect(res.statusCode).toBe(200);
      return { body: res.body, progress: res.json().goals[0].progress };
    };

    // all pending: nothing shows
    let page = await progress();
    expect(page.progress).toEqual({ confirmedPaise: 0, targetPaise: 10_000_000 });
    expectNoSecrets(page.body);

    // received: only the confirmed amount moves (and it is the couple's total, not a list)
    expect((await mark(owner, c.id, neha.id, 'received')).statusCode).toBe(200);
    page = await progress();
    expect(page.progress).toEqual({ confirmedPaise: 777_123, targetPaise: 10_000_000 });
    expectNoSecrets(page.body, ['777123']);

    // back to pending: progress goes back down
    expect((await mark(owner, c.id, neha.id, 'pending')).statusCode).toBe(200);
    page = await progress();
    expect(page.progress.confirmedPaise).toBe(0);

    // received again, then rejected: up, then down
    await mark(owner, c.id, neha.id, 'received');
    await mark(owner, c.id, ravi.id, 'received');
    expect((await progress()).progress.confirmedPaise).toBe(777_123 + 888_457);
    await mark(owner, c.id, ravi.id, 'rejected');
    expect((await progress()).progress.confirmedPaise).toBe(777_123);
    // a received General gift never shows on any goal
    await mark(owner, c.id, general.id, 'received');
    page = await progress();
    expect(page.progress.confirmedPaise).toBe(777_123);
    expectNoSecrets(page.body, ['777123']);

    // a guest's own list holds only their own pledges
    const mineRavi = await pub('GET', `/public/gifts/mine?slug=${c.slug}&manageTokens=${ravi.manageToken}`);
    expect(mineRavi.json().pledges.map((p: Json) => p.id)).toEqual([ravi.id]);
    expect(mineRavi.body).not.toContain('777123');
    expect(mineRavi.body).not.toContain('Neha');
    expect(mineRavi.body).not.toContain('Secret love note');
    expect(mineRavi.body).not.toContain('REF');
  });
});

describe('the couple confirms: status changes and confirmedPaise', () => {
  it('walks every transition; confirmedPaise is exact at each step and only received counts', async () => {
    const { owner, c } = await site('Status');
    const goal = await addGoal(owner, c.id, { title: 'Trip', targetPaise: 1_000_000 });
    const p = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 250_000 });
    const other = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 40_000 });
    const confirmed = async () => (await goalDoc(goal.id))!.confirmedPaise;

    const steps: [string, number][] = [
      ['received', 250_000], // pending → received: +
      ['rejected', 0], // received → rejected: −
      ['received', 250_000], // rejected → received: +
      ['pending', 0], // received → pending: −
      ['rejected', 0], // pending → rejected: nothing
      ['pending', 0], // rejected → pending: nothing
      ['received', 250_000],
    ];
    let version = 1;
    for (const [status, expected] of steps) {
      const res = await mark(owner, c.id, p.id, status);
      expect(res.statusCode, status).toBe(200);
      version++;
      expect(res.json().pledge).toMatchObject({ status, version, decidedBy: owner.user.id });
      expect(res.json().pledge.decidedAt).toEqual(expect.any(String));
      expect(await confirmed(), status).toBe(expected);
      await expectConfirmedExact(c.id);
    }
    // the same status again: a no-op (no double count, version unchanged)
    const same = await mark(owner, c.id, p.id, 'received');
    expect(same.statusCode).toBe(200);
    expect(same.json().pledge.version).toBe(version);
    expect(await confirmed()).toBe(250_000);

    // a stale expectedVersion
    const stale = await mark(owner, c.id, p.id, 'rejected', { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({ code: 'version_conflict', details: { pledge: { version } } });
    expect((await mark(owner, c.id, p.id, 'rejected', { expectedVersion: version })).statusCode).toBe(200);
    expect(await confirmed()).toBe(0);

    // withdrawn is final, and no one sets it through PATCH
    expect((await mark(owner, c.id, other.id, 'withdrawn')).statusCode).toBe(400);
    expect((await pub('POST', '/public/gifts/withdraw', { manageToken: other.manageToken })).statusCode).toBe(
      200,
    );
    for (const status of ['received', 'rejected', 'pending']) {
      const res = await mark(owner, c.id, other.id, status);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({ code: 'pledge_withdrawn', details: { status: 'withdrawn' } });
    }
    expect(await confirmed()).toBe(0);
    await expectConfirmedExact(c.id);
    expect((await mark(owner, c.id, new ObjectId().toHexString(), 'received')).statusCode).toBe(404);
  });

  it('concurrent PATCHes never double count', async () => {
    const { owner, c } = await site('Race');
    const goal = await addGoal(owner, c.id, { title: 'Race' });
    const p = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 123_400 });
    const same = await Promise.all(Array.from({ length: 10 }, () => mark(owner, c.id, p.id, 'received')));
    expect(same.every((r) => r.statusCode === 200)).toBe(true);
    expect((await goalDoc(goal.id))!.confirmedPaise).toBe(123_400);
    expect((await pledgeDoc(p.id))!.version).toBe(2);

    // flips racing each other: whatever wins, the counter matches the final status
    const q = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 50_000 });
    const mixed = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        mark(owner, c.id, i % 2 === 0 ? q.id : p.id, ['received', 'rejected', 'pending'][i % 3]!),
      ),
    );
    expect(mixed.every((r) => r.statusCode === 200)).toBe(true);
    await expectConfirmedExact(c.id);
  });

  it('a guest withdraws only while pending', async () => {
    const { owner, c } = await site('Withdraw');
    const goal = await addGoal(owner, c.id);
    const p = await pledgeOk(c.slug, { goalId: goal.id });
    const w = await pub('POST', '/public/gifts/withdraw', { manageToken: p.manageToken });
    expect(w.statusCode).toBe(200);
    expect(w.headers['cache-control']).toBe('private, no-store');
    expect(w.json().pledge).toMatchObject({ id: p.id, status: 'withdrawn' });
    const again = await pub('POST', '/public/gifts/withdraw', { manageToken: p.manageToken });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatchObject({
      code: 'pledge_not_pending',
      details: { status: 'withdrawn' },
    });

    const r = await pledgeOk(c.slug, { goalId: goal.id });
    await mark(owner, c.id, r.id, 'received');
    const late = await pub('POST', '/public/gifts/withdraw', { manageToken: r.manageToken });
    expect(late.statusCode).toBe(409);
    expect(late.json().error.details.status).toBe('received');
    const rej = await pledgeOk(c.slug, { goalId: goal.id });
    await mark(owner, c.id, rej.id, 'rejected');
    expect((await pub('POST', '/public/gifts/withdraw', { manageToken: rej.manageToken })).statusCode).toBe(
      409,
    );
    for (const manageToken of ['x'.repeat(32), 'short']) {
      expect((await pub('POST', '/public/gifts/withdraw', { manageToken })).statusCode).toBe(404);
    }
    await expectConfirmedExact(c.id);
  });

  it('mine lists the visitor’s own pledges with every status, by manage tokens, personal link or response token', async () => {
    const { owner, c } = await site('Mine');
    const goal = await addGoal(owner, c.id, { title: 'Car' });
    const a = await pledgeOk(c.slug, { goalId: goal.id });
    const b = await pledgeOk(c.slug, {
      responseToken: a.json.responseToken,
      name: undefined,
      phone: undefined,
    });
    await mark(owner, c.id, a.id, 'received');
    const g = await addGuest(owner, c.id, { name: 'Linky' });
    const token = await makeLink(owner, c.id, g.id);
    const viaLink = await pledgeOk(c.slug, { token });
    const stranger = await pledgeOk(c.slug, { name: 'Stranger', phone: '42' });

    const byTokens = await pub(
      'GET',
      `/public/gifts/mine?slug=${c.slug}&manageTokens=${a.manageToken},${b.manageToken},junk`,
    );
    expect(byTokens.statusCode).toBe(200);
    expect(byTokens.headers['cache-control']).toBe('private, no-store');
    expect(byTokens.json().pledges).toEqual([
      expect.objectContaining({ id: a.id, status: 'received', goalTitle: 'Car' }),
      expect.objectContaining({ id: b.id, status: 'pending', goalTitle: null }),
    ]);
    const byResponse = await pub(
      'GET',
      `/public/gifts/mine?slug=${c.slug}&responseToken=${a.json.responseToken}`,
    );
    expect(byResponse.json().pledges.map((p: Json) => p.id)).toEqual([a.id, b.id]);
    const byLink = await pub('GET', `/public/gifts/mine?slug=${c.slug}&token=${token}`);
    expect(byLink.json().pledges.map((p: Json) => p.id)).toEqual([viaLink.id]);
    const nothing = await pub('GET', `/public/gifts/mine?slug=${c.slug}`);
    expect(nothing.json()).toEqual({ pledges: [] });
    for (const res of [byTokens, byResponse, byLink]) expect(res.body).not.toContain(stranger.id);
    expect((await pub('GET', '/public/gifts/mine')).statusCode).toBe(400);
  });
});

describe('owner: pledges, summary and CSV', () => {
  it('lists pledges newest first with goal and guest, filters by status and goal, and pages', async () => {
    const { owner, c } = await site('List');
    const goal = await addGoal(owner, c.id, { title: 'Bike' });
    const one = await pledgeOk(c.slug, { goalId: goal.id, name: 'First', email: 'first@example.test' });
    t.clock.advance(1000);
    const two = await pledgeOk(c.slug, { name: 'Second', phone: '22' });
    t.clock.advance(1000);
    const three = await pledgeOk(c.slug, { goalId: goal.id, name: 'Third', phone: '33', message: 'Hi' });
    await mark(owner, c.id, three.id, 'received');

    const all = await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges`);
    expect(all.statusCode).toBe(200);
    expect(all.headers['cache-control']).toBe('private, no-store');
    const items = all.json().items;
    expect(items.map((i: Json) => (i.pledge as Json).id)).toEqual([three.id, two.id, one.id]);
    expect(items[0]).toEqual({
      pledge: expect.objectContaining({ id: three.id, status: 'received', message: 'Hi', goalId: goal.id }),
      goal: { id: goal.id, title: 'Bike' },
      guest: { id: expect.any(String), name: 'Third', phone: '33', email: null, household: null },
    });
    expect(items[1].goal).toBeNull();
    expect(JSON.stringify(items)).not.toContain('manageTokenHash');
    expect(JSON.stringify(items)).not.toContain('idempotencyKey');

    const ids = async (q: string) =>
      (await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges?${q}`))
        .json()
        .items.map((i: Json) => (i.pledge as Json).id);
    expect(await ids('status=received')).toEqual([three.id]);
    expect(await ids('status=pending')).toEqual([two.id, one.id]);
    expect(await ids(`goalId=${goal.id}`)).toEqual([three.id, one.id]);
    expect(await ids('goalId=general')).toEqual([two.id]);
    const page1 = await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges?limit=2`);
    expect(page1.json().items).toHaveLength(2);
    const page2 = await req(
      owner,
      'GET',
      `/celebrations/${c.id}/gifts/pledges?limit=2&cursor=${page1.json().nextCursor}`,
    );
    expect(page2.json()).toEqual({
      items: [expect.objectContaining({ goal: expect.anything() })],
      nextCursor: null,
    });
    for (const q of ['status=lost', 'goalId=abc', 'cursor=garbage', 'limit=0']) {
      expect((await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges?${q}`)).statusCode, q).toBe(400);
    }
  });

  it('summary totals received, pending and the rest, per goal and General gift', async () => {
    const { owner, c } = await site('Summary');
    const goal = await addGoal(owner, c.id, { title: 'Fridge', targetPaise: 5_000_000 });
    const empty = await addGoal(owner, c.id, { title: 'Empty', status: 'hidden' });
    const a = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 100_000 });
    const b = await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 20_000 });
    await pledgeOk(c.slug, { goalId: goal.id, amountPaise: 3_000 });
    const d = await pledgeOk(c.slug, { amountPaise: 400 });
    const e = await pledgeOk(c.slug, { amountPaise: 50_000 });
    await pledgeOk(c.slug, { amountPaise: 6_000 });
    await mark(owner, c.id, a.id, 'received');
    await mark(owner, c.id, b.id, 'rejected');
    await mark(owner, c.id, d.id, 'received');
    await pub('POST', '/public/gifts/withdraw', { manageToken: e.manageToken });

    const res = await req(owner, 'GET', `/celebrations/${c.id}/gifts/summary`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      confirmedPaise: 100_400,
      pendingCount: 2,
      pendingPaise: 9_000,
      receivedCount: 2,
      rejectedCount: 1,
      withdrawnCount: 1,
      perGoal: [
        {
          goalId: goal.id,
          title: 'Fridge',
          status: 'active',
          targetPaise: 5_000_000,
          confirmedPaise: 100_000,
          pendingCount: 1,
          pendingPaise: 3_000,
          receivedCount: 1,
          rejectedCount: 1,
          withdrawnCount: 0,
        },
        {
          goalId: empty.id,
          title: 'Empty',
          status: 'hidden',
          targetPaise: null,
          confirmedPaise: 0,
          pendingCount: 0,
          pendingPaise: 0,
          receivedCount: 0,
          rejectedCount: 0,
          withdrawnCount: 0,
        },
        {
          goalId: null,
          title: null,
          status: null,
          targetPaise: null,
          confirmedPaise: 400,
          pendingCount: 1,
          pendingPaise: 6_000,
          receivedCount: 1,
          rejectedCount: 0,
          withdrawnCount: 1,
        },
      ],
    });
  });

  it('exports every pledge as CSV with the stage 5 rules: BOM, quoting and the formula guard', async () => {
    const { owner, c } = await site('Csv');
    const goal = await addGoal(owner, c.id, { title: 'Goa, beach' });
    const a = await pledgeOk(c.slug, {
      goalId: goal.id,
      amountPaise: 110_000,
      name: 'Asha "AJ" Rao',
      phone: null,
      email: 'asha@example.test',
      message: '=HYPERLINK("http://evil.example")',
      guestReference: '+4821',
    });
    t.clock.advance(1000);
    await pledgeOk(c.slug, {
      amountPaise: 50_105,
      name: 'Bina',
      phone: '-123',
      message: 'Line one\nline two',
    });
    await mark(owner, c.id, a.id, 'received');

    const res = await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges/export.csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${c.slug}-money-gifts.csv"`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const text = res.body;
    expect(text.startsWith('﻿')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Pledged at,Goal,Amount (₹),Status,Guest,Household,Phone,Email,UPI reference,Message,Via,Decided by,Decided at',
    );
    expect(lines[1]).toContain(',"Goa, beach",1100.00,Received,"Asha ""AJ"" Rao",,,asha@example.test,');
    expect(lines[1]).toContain(`,'+4821,"'=HYPERLINK(""http://evil.example"")",Public page,CsvOwner,`);
    expect(text).toContain(
      ',General gift,501.05,Waiting for you to confirm,Bina,,\'-123,,,"Line one\nline two",Public page,,',
    );
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text).not.toContain(a.manageToken);
  });
});

describe('access, cascades and export', () => {
  it('the partner manages money gifts; a stranger gets 404 and no token 401 on every owner route', async () => {
    const owner = await register(t.app, 'GiftOwner');
    const partner = await register(t.app, 'GiftPartner');
    await pair(t.app, owner, partner);
    const stranger = await register(t.app, 'GiftStranger');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id);
    await req(owner, 'POST', `/celebrations/${c.id}/publish`);
    const on = await req(partner, 'PATCH', `/celebrations/${c.id}`, {
      gifts: { money: true },
      upi: { upiId: UPI },
    });
    expect(on.statusCode).toBe(200);
    const created = await req(partner, 'POST', `/celebrations/${c.id}/gifts/goals`, {
      title: 'Partner goal',
    });
    expect(created.statusCode).toBe(201);
    const goalId = created.json().goal.id;
    const p = await pledgeOk(c.slug, { goalId, name: 'Asha Secret', phone: '777' });
    const qr = await uploadQr(partner, c.id);
    expect((await qr.complete()).statusCode).toBe(200);

    const calls: [Method, string, Json?][] = [
      ['GET', `/celebrations/${c.id}/gifts/goals`],
      ['POST', `/celebrations/${c.id}/gifts/goals`, { title: 'X' }],
      ['PATCH', `/celebrations/${c.id}/gifts/goals/${goalId}`, { title: 'Y' }],
      ['POST', `/celebrations/${c.id}/gifts/goals/reorder`, { goalIds: [goalId] }],
      ['GET', `/celebrations/${c.id}/gifts/pledges`],
      ['GET', `/celebrations/${c.id}/gifts/pledges/export.csv`],
      ['PATCH', `/celebrations/${c.id}/gifts/pledges/${p.id}`, { status: 'received' }],
      ['GET', `/celebrations/${c.id}/gifts/summary`],
      ['GET', `/celebrations/${c.id}/upi-qr`],
      ['POST', `/celebrations/${c.id}/upi-qr/upload`, { contentType: 'image/png', size: 10 }],
      ['POST', `/celebrations/${c.id}/upi-qr/complete`, { mediaId: qr.mediaId }],
      ['DELETE', `/celebrations/${c.id}/upi-qr`],
      ['DELETE', `/celebrations/${c.id}/gifts/goals/${goalId}`],
    ];
    for (const [method, url, body] of calls) {
      const res = await req(stranger, method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body).not.toContain('Asha');
    }
    for (const [method, url, body] of calls) {
      expect((await req(null, method, url, body)).statusCode, `${method} ${url}`).toBe(401);
    }
    expect(await pledgeDoc(p.id)).toMatchObject({ status: 'pending' });
    // the partner can do it all (but the goal delete, which has a pledge, and a second goal)
    for (const [method, url, body] of calls.filter(
      ([m, u]) => !(m === 'POST' && u.endsWith('/goals')) && !(m === 'DELETE' && u.includes('/goals/')),
    )) {
      expect((await req(partner, method, url, body)).statusCode, `${method} ${url}`).toBeLessThan(300);
    }
    expect((await goalDoc(goalId))!.confirmedPaise).toBe(110_100);
  });

  it('deleting a guest keeps their pledges with guestId null; counters do not move', async () => {
    const { owner, c } = await site('GuestDel');
    const goal = await addGoal(owner, c.id);
    const g = await addGuest(owner, c.id, { name: 'Leaving Guest' });
    const token = await makeLink(owner, c.id, g.id);
    const kept = await pledgeOk(c.slug, { goalId: goal.id, token, amountPaise: 300_000, message: 'Stays' });
    const pending = await pledgeOk(c.slug, { token, amountPaise: 10_000 });
    await mark(owner, c.id, kept.id, 'received');

    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/guests/${g.id}`)).statusCode).toBe(204);
    expect(await pledgeDoc(kept.id)).toMatchObject({
      guestId: null,
      status: 'received',
      amountPaise: 300_000,
      message: 'Stays',
    });
    expect((await pledgeDoc(pending.id))?.guestId).toBeNull();
    expect((await goalDoc(goal.id))!.confirmedPaise).toBe(300_000);
    const list = await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges`);
    expect(list.json().items.map((i: Json) => i.guest)).toEqual([null, null]);
    expect(list.body).not.toContain('Leaving Guest');
    const csv = await req(owner, 'GET', `/celebrations/${c.id}/gifts/pledges/export.csv`);
    expect(csv.body).toContain('Removed guest');
    expect(csv.body).not.toContain('Leaving Guest');
    // the manage token still shows the guest their own pledge
    const mine = await pub('GET', `/public/gifts/mine?slug=${c.slug}&manageTokens=${kept.manageToken}`);
    expect(mine.json().pledges).toEqual([expect.objectContaining({ id: kept.id, status: 'received' })]);
    await expectConfirmedExact(c.id);
  });

  it('deleting the celebration removes goals, pledges, the QR row and its object', async () => {
    const { owner, c } = await site('CelDel');
    const goal = await addGoal(owner, c.id);
    await pledgeOk(c.slug, { goalId: goal.id });
    const qr = await uploadQr(owner, c.id);
    await qr.complete();
    const key = `celebrations/${c.id}/upi_qr/${qr.mediaId}.png`;
    expect(await t.storage.head(key)).not.toBeNull();
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    const cid = new ObjectId(c.id);
    expect(await t.db.giftGoals.countDocuments({ celebrationId: cid })).toBe(0);
    expect(await t.db.contributions.countDocuments({ celebrationId: cid })).toBe(0);
    expect(await t.db.celebrationMedia.countDocuments({ celebrationId: cid })).toBe(0);
    expect(await t.storage.head(key)).toBeNull();
  });

  it("DELETE /me removes money gifts of my celebrations; my partner's stay", async () => {
    const owner = await register(t.app, 'GiftLeaver', 'leaving-password-1');
    const partner = await register(t.app, 'GiftStayer');
    await pair(t.app, owner, partner);
    const mine = await createCelebration(owner);
    const theirs = await createCelebration(partner, { title: 'T', partnerNames: { a: 'T', b: 'U' } });
    await addGoal(owner, mine.id);
    await addGoal(partner, theirs.id);
    const qr = await uploadQr(owner, mine.id);
    await qr.complete();
    expect((await req(owner, 'DELETE', '/me', { password: 'leaving-password-1' })).statusCode).toBe(204);
    expect(await t.db.giftGoals.countDocuments({ celebrationId: new ObjectId(mine.id) })).toBe(0);
    expect(await t.db.celebrationMedia.countDocuments({ celebrationId: new ObjectId(mine.id) })).toBe(0);
    expect(await t.storage.head(`celebrations/${mine.id}/upi_qr/${qr.mediaId}.png`)).toBeNull();
    expect(await t.db.giftGoals.countDocuments({ celebrationId: new ObjectId(theirs.id) })).toBe(1);
  });

  it('GET /me/export includes goals and pledges, without manage tokens, hashes or idempotency keys', async () => {
    const { owner, c } = await site('GiftExport');
    const goal = await addGoal(owner, c.id, { title: 'Export goal' });
    const key = randomUUID();
    const p = await pledgeOk(c.slug, { goalId: goal.id, idempotencyKey: key, message: 'Yay' });
    await mark(owner, c.id, p.id, 'received');
    const res = await req(owner, 'GET', '/me/export');
    expect(res.statusCode).toBe(200);
    const [entry] = res.json().celebrations;
    expect(entry.celebration.upi).toEqual({ upiId: UPI, payeeName: 'Mira and Arjun', qrMediaId: null });
    expect(entry.giftGoals).toEqual([
      expect.objectContaining({ id: goal.id, title: 'Export goal', confirmedPaise: 110_100 }),
    ]);
    expect(entry.pledges).toEqual([
      expect.objectContaining({ id: p.id, goalId: goal.id, message: 'Yay', status: 'received' }),
    ]);
    for (const secret of [
      p.manageToken,
      sha256Hex(p.manageToken),
      'manageTokenHash',
      key,
      'idempotencyKey',
      String(p.json.responseToken),
    ]) {
      expect(res.body).not.toContain(secret);
    }
  });

  it('validators have no enums and no additionalProperties; the indexes are in place', async () => {
    for (const name of ['giftGoals', 'contributions', 'celebrationMedia', 'celebrations']) {
      const json = JSON.stringify(VALIDATORS[name]);
      expect(json, name).not.toContain('"enum"');
      expect(json, name).not.toContain('additionalProperties');
    }
    const goalIdx = await t.db.giftGoals.indexes();
    expect(goalIdx.find((i) => i.name === 'celebrationId_order')).toBeTruthy();
    const idx = await t.db.contributions.indexes();
    expect(idx.find((i) => i.name === 'celebrationId_createdAt')).toMatchObject({
      key: { celebrationId: 1, createdAt: 1 },
    });
    expect(idx.find((i) => i.name === 'goalId_status')).toMatchObject({ key: { goalId: 1, status: 1 } });
    expect(idx.find((i) => i.name === 'guestId')).toBeTruthy();
    expect(idx.find((i) => i.name === 'manageTokenHash_unique')).toMatchObject({ unique: true });
    expect(idx.find((i) => i.name === 'celebrationId_idempotencyKey_unique')).toMatchObject({ unique: true });
    expect(
      (await t.db.celebrationMedia.indexes()).find((i) => i.name === 'celebrationId_album'),
    ).toBeTruthy();

    // later values pass; a negative counter and an out-of-range amount do not
    const now = new Date();
    await t.db.contributions.insertOne({
      _id: new ObjectId(),
      celebrationId: new ObjectId(),
      goalId: null,
      guestId: null,
      amountPaise: 100,
      message: null,
      guestReference: null,
      method: 'gateway',
      status: 'refunded' as never,
      decidedBy: null,
      decidedAt: null,
      idempotencyKey: randomUUID(),
      manageTokenHash: sha256Hex(randomUUID()),
      via: 'kiosk' as never,
      version: 1,
      createdAt: now,
      updatedAt: now,
      ...{ provider: 'later' },
    });
    await expect(
      t.db.contributions.insertOne({
        _id: new ObjectId(),
        celebrationId: new ObjectId(),
        goalId: null,
        guestId: null,
        amountPaise: 99,
        message: null,
        guestReference: null,
        method: 'upi_direct',
        status: 'pending',
        decidedBy: null,
        decidedAt: null,
        idempotencyKey: randomUUID(),
        manageTokenHash: sha256Hex(randomUUID()),
        via: 'public',
        version: 1,
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
    await expect(
      t.db.giftGoals.insertOne({
        _id: new ObjectId(),
        celebrationId: new ObjectId(),
        title: 'Bad',
        description: null,
        imageUrl: null,
        targetPaise: null,
        confirmedPaise: -1,
        status: 'active',
        progressDisplay: 'amount',
        order: 0,
        version: 1,
        updatedBy: new ObjectId(),
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });
});
