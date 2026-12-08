import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse, RouteOptions } from 'fastify';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggerOptions } from '../src/lib/logger.js';
import { PERSONAL_CACHE_CONTROL, PUBLIC_CACHE_CONTROL } from '../src/modules/celebrations/public-routes.js';
import {
  API,
  bearer,
  createTestApp,
  FakePushService,
  register,
  type Session,
  type TestApp,
  TINY_PNG,
} from './helpers/app.js';

/**
 * Stage 9: the public surface audit (decision D6, enforced in the server). One published site with
 * every feature on, every private field filled with a sentinel, then EVERY route under /public/* (the
 * list comes from the routes Fastify registered, so a new public route fails here until it has
 * fixtures) is called and checked for: no other visitor's sentinels in the body, the right
 * Cache-Control, a per-route rate limit, and no tokens, phones or emails in the log lines.
 */

let t: TestApp;
const SECRET = 'p'.repeat(40);
const logLines: string[] = [];
const routes: { method: string; url: string; config: Record<string, unknown> | undefined }[] = [];
const push = new FakePushService();

beforeAll(async () => {
  const logger = pino(loggerOptions('trace', false), {
    write: (line: string) => {
      logLines.push(line);
    },
  });
  t = await createTestApp({
    envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000', WEB_PROXY_SECRET: SECRET },
    logger,
    push,
    onRoute: (route: RouteOptions) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        routes.push({ method, url: route.url, config: route.config as Record<string, unknown> | undefined });
      }
    },
  });
  await seed();
});
afterAll(async () => {
  await t.close();
});

type Json = Record<string, unknown>;
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const req = async (s: Session, method: Method, url: string, payload?: Json) => {
  const res = await t.app.inject({
    method,
    url: `${API}${url}`,
    headers: bearer(s),
    ...(payload !== undefined ? { payload } : {}),
  });
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
  return res;
};

let ipCounter = 0;
const pub = (method: Method, url: string, payload?: Json) => {
  ipCounter++;
  return t.app.inject({
    method,
    url: `${API}${url}`,
    headers: {
      'x-risaina-client-ip': `10.9.${ipCounter >> 8}.${ipCounter & 255}`,
      'x-risaina-proxy': SECRET,
    },
    ...(payload !== undefined ? { payload } : {}),
  });
};
const pubOk = async (method: Method, url: string, payload?: Json) => {
  const res = await pub(method, url, payload);
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
  return res.json();
};

// --- the seeded site --------------------------------------------------------------------------------

type GuestKey = 'A' | 'B' | 'C' | 'D';

/** Every private value of each guest (contact, household, notes, answers, notes, amounts, tokens). */
const own: Record<GuestKey, string[]> = { A: [], B: [], C: [], D: [] };
/** Private values that belong to no single visitor (the pending sum). */
const nobody: string[] = [];
/** Tokens, phones and emails: never in a log line. */
const neverLogged: string[] = [];

const contact = (k: GuestKey, n: number) => ({
  name: `Guest${k} Sentinel${k}name`,
  phone: `+91 9${n}${n}${n}${n} 0000${n}`,
  email: `guest.sentinel.${k.toLowerCase()}@leak.test`,
});

function remember(k: GuestKey | null, ...values: (string | number)[]): void {
  for (const v of values) (k ? own[k] : nobody).push(String(v));
}
function secret(k: GuestKey, value: string): void {
  remember(k, value);
  neverLogged.push(value);
}

let owner: Session;
let cid = '';
let slug = '';
const tokens = {} as {
  linkA: string;
  linkB: string;
  responseC: string;
  responseD: string;
  manageA: string[];
  manageC: string[];
  manageD: string[];
  inviteCode: string;
};

/** Amounts of single pledges: each one is private (guests only ever see confirmed sums). */
const AMOUNTS = {
  aPending: 731_913,
  aReceived: 452_377,
  cReceived: 618_241,
  cRejected: 287_563,
  dWithdrawn: 349_871,
  dPending: 563_129,
};

