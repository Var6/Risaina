import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALIDATORS } from '../src/db/validators.js';
import { sha256Hex } from '../src/lib/crypto.js';
import { API, bearer, createTestApp, pair, register, type Session, type TestApp } from './helpers/app.js';

let t: TestApp;
let ipSeq = 0;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

/** A fresh client address per call, so the per-IP limits only bite where a test means them to. */
function freshIp(): string {
  ipSeq++;
  return `10.1.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

async function invite(session: Session) {
  const res = await t.app.inject({
    method: 'POST',
    url: `${API}/invitations`,
    headers: bearer(session),
    payload: {},
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ invitation: { id: string; code: string; expiresAt: string } }>().invitation;
}

function preview(code: string | null, remoteAddress = freshIp()) {
  const url =
    code === null
      ? `${API}/public/invitations/preview`
      : `${API}/public/invitations/preview?code=${encodeURIComponent(code)}`;
  return t.app.inject({ method: 'GET', url, remoteAddress });
}

function createHandoff(session: Session | string) {
  return t.app.inject({
    method: 'POST',
    url: `${API}/auth/web-handoff`,
    headers: bearer(session),
    payload: {},
  });
}

function exchange(code: string, extra: Record<string, unknown> = {}, remoteAddress = freshIp()) {
  return t.app.inject({
    method: 'POST',
    url: `${API}/auth/web-handoff/exchange`,
    payload: { code, ...extra },
    remoteAddress,
  });
}

async function handoffCode(session: Session): Promise<string> {
  const res = await createHandoff(session);
  expect(res.statusCode).toBe(201);
  return res.json<{ code: string }>().code;
}

describe('GET /public/invitations/preview', () => {
  it('shows the inviter name and expiry for an open code, and nothing else', async () => {
    const a = await register(t.app, 'Aanya');
    const inv = await invite(a);
    const res = await preview(inv.code);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ inviterName: 'Aanya', expiresAt: inv.expiresAt });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('normalises the code like accept does (case, dashes, spaces, confusable letters)', async () => {
    const a = await register(t.app, 'Norma');
    const inv = await invite(a);
    const spaced = `${inv.code.slice(0, 5).toLowerCase()}- ${inv.code.slice(5).toLowerCase()}`;
    expect((await preview(spaced)).statusCode).toBe(200);
    // O and 0, I/L and 1 are the same character to people
    const confusable = inv.code.replace(/0/g, 'o').replace(/1/g, 'l');
    expect((await preview(confusable)).statusCode).toBe(200);
  });

  it('answers the same 404 for unknown, malformed, missing, expired, used and revoked codes', async () => {
    const notFound = { error: { code: 'not_found', message: expect.any(String) } };
    for (const code of ['ZZZZZZZZZZ', 'abc', '', '!!!!!!!!!!']) {
      const res = await preview(code);
      expect(res.statusCode, code).toBe(404);
      expect(res.json()).toEqual(notFound);
    }
    expect((await preview(null)).statusCode).toBe(404);

    // expired
    const e = await register(t.app, 'Expi');
    const expired = await invite(e);
    await t.db.invitations.updateOne(
      { _id: new ObjectId(expired.id) },
      { $set: { expiresAt: new Date(t.clock.now().getTime() - 1000) } },
    );
    expect((await preview(expired.code)).json()).toEqual(notFound);

    // revoked
    const r = await register(t.app, 'Revo');
    const revoked = await invite(r);
    const del = await t.app.inject({
      method: 'DELETE',
      url: `${API}/invitations/${revoked.id}`,
      headers: bearer(r),
    });
    expect(del.statusCode).toBe(204);
    expect((await preview(revoked.code)).json()).toEqual(notFound);

    // used
    const u = await register(t.app, 'User');
    const v = await register(t.app, 'Vee');
    const used = await invite(u);
    const acc = await t.app.inject({
      method: 'POST',
      url: `${API}/invitations/accept`,
      headers: bearer(v),
      payload: { code: used.code },
    });
    expect(acc.statusCode).toBe(200);
    expect((await preview(used.code)).json()).toEqual(notFound);
  });

  it('is 404 while the inviter is already paired, even with the code still open', async () => {
    const a = await register(t.app, 'Paira');
    const inv = await invite(a);
    expect((await preview(inv.code)).statusCode).toBe(200);
    await t.db.users.updateOne(
      { _id: new ObjectId(a.user.id) },
      { $set: { activeCoupleId: new ObjectId() } },
    );
    expect((await preview(inv.code)).statusCode).toBe(404);
  });

  it('is rate-limited per IP (20 a minute)', async () => {
    const ip = '10.9.9.9';
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await preview('ZZZZZZZZZZ', ip)).statusCode);
    expect(statuses.slice(0, 20).every((s) => s === 404)).toBe(true);
    expect(statuses[20]).toBe(429);
    // another visitor is unaffected
    expect((await preview('ZZZZZZZZZZ')).statusCode).toBe(404);
  });

  it('leaves the existing pairing routes unchanged', async () => {
    const a = await register(t.app, 'Keep');
    const b = await register(t.app, 'Same');
    await pair(t.app, a, b);
    const current = await t.app.inject({
      method: 'GET',
      url: `${API}/invitations/current`,
      headers: bearer(a),
    });
    expect(current.json()).toEqual({ invitation: null });
  });
});

describe('web handoff', () => {
  it('needs a signed-in user', async () => {
    const res = await t.app.inject({ method: 'POST', url: `${API}/auth/web-handoff`, payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('creates a 60-second code stored only as a hash', async () => {
    const a = await register(t.app, 'Hana');
    const before = t.clock.now().getTime();
    const res = await createHandoff(a);
    expect(res.statusCode).toBe(201);
    const body = res.json<{ code: string; expiresAt: string }>();
    expect(Object.keys(body).sort()).toEqual(['code', 'expiresAt']);
    expect(body.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ttl = Date.parse(body.expiresAt) - before;
    expect(ttl).toBeGreaterThan(58_000);
    expect(ttl).toBeLessThanOrEqual(61_000);
    const stored = await t.db.webHandoffs.findOne({ userId: new ObjectId(a.user.id) });
    expect(stored!.codeHash).toBe(sha256Hex(body.code));
    expect(JSON.stringify(stored)).not.toContain(body.code);
    expect(stored!.usedAt).toBeNull();
  });

  it('exchanges once for a new working session whose refresh works; the app session is untouched', async () => {
    const a = await register(t.app, 'Ishaan');
    const code = await handoffCode(a);
    const deviceId = 'a'.repeat(32);
    const res = await exchange(code, { deviceId });
    expect(res.statusCode).toBe(200);
    const { user, tokens } = res.json<Session>();
    expect(user.id).toBe(a.user.id);
    expect(user.displayName).toBe('Ishaan');
    expect(tokens.accessToken).not.toBe(a.tokens.accessToken);

    // a separate session (its own family), bound to the website's device id
    const sessions = await t.db.sessions.find({ userId: new ObjectId(a.user.id) }).toArray();
    expect(sessions).toHaveLength(2);
    const web = sessions.find((s) => s.refreshHash === sha256Hex(tokens.refreshToken))!;
    expect(web.deviceId).toBe(deviceId);
    const app = sessions.find((s) => s.refreshHash === sha256Hex(a.tokens.refreshToken))!;
    expect(web.familyId.equals(app.familyId)).toBe(false);

    const me = await t.app.inject({ method: 'GET', url: `${API}/me`, headers: bearer(tokens.accessToken) });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.id).toBe(a.user.id);

    const refreshed = await t.app.inject({
      method: 'POST',
      url: `${API}/auth/refresh`,
      payload: { refreshToken: tokens.refreshToken, deviceId },
    });
    expect(refreshed.statusCode).toBe(200);
    const next = refreshed.json().tokens;
    expect(
      (await t.app.inject({ method: 'GET', url: `${API}/me`, headers: bearer(next.accessToken) })).statusCode,
    ).toBe(200);

    // the app's own session still works
    expect((await t.app.inject({ method: 'GET', url: `${API}/me`, headers: bearer(a) })).statusCode).toBe(
      200,
    );

    // single use
    const again = await exchange(code);
    expect(again.statusCode).toBe(400);
    expect(again.json()).toEqual({ error: { code: 'invalid_code', message: expect.any(String) } });
  });

  it('lets only one of two simultaneous exchanges win', async () => {
    const a = await register(t.app, 'Race');
    const code = await handoffCode(a);
    const results = await Promise.all([exchange(code), exchange(code), exchange(code)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400, 400]);
  });

  it('rejects expired, unknown and malformed codes with 400 invalid_code', async () => {
    const a = await register(t.app, 'Late');
    const code = await handoffCode(a);
    t.clock.advance(61_000);
    const late = await exchange(code);
    expect(late.statusCode).toBe(400);
    expect(late.json().error.code).toBe('invalid_code');

    for (const bad of ['A'.repeat(43), 'short', `${code}x`, ' ']) {
      const res = await exchange(bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error.code).toBe('invalid_code');
    }
  });

  it('allows at most 5 open codes per user', async () => {
    const a = await register(t.app, 'Five');
    const codes: string[] = [];
    for (let i = 0; i < 5; i++) codes.push(await handoffCode(a));
    const sixth = await createHandoff(a);
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe('rate_limited');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // a used code is no longer open
    expect((await exchange(codes[0]!)).statusCode).toBe(200);
    expect((await createHandoff(a)).statusCode).toBe(201);

    // and expired ones stop counting
    t.clock.advance(61_000);
    expect((await createHandoff(a)).statusCode).toBe(201);
  });

  it('deletes the codes on account deletion', async () => {
    const a = await register(t.app, 'Gone', 'leaving-password-1');
    const code = await handoffCode(a);
    const del = await t.app.inject({
      method: 'DELETE',
      url: `${API}/me`,
      headers: bearer(a),
      payload: { password: 'leaving-password-1' },
    });
    expect(del.statusCode).toBe(204);
    expect(await t.db.webHandoffs.countDocuments({ userId: new ObjectId(a.user.id) })).toBe(0);
    expect((await exchange(code)).json().error.code).toBe('invalid_code');
  });

  it('deletes the codes when every session is signed out (password reset)', async () => {
    const a = await register(t.app, 'Reset');
    const code = await handoffCode(a);
    const user = await t.db.users.findOne({ _id: new ObjectId(a.user.id) });
    const before = t.mailer.sent.length;
    await t.app.inject({
      method: 'POST',
      url: `${API}/auth/password/forgot`,
      payload: { email: user!.email },
    });
    const token = t.mailer.sent[before]!.resetToken;
    const reset = await t.app.inject({
      method: 'POST',
      url: `${API}/auth/password/reset`,
      payload: { token, newPassword: 'brand-new-password-2' },
    });
    expect(reset.statusCode).toBe(204);
    expect(await t.db.webHandoffs.countDocuments({ userId: new ObjectId(a.user.id) })).toBe(0);
    expect((await exchange(code)).statusCode).toBe(400);
  });

  it('rate-limits the exchange per IP', async () => {
    const ip = '10.8.8.8';
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await exchange('B'.repeat(43), {}, ip)).statusCode);
    expect(statuses.slice(0, 20).every((s) => s === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await exchange('B'.repeat(43))).statusCode).toBe(400);
  });

  it('stores codes in a collection with a pattern-only validator and a TTL index', async () => {
    const json = JSON.stringify(VALIDATORS.webHandoffs);
    expect(json).not.toContain('"enum"');
    expect(json).not.toContain('additionalProperties');
    const indexes = await t.db.webHandoffs.indexes();
    const ttl = indexes.find((i) => i.name === 'expiresAt_ttl');
    expect(ttl?.expireAfterSeconds).toBe(0);
    expect(indexes.find((i) => i.name === 'codeHash_unique')?.unique).toBe(true);
  });
});
