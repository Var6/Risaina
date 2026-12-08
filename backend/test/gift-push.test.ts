import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  GIFT_PUSH_COALESCE_MS,
  WEDDING_GIFT_PUSH_TEXT,
  WEDDING_GIFT_PUSH_TYPE,
} from '../src/modules/celebrations/gift-push.js';
import type { PushData, PushSendOptions, PushSendResult } from '../src/services/push/types.js';
import {
  API,
  bearer,
  createTestApp,
  FakePushService,
  pair,
  register,
  type Session,
  type TestApp,
} from './helpers/app.js';

/** The fake push sender of the other tests, plus a switch that makes every send throw (FCM down). */
class SwitchablePush extends FakePushService {
  throws = false;
  override async send(tokens: string[], data: PushData, opts?: PushSendOptions): Promise<PushSendResult> {
    const result = await super.send(tokens, data, opts);
    if (this.throws) throw new Error('fcm unavailable');
    return result;
  }
}

let t: TestApp;
const push = new SwitchablePush();
const SECRET = 'q'.repeat(40);

beforeAll(async () => {
  t = await createTestApp({
    push,
    envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000', WEB_PROXY_SECRET: SECRET },
  });
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  push.calls.length = 0;
  push.failTimes = 0;
  push.throws = false;
});