async function seed(): Promise<void> {
  owner = await register(t.app, 'AuditOwner');
  const created = await req(owner, 'POST', '/celebrations', {
    title: 'Mira & Arjun',
    partnerNames: { a: 'Mira', b: 'Arjun' },
  });
  ({ id: cid, slug } = created.json().celebration);
  for (const [kind, title] of [
    ['wedding', 'The wedding'],
    ['haldi', 'Haldi'],
  ]) {
    await req(owner, 'POST', `/celebrations/${cid}/events`, {
      kind,
      title,
      startsAt: '2027-02-20T18:30:00+05:30',
      rsvpOpen: true,
    });
  }
  await req(owner, 'POST', `/celebrations/${cid}/publish`);
  await req(owner, 'PATCH', `/celebrations/${cid}`, {
    personalLinks: true,
    gifts: { money: true, physical: true },
    upi: { upiId: 'mira.arjun@okaxis', payeeName: 'Mira and Arjun' },
  });
  // The couple's phone, so the pledge push runs for real (its token must never be logged either).
  const deviceToken = `fcm-device-token-${randomUUID()}`;
  neverLogged.push(deviceToken);
  await req(owner, 'PUT', '/devices', {
    deviceId: 'audit-phone',
    platform: 'android',
    token: deviceToken,
    appVersion: '0.9.0',
  });

  // Guests the couple added, with personal links: A (who will act) and B (who only has a link).
  for (const [k, n] of [
    ['A', 1],
    ['B', 2],
  ] as const) {
    const c = contact(k, n);
    const g = await req(owner, 'POST', `/celebrations/${cid}/guests`, {
      ...c,
      household: `Household Sentinel${k}house`,
      notes: `Couple note Sentinel${k}notes`,
      partySizeMax: 3,
    });
    remember(
      k,
      c.name,
      c.phone,
      c.phone.replace(/\D/g, ''),
      c.email,
      `Sentinel${k}house`,
      `Sentinel${k}notes`,
    );
    neverLogged.push(c.phone, c.email);
    const link = await req(owner, 'POST', `/celebrations/${cid}/guests/${g.json().guest.id}/link`, {});
    secret(k, link.json().token);
  }
  tokens.linkA = own.A.at(-1)!;
  tokens.linkB = own.B.at(-1)!;

  // A replies from the personal link.
  await pubOk('POST', '/public/rsvp/personal', {
    token: tokens.linkA,
    responses: [
      {
        eventSlug: 'wedding',
        status: 'attending',
        partySize: 3,
        message: 'Rsvp message SentinelArsvp',
        dietary: 'Diet SentinelAdiet',
      },
      { eventSlug: 'haldi', status: 'declined', partySize: 0 },
    ],
  });
  remember('A', 'SentinelArsvp', 'SentinelAdiet');

  // C replies on the public site (a new public guest with a response token).
  const c = contact('C', 3);
  const rsvpC = await pubOk('POST', '/public/rsvp', {
    slug,
    ...c,
    responses: [
      {
        eventSlug: 'wedding',
        status: 'maybe',
        partySize: 2,
        message: 'Rsvp message SentinelCrsvp',
        dietary: 'Diet SentinelCdiet',
      },
    ],
  });
  remember('C', c.name, c.phone, c.phone.replace(/\D/g, ''), c.email, 'SentinelCrsvp', 'SentinelCdiet');
  neverLogged.push(c.phone, c.email);
  secret('C', rsvpC.responseToken);
  tokens.responseC = rsvpC.responseToken;

  // The registry: A reserves by link, C by response token, D is a new public guest.
  const toaster = (
    await req(owner, 'POST', `/celebrations/${cid}/registry/items`, { name: 'Toaster', quantityRequired: 5 })
  ).json().item.id;
  const lamp = (
    await req(owner, 'POST', `/celebrations/${cid}/registry/items`, { name: 'Lamp', quantityRequired: 2 })
  ).json().item.id;
  const reserve = (body: Json) =>
    pubOk('POST', '/public/registry/reserve', { slug, quantity: 1, idempotencyKey: randomUUID(), ...body });
  const resA = await reserve({ itemId: toaster, token: tokens.linkA, note: 'Reserve note SentinelAres' });
  remember('A', 'SentinelAres');
  secret('A', resA.manageToken);
  const resC = await reserve({
    itemId: lamp,
    responseToken: tokens.responseC,
    note: 'Reserve note SentinelCres',
  });
  remember('C', 'SentinelCres');
  secret('C', resC.manageToken);
  const d = contact('D', 4);
  const resD = await reserve({ itemId: toaster, ...d, note: 'Reserve note SentinelDres' });
  remember('D', d.name, d.phone, d.phone.replace(/\D/g, ''), d.email, 'SentinelDres');
  neverLogged.push(d.phone, d.email);
  secret('D', resD.manageToken);
  secret('D', resD.responseToken);
  tokens.responseD = resD.responseToken;
  // Every reservation status: C's is delivered, D's cancelled, A's stays active.
  await req(owner, 'PATCH', `/celebrations/${cid}/registry/reservations/${resC.reservation.id}`, {
    status: 'delivered',
  });
  await pubOk('POST', '/public/registry/cancel', { manageToken: resD.manageToken });

  // Money gifts: one goal shown as an amount, pledges in every status.
  const goal = (await req(owner, 'POST', `/celebrations/${cid}/gifts/goals`, { title: 'Honeymoon' })).json()
    .goal.id;
  const pledge = async (k: GuestKey, amountPaise: number, who: Json, goalId: string | null) => {
    const body = await pubOk('POST', '/public/gifts/pledge', {
      slug,
      amountPaise,
      goalId,
      idempotencyKey: randomUUID(),
      message: `Pledge message Sentinel${k}${amountPaise}`,
      guestReference: `REF${k}${amountPaise}`,
      ...who,
    });
    remember(k, amountPaise, `Sentinel${k}${amountPaise}`, `REF${k}${amountPaise}`);
    secret(k, body.manageToken);
    return body.pledge.id as string;
  };
  const mark = (pledgeId: string, status: string) =>
    req(owner, 'PATCH', `/celebrations/${cid}/gifts/pledges/${pledgeId}`, { status });
  await pledge('A', AMOUNTS.aPending, { token: tokens.linkA }, goal);
  await mark(await pledge('A', AMOUNTS.aReceived, { token: tokens.linkA }, goal), 'received');
  await mark(await pledge('C', AMOUNTS.cReceived, { responseToken: tokens.responseC }, goal), 'received');
  await mark(await pledge('C', AMOUNTS.cRejected, { responseToken: tokens.responseC }, null), 'rejected');
  await pledge('D', AMOUNTS.dWithdrawn, { responseToken: tokens.responseD }, null);
  await pubOk('POST', '/public/gifts/withdraw', { manageToken: own.D.at(-1)! });
  await pledge('D', AMOUNTS.dPending, { responseToken: tokens.responseD }, goal);
  remember(null, AMOUNTS.aPending + AMOUNTS.dPending); // the pending sum
  tokens.manageA = own.A.filter((v) => /^[A-Za-z0-9_-]{32}$/.test(v) && v !== tokens.linkA);
  tokens.manageC = own.C.filter((v) => /^[A-Za-z0-9_-]{32}$/.test(v) && v !== tokens.responseC);
  tokens.manageD = own.D.filter((v) => /^[A-Za-z0-9_-]{32}$/.test(v) && v !== tokens.responseD);

  // Stage 10: media of every album (cover, gallery, invitation, album links, registry, goal, UPI QR),
  // uploads with thumbs and external links, so the audit sees the public media shapes filled in.
  const events = (await req(owner, 'GET', `/celebrations/${cid}`)).json().events as {
    id: string;
    slug: string;
  }[];
  const wedding = events.find((e) => e.slug === 'wedding')!.id;
  const thumb = { contentType: 'image/png', size: TINY_PNG.byteLength };
  await uploadMedia({ album: 'cover', width: 1600, height: 900, thumb });
  await uploadMedia({ album: 'gallery', caption: 'Mehendi', thumb });
  await req(owner, 'POST', `/celebrations/${cid}/media/external`, {
    album: 'gallery',
    type: 'image',
    url: 'https://photos.example/haldi.jpg',
    caption: 'Haldi',
  });
  await req(owner, 'POST', `/celebrations/${cid}/media/external`, {
    album: 'album_link',
    type: 'link',
    url: 'https://photos.example/album',
    caption: 'Full album',
  });
  await uploadMedia({ album: 'invitation', eventId: wedding });
  await req(owner, 'POST', `/celebrations/${cid}/media/external`, {
    album: 'invitation',
    eventId: wedding,
    type: 'link',
    url: 'https://www.canva.com/design/x/view',
  });
  await req(owner, 'PATCH', `/celebrations/${cid}/events/${wedding}`, { invitation: { mode: 'media' } });
  await uploadMedia({ album: 'registry', ownerRef: toaster, thumb });
  await uploadMedia({ album: 'goal', ownerRef: goal });
  const qr = (
    await req(owner, 'POST', `/celebrations/${cid}/upi-qr/upload`, {
      contentType: 'image/png',
      size: TINY_PNG.byteLength,
    })
  ).json();
  await putPng(qr.uploadUrl);
  await req(owner, 'POST', `/celebrations/${cid}/upi-qr/complete`, { mediaId: qr.mediaId });

  // An open invitation code, for the website's join page preview.
  const inviter = await register(t.app, 'AuditInviter');
  tokens.inviteCode = (await req(inviter, 'POST', '/invitations', {})).json().invitation.code;
  neverLogged.push(tokens.inviteCode);

  await t.ctx.background.drain();
}

