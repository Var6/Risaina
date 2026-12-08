import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, bearer, createTestApp, register, type Session, type TestApp } from './helpers/app.js';

/** Stage 9, decision D6: other guests never see who gave or how much, and the setting cannot say otherwise. */

let t: TestApp;
const SECRET = 'v'.repeat(40);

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

describe('contributorVisibility (decision D6)', () => {
  it("is stored as 'anonymous' on create and returned to the couple", async () => {
    const owner = await register(t.app, 'CvOwner');
    const c = await createCelebration(owner);
    const got = await ok(owner, 'GET', `/celebrations/${c.id}`);
    expect(got.celebration.contributorVisibility).toBe('anonymous');
    const doc = await t.db.celebrations.findOne({ _id: new ObjectId(c.id) });
    expect(doc?.contributorVisibility).toBe('anonymous');
    const list = await ok(owner, 'GET', '/celebrations');
    expect(list.items[0].contributorVisibility).toBe('anonymous');
  });

  it('PATCH takes only anonymous: anything else is 400 validation_failed and changes nothing', async () => {
    const owner = await register(t.app, 'CvPatch');
    const c = await createCelebration(owner);
    for (const value of ['public', 'names', 'amounts', '', null, true, 'Anonymous']) {
      const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { contributorVisibility: value });
      expect(res.statusCode, String(value)).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    const doc = await t.db.celebrations.findOne({ _id: new ObjectId(c.id) });
    expect(doc?.contributorVisibility).toBe('anonymous');
    expect(doc?.version).toBe(1);
    const res = await req(owner, 'PATCH', `/celebrations/${c.id}`, { contributorVisibility: 'anonymous' });
    expect(res.statusCode).toBe(200);
    expect(res.json().celebration.contributorVisibility).toBe('anonymous');
  });

  it('an older site without the field reads as anonymous, and a PATCH writes it', async () => {
    const owner = await register(t.app, 'CvOld');
    const c = await createCelebration(owner);
    await t.db.celebrations.updateOne({ _id: new ObjectId(c.id) }, { $unset: { contributorVisibility: '' } });
    expect((await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration.contributorVisibility).toBe(
      'anonymous',
    );
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { contributorVisibility: 'anonymous' });
    const doc = await t.db.celebrations.findOne({ _id: new ObjectId(c.id) });
    expect(doc?.contributorVisibility).toBe('anonymous');
  });

  it('is never on the public page', async () => {
    const owner = await register(t.app, 'CvPublic');
    const c = await createCelebration(owner);
    await addEvent(owner, c.id, {
      kind: 'wedding',
      title: 'The wedding',
      startsAt: '2030-02-20T18:30:00Z',
    });
    await ok(owner, 'POST', `/celebrations/${c.id}/publish`);
    const page = await pub('GET', `/public/c/${c.slug}`);
    expect(page.celebration).not.toHaveProperty('contributorVisibility');
  });
});