type Json = Record<string, unknown>;
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const ok = async (s: Session, method: Method, url: string, payload?: Json) => {
  const res = await t.app.inject({
    method,
    url: `${API}${url}`,
    headers: bearer(s),
    ...(payload !== undefined ? { payload } : {}),
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
  return res.statusCode === 204 ? {} : res.json();
};
let ip = 0;
const pub = (method: Method, url: string, payload?: Json) => {
  ip++;
  return t.app.inject({
    method,
    url: `${API}${url}`,
    headers: { 'x-risaina-client-ip': `10.8.${ip >> 8}.${ip & 255}`, 'x-risaina-proxy': SECRET },
    ...(payload !== undefined ? { payload } : {}),
  });
};

const GUEST = { name: 'Kabir Singh', phone: '+91 90000 11111', email: 'kabir.singh@example.test' };
const AMOUNT = 731_913;
const pledge = (slug: string, body: Json = {}) =>
  pub('POST', '/public/gifts/pledge', {
    slug,
    amountPaise: AMOUNT,
    idempotencyKey: randomUUID(),
    message: 'For your new home',
    ...GUEST,
    ...body,
  });

async function device(s: Session, token: string): Promise<void> {
  await ok(s, 'PUT', '/devices', {
    deviceId: `phone-${token}`,
    platform: 'android',
    token,
    appVersion: '0.9.0',
  });
}

/** A published site with money gifts on; the owner (and the partner, when paired) has a phone. */
async function site(prefix: string, opts: { paired?: boolean } = {}) {
  const owner = await register(t.app, `${prefix}Owner`);
  const partner = await register(t.app, `${prefix}Partner`);
  if (opts.paired ?? true) await pair(t.app, owner, partner);
  await device(owner, `${prefix}-owner-token`);
  await device(partner, `${prefix}-partner-token`);
  const c = (
    await ok(owner, 'POST', '/celebrations', {
      title: 'Mira & Arjun',
      partnerNames: { a: 'Mira', b: 'Arjun' },
    })
  ).celebration as { id: string; slug: string };
  await ok(owner, 'POST', `/celebrations/${c.id}/events`, {
    kind: 'wedding',
    title: 'The wedding',
    startsAt: '2030-02-20T18:30:00Z',
    rsvpOpen: true,
  });
  await ok(owner, 'POST', `/celebrations/${c.id}/publish`);
  await ok(owner, 'PATCH', `/celebrations/${c.id}`, {
    personalLinks: true,
    gifts: { money: true, physical: true },
    upi: { upiId: 'mira.arjun@okaxis' },
  });
  return { owner, partner, c };
}

const settle = () => t.ctx.background.drain();
const giftPushes = () => push.calls.filter((c) => c.data.type === WEDDING_GIFT_PUSH_TYPE);

describe('the content-free push to the couple on a new pledge', () => {
  it('goes to the owner’s and the partner’s phones, carrying only a route hint', async () => {
    const { c, owner } = await site('Gp1');
    const res = await pledge(c.slug);
    expect(res.statusCode).toBe(201);
    await settle();
    const sent = giftPushes();
    expect(sent).toHaveLength(1);
    const [call] = sent;
    expect(call!.tokens.sort()).toEqual(['Gp1-owner-token', 'Gp1-partner-token']);
    expect(call!.opts.priority).toBe('high');
    expect(Object.keys(call!.data).sort()).toEqual([
      'celebrationId',
      'coupleId',
      'eventId',
      'pr',
      'seq',
      'type',
    ]);
    expect(call!.data).toEqual({
      type: 'wedding.gift',
      eventId: expect.stringMatching(/^wedding-gift-[a-f0-9]{24}-\d+$/),
      coupleId: '',
      seq: '0',
      pr: 'h',
      celebrationId: c.id,
    });
    // No amount, no name, no contact, no message: in any form.
    const payload = JSON.stringify(call!.data);
    for (const s of [
      String(AMOUNT),
      '7,319',
      '7319',
      'Kabir',
      '90000',
      'kabir.singh',
      'new home',
      'Mira',
      'Arjun',
    ]) {
      expect(payload).not.toContain(s);
    }
    // The text the app shows is fixed and names nobody.
    expect(WEDDING_GIFT_PUSH_TEXT).toBe(
      'A money gift was recorded on your wedding website. Check your UPI app, then confirm it.',
    );
    // The marker is not a couple edit: version and the DTO stay as they were.
    const doc = await t.db.celebrations.findOne({ _id: new ObjectId(c.id) });
    expect(doc?.lastGiftPushAt).toBeInstanceOf(Date);
    const got = await ok(owner, 'GET', `/celebrations/${c.id}`);
    expect(got.celebration.version).toBe(doc?.version);
    expect(got.celebration).not.toHaveProperty('lastGiftPushAt');
  });

  it('coalesces a burst into one push per 10 minutes, then sends again after the window', async () => {
    const { c } = await site('Gp2');
    // Concurrent pledges: the conditional update lets exactly one claim the window.
    const burst = await Promise.all(Array.from({ length: 5 }, () => pledge(c.slug)));
    for (const r of burst) expect(r.statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(1);

    t.clock.advance(5 * 60_000);
    expect((await pledge(c.slug)).statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(1);

    t.clock.advance(GIFT_PUSH_COALESCE_MS);
    expect((await pledge(c.slug)).statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(2);
    expect(giftPushes()[1]!.data.eventId).not.toBe(giftPushes()[0]!.data.eventId);
  });

  it('a failing push never fails the pledge', async () => {
    const { c } = await site('Gp3');
    push.throws = true;
    const thrown = await pledge(c.slug);
    expect(thrown.statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(1); // attempted
    t.clock.advance(GIFT_PUSH_COALESCE_MS);
    push.throws = false;
    push.failTimes = 5;
    const failed = await pledge(c.slug);
    expect(failed.statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(2);
    expect(await t.db.contributions.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(2);
  });

  it('only the owner when unpaired; nobody who turned notifications off', async () => {
    const solo = await site('Gp4', { paired: false });
    await pledge(solo.c.slug);
    await settle();
    expect(giftPushes().map((p) => p.tokens)).toEqual([['Gp4-owner-token']]);

    push.calls.length = 0;
    const quiet = await site('Gp5');
    await t.db.users.updateOne(
      { _id: new ObjectId(quiet.partner.user.id) },
      { $set: { 'preferences.notificationsEnabled': false } },
    );
    await pledge(quiet.c.slug);
    await settle();
    expect(giftPushes().map((p) => p.tokens)).toEqual([['Gp5-owner-token']]);
  });

  it('no push for a repeat, a honeypot, an RSVP or a reservation', async () => {
    const { c, owner } = await site('Gp6');
    const key = randomUUID();
    expect((await pledge(c.slug, { idempotencyKey: key })).statusCode).toBe(201);
    await settle();
    expect(giftPushes()).toHaveLength(1);
    push.calls.length = 0;
    t.clock.advance(GIFT_PUSH_COALESCE_MS);
    expect((await pledge(c.slug, { idempotencyKey: key })).statusCode).toBe(200); // a repeat
    expect((await pledge(c.slug, { website: 'bot' })).statusCode).toBe(201); // honeypot
    const rsvp = await pub('POST', '/public/rsvp', {
      slug: c.slug,
      ...GUEST,
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 1 }],
    });
    expect(rsvp.statusCode).toBe(201);
    const item = (await ok(owner, 'POST', `/celebrations/${c.id}/registry/items`, { name: 'Lamp' })).item.id;
    const reserve = await pub('POST', '/public/registry/reserve', {
      slug: c.slug,
      itemId: item,
      quantity: 1,
      idempotencyKey: randomUUID(),
      ...GUEST,
    });
    expect(reserve.statusCode).toBe(201);
    await settle();
    expect(push.calls).toHaveLength(0);
  });

  it('removes tokens FCM says are gone', async () => {
    const { c } = await site('Gp7');
    push.unregistered.add('Gp7-partner-token');
    await pledge(c.slug);
    await settle();
    push.unregistered.delete('Gp7-partner-token');
    expect(await t.db.deviceTokens.countDocuments({ token: 'Gp7-partner-token' })).toBe(0);
    expect(await t.db.deviceTokens.countDocuments({ token: 'Gp7-owner-token' })).toBe(1);
  });
});