const putPng = async (url: string) => {
  const res = await t.app.inject({
    method: 'PUT',
    url,
    headers: { 'content-type': 'image/png' },
    payload: TINY_PNG,
  });
  if (res.statusCode !== 204) throw new Error(`PUT ${res.statusCode} ${res.body}`);
};

/** A stage 10 upload through the real journey (the thumb, when declared, is the same tiny PNG). */
async function uploadMedia(body: Json & { thumb?: Json }): Promise<void> {
  const start = (
    await req(owner, 'POST', `/celebrations/${cid}/media/uploads`, {
      contentType: 'image/png',
      size: TINY_PNG.byteLength,
      ...body,
    })
  ).json();
  await putPng(start.uploadUrl);
  if (start.thumbUploadUrl) await putPng(start.thumbUploadUrl);
  await req(owner, 'POST', `/celebrations/${cid}/media/${start.mediaId}/complete`);
}

// --- fixtures: every public route ---------------------------------------------------------------------

interface Call {
  label: string;
  res: LightMyRequestResponse;
  /** Whose own data may appear (the visitor's); null on pages anyone can read. */
  visitor: GuestKey | null;
  cache: 'public' | 'private';
  status: number;
}

const P = `${API}/public`;
const call = async (
  label: string,
  visitor: GuestKey | null,
  cache: Call['cache'],
  status: number,
  method: Method,
  url: string,
  payload?: Json,
): Promise<Call> => ({ label, res: await pub(method, url, payload), visitor, cache, status });

/**
 * One entry per public route (method and full path as Fastify registered them). A route registered
 * without an entry here fails the audit: add its fixtures, with the visitor whose data it may show.
 */
const FIXTURES: Record<string, () => Promise<Call[]>> = {
  [`GET ${P}/c/:slug`]: async () => [await call('site', null, 'public', 200, 'GET', `/public/c/${slug}`)],
  [`GET ${P}/c/:slug/:eventSlug`]: async () => [
    await call('event page', null, 'public', 200, 'GET', `/public/c/${slug}/wedding`),
  ],
  [`GET ${P}/i/:token`]: async () => [
    await call('personal page A', 'A', 'private', 200, 'GET', `/public/i/${tokens.linkA}`),
    await call('personal page B', 'B', 'private', 200, 'GET', `/public/i/${tokens.linkB}`),
    await call('unknown link', null, 'private', 404, 'GET', `/public/i/${'x'.repeat(32)}`),
  ],
  [`POST ${P}/rsvp/personal`]: async () => [
    await call('personal reply A', 'A', 'private', 200, 'POST', '/public/rsvp/personal', {
      token: tokens.linkA,
      responses: [{ eventSlug: 'wedding', status: 'attending', partySize: 3 }],
    }),
    await call('personal reply, bad body', null, 'private', 400, 'POST', '/public/rsvp/personal', {
      token: tokens.linkA,
      responses: [],
    }),
  ],
  [`POST ${P}/rsvp`]: async () => [
    await call('public reply C', 'C', 'private', 201, 'POST', '/public/rsvp', {
      slug,
      ...contact('C', 3),
      responseToken: tokens.responseC,
      responses: [{ eventSlug: 'wedding', status: 'maybe', partySize: 2 }],
    }),
    await call('public reply without contact', null, 'private', 400, 'POST', '/public/rsvp', {
      slug,
      name: 'Nobody',
      responses: [{ eventSlug: 'wedding', status: 'maybe', partySize: 1 }],
    }),
  ],
  [`GET ${P}/rsvp/mine`]: async () => [
    await call(
      'my reply C',
      'C',
      'private',
      200,
      'GET',
      `/public/rsvp/mine?slug=${slug}&token=${tokens.responseC}`,
    ),
    await call(
      'my reply, unknown token',
      null,
      'private',
      404,
      'GET',
      `/public/rsvp/mine?slug=${slug}&token=${'y'.repeat(32)}`,
    ),
  ],
  [`GET ${P}/c/:slug/registry`]: async () => [
    await call('registry', null, 'private', 200, 'GET', `/public/c/${slug}/registry`),
  ],
  [`POST ${P}/registry/reserve`]: async () => {
    const items = (await pub('GET', `/public/c/${slug}/registry`)).json().items as { id: string }[];
    const reserve = await call('reserve A', 'A', 'private', 201, 'POST', '/public/registry/reserve', {
      slug,
      itemId: items[0]!.id,
      quantity: 1,
      idempotencyKey: randomUUID(),
      token: tokens.linkA,
    });
    tokens.manageA.push(reserve.res.json().manageToken);
    return [reserve];
  },
  [`GET ${P}/registry/mine`]: async () => [
    await call(
      'my reservations A',
      'A',
      'private',
      200,
      'GET',
      `/public/registry/mine?slug=${slug}&token=${tokens.linkA}&manageTokens=${tokens.manageA.join(',')}`,
    ),
    await call(
      'my reservations C',
      'C',
      'private',
      200,
      'GET',
      `/public/registry/mine?slug=${slug}&responseToken=${tokens.responseC}`,
    ),
    await call(
      'my reservations D',
      'D',
      'private',
      200,
      'GET',
      `/public/registry/mine?slug=${slug}&responseToken=${tokens.responseD}&manageTokens=${tokens.manageD.join(',')}`,
    ),
  ],
  [`POST ${P}/registry/cancel`]: async () => {
    const mine = (await pub('GET', `/public/registry/mine?slug=${slug}&token=${tokens.linkA}`)).json()
      .reservations as unknown[];
    expect(mine.length).toBeGreaterThan(0);
    return [
      await call('cancel A', 'A', 'private', 200, 'POST', '/public/registry/cancel', {
        manageToken: tokens.manageA.at(-1),
      }),
      await call('cancel, unknown token', null, 'private', 404, 'POST', '/public/registry/cancel', {
        manageToken: 'z'.repeat(32),
      }),
    ];
  },
  [`GET ${P}/c/:slug/gifts`]: async () => [
    await call('gifts page', null, 'private', 200, 'GET', `/public/c/${slug}/gifts`),
  ],
  [`POST ${P}/gifts/pledge`]: async () => {
    const pledge = await call('pledge A', 'A', 'private', 201, 'POST', '/public/gifts/pledge', {
      slug,
      amountPaise: 10_000,
      idempotencyKey: randomUUID(),
      token: tokens.linkA,
    });
    tokens.manageA.push(pledge.res.json().manageToken);
    return [pledge];
  },
  [`GET ${P}/gifts/mine`]: async () => [
    await call(
      'my gifts A',
      'A',
      'private',
      200,
      'GET',
      `/public/gifts/mine?slug=${slug}&token=${tokens.linkA}`,
    ),
    await call(
      'my gifts C',
      'C',
      'private',
      200,
      'GET',
      `/public/gifts/mine?slug=${slug}&responseToken=${tokens.responseC}`,
    ),
    await call(
      'my gifts D',
      'D',
      'private',
      200,
      'GET',
      `/public/gifts/mine?slug=${slug}&manageTokens=${tokens.manageD.join(',')}`,
    ),
  ],
  [`POST ${P}/gifts/withdraw`]: async () => [
    await call('withdraw A', 'A', 'private', 200, 'POST', '/public/gifts/withdraw', {
      manageToken: tokens.manageA.at(-1),
    }),
  ],
  [`GET ${P}/invitations/preview`]: async () => [
    await call(
      'invitation preview',
      null,
      'private',
      200,
      'GET',
      `/public/invitations/preview?code=${tokens.inviteCode}`,
    ),
    await call(
      'invitation preview, unknown',
      null,
      'private',
      404,
      'GET',
      '/public/invitations/preview?code=ZZZZ-ZZZZ',
    ),
  ],
};

/** Keys no page anyone can read may carry, at any depth. */
const PRIVATE_KEYS = new Set([
  'phone',
  'email',
  'household',
  'notes',
  'dietary',
  'guestReference',
  'guestName',
  'guestId',
  'guests',
  'pendingPaise',
  'pendingCount',
  'manageToken',
  'responseToken',
  'contributors',
  'pledges',
  'reservations',
]);

function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysOf(v, out);
    }
  }
  return out;
}

/** A value appears on its own (not as part of a longer token or number). */
function appears(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`).test(haystack);
}

const publicRoutes = () =>
  routes
    .filter((r) => r.method !== 'HEAD' && /^(\/api\/v1)?\/public\//.test(r.url))
    .map((r) => ({ ...r, key: `${r.method} ${r.url}` }));

// --- the audit -----------------------------------------------------------------------------------------

describe('the public surface (decision D6, enforced in the server)', () => {
  const calls: Call[] = [];

  it('every registered /public route has fixtures (a new public route fails until it is added)', () => {
    const registered = [...new Set(publicRoutes().map((r) => r.key))].sort();
    expect(registered.length).toBeGreaterThanOrEqual(15);
    expect(registered).toEqual(Object.keys(FIXTURES).sort());
  });

  it('the sentinels are what the server stores: the couple’s own routes show every one of them', async () => {
    const bodies = [
      (await req(owner, 'GET', `/celebrations/${cid}/guests`)).body,
      (await req(owner, 'GET', `/celebrations/${cid}/rsvps`)).body,
      (await req(owner, 'GET', `/celebrations/${cid}/registry/reservations`)).body,
      (await req(owner, 'GET', `/celebrations/${cid}/gifts/pledges`)).body,
      (await req(owner, 'GET', `/celebrations/${cid}/gifts/summary`)).body,
    ].join('\n');
    // Tokens are never shown back (only their hashes are kept); digits-only phones are a variant we check for.
    const notShown = /^([A-Za-z0-9_-]{32}|\d{12})$/;
    const stored = [...nobody, ...Object.values(own).flat()].filter((s) => !notShown.test(s));
    expect(stored.length).toBeGreaterThan(40);
    for (const s of stored) expect(appears(bodies, s), `owner routes should show ${s}`).toBe(true);
  });

  it('every public route has its own rate limit in its config', () => {
    for (const r of publicRoutes()) {
      const limit = (r.config?.rateLimit ?? null) as { max?: unknown; timeWindow?: unknown } | null;
      expect(limit, r.key).not.toBeNull();
      expect(typeof limit!.max, r.key).toBe('number');
      expect(limit!.max as number, r.key).toBeGreaterThan(0);
      expect(limit!.max as number, r.key).toBeLessThanOrEqual(120);
      expect(limit!.timeWindow, r.key).toBe(60_000);
    }
  });

  it('calls every public route', async () => {
    // In the order written: a cancel or withdraw follows the reserve or pledge it undoes.
    for (const key of Object.keys(FIXTURES)) {
      const made = await FIXTURES[key]!();
      expect(made.length, key).toBeGreaterThan(0);
      calls.push(...made.map((c) => ({ ...c, label: `${key} (${c.label})` })));
    }
    await t.ctx.background.drain();
    for (const c of calls) expect(c.res.statusCode, `${c.label}: ${c.res.body}`).toBe(c.status);
  });

  it('no answer carries another visitor’s private data, nor single pledge amounts or pending sums', () => {
    expect(calls.length).toBeGreaterThan(20);
    for (const c of calls) {
      const forbidden = [
        ...nobody,
        ...(Object.keys(own) as GuestKey[]).filter((k) => k !== c.visitor).flatMap((k) => own[k]),
      ];
      for (const s of forbidden) expect(appears(c.res.body, s), `${c.label} leaks ${s}`).toBe(false);
    }
  });

  it('stage 10: the site page shows media of every album, and no public answer carries storage or check fields', () => {
    const site = JSON.parse(calls.find((c) => c.label.endsWith('(site)'))!.res.body);
    expect(site.cover).toMatchObject({ url: expect.any(String), thumbUrl: expect.any(String), width: 1600 });
    expect(site.gallery.map((g: Json) => g.caption)).toEqual(['Mehendi', 'Haldi']);
    expect(site.albumLinks).toEqual([{ title: 'Full album', url: 'https://photos.example/album' }]);
    const weddingEvent = site.events.find((e: Json) => e.slug === 'wedding');
    expect(weddingEvent.invitation.mode).toBe('media');
    expect(weddingEvent.invitation.items.map((i: Json) => i.type)).toEqual(['image', 'link']);
    const registry = JSON.parse(calls.find((c) => c.label.endsWith('(registry)'))!.res.body);
    expect(registry.items.find((i: Json) => i.name === 'Toaster').imageUrl).toContain('_local-storage');
    const gifts = JSON.parse(calls.find((c) => c.label.endsWith('(gifts page)'))!.res.body);
    expect(gifts.goals[0].imageUrl).toContain('_local-storage');
    expect(gifts.upi.qrUrl).toContain('_local-storage');
    const storageKeys = [
      'r2Key',
      'thumbR2Key',
      'uploadedBy',
      'sizeBytes',
      'thumbSizeBytes',
      'linkCheck',
      'lastManualCheckAt',
      'mimeType',
      'objectDeleted',
      'ownerRef',
      'imageMediaId',
      'mediaIds',
      'mediaSeq',
      'linksSyncedAt',
    ];
    for (const c of calls) {
      const keys = keysOf(c.res.json());
      for (const k of storageKeys) expect(keys.has(k), `${c.label} has key ${k}`).toBe(false);
    }
  });

  it('pages anyone can read carry no private keys at all', () => {
    for (const c of calls.filter((x) => x.visitor === null && x.status === 200)) {
      const keys = keysOf(c.res.json());
      for (const k of PRIVATE_KEYS) expect(keys.has(k), `${c.label} has key ${k}`).toBe(false);
    }
  });

  it('a visitor’s own data shows only on their own personal and "mine" answers', () => {
    const body = (label: string) => calls.find((c) => c.label.endsWith(`(${label})`))!.res.body;
    expect(body('personal page A')).toContain(contact('A', 1).name);
    expect(body('personal page A')).toContain('SentinelArsvp');
    expect(body('personal page B')).toContain(contact('B', 2).name);
    expect(body('my reply C')).toContain(contact('C', 3).name);
    expect(appears(body('my gifts A'), String(AMOUNTS.aPending))).toBe(true);
    expect(appears(body('my gifts C'), String(AMOUNTS.cRejected))).toBe(true);
    expect(appears(body('my gifts D'), String(AMOUNTS.dWithdrawn))).toBe(true);
    // Progress only after confirmation: the goal's received sum may show, never pending money.
    const gifts = JSON.parse(body('gifts page')) as { goals: { progress: unknown }[] };
    expect(JSON.stringify(gifts.goals)).toContain(String(AMOUNTS.aReceived + AMOUNTS.cReceived));
  });

  it('Cache-Control: public pages are cacheable, everything personal or a write is private, no-store', () => {
    for (const c of calls) {
      const expected = c.cache === 'public' ? PUBLIC_CACHE_CONTROL : PERSONAL_CACHE_CONTROL;
      expect(c.res.headers['cache-control'], c.label).toBe(expected);
    }
    expect(PUBLIC_CACHE_CONTROL).toBe('public, max-age=60, s-maxage=300');
    expect(PERSONAL_CACHE_CONTROL).toBe('private, no-store');
  });

  it('no token, phone or email ever reaches a log line', () => {
    const text = logLines.join('');
    // The capture works: requests were logged, with personal links redacted.
    expect(text).toContain('incoming request');
    expect(text).toContain('/public/i/[redacted]');
    expect(neverLogged.length).toBeGreaterThan(15);
    for (const s of neverLogged) expect(text.includes(s), `log line carries ${s}`).toBe(false);
    // The new-pledge push went out, so its path ran under the capturing logger too.
    expect(push.calls.length).toBeGreaterThan(0);
  });
});
