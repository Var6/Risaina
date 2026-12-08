import { existsSync } from 'node:fs';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VALIDATORS } from '../src/db/validators.js';
import type { LinkChecker, LinkCheckResult } from '../src/lib/link-check.js';
import { SiteLinkService } from '../src/modules/celebrations/link-check-service.js';
import {
  MAX_ALBUM_LINKS,
  MAX_CELEBRATION_MEDIA_BYTES,
  MAX_GALLERY_ITEMS,
  MAX_INVITATION_ITEMS,
  MEDIA_IMAGE_MAX_BYTES,
  MEDIA_PDF_MAX_BYTES,
  MEDIA_THUMB_MAX_BYTES,
} from '../src/modules/celebrations/media-schemas.js';
import { CleanupWorker } from '../src/workers/cleanup.js';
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

/**
 * Stage 10: a site's photos, PDFs and links (contract §1–4 and §6) and the link checks' storage
 * (§5; the checker itself is covered offline by link-check.test.ts). The link checker is injected:
 * links answer `ok` unless a test sets another result, and nothing leaves the machine.
 */

let t: TestApp;
const SECRET = 'm'.repeat(40);
const linkResults = new Map<string, LinkCheckResult>();
const checked: string[] = [];
const checker: LinkChecker = {
  check: async (url) => {
    checked.push(url);
    return linkResults.get(url) ?? { status: 'ok', httpStatus: 200 };
  },
};

beforeAll(async () => {
  t = await createTestApp({
    envOverrides: { RATE_LIMIT_CELEBRATION_WRITES_PER_MIN: '10000', WEB_PROXY_SECRET: SECRET },
    linkChecker: checker,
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
  return res.statusCode === 204 ? null : res.json();
};
let ipCounter = 0;
const pub = (url: string) => {
  ipCounter++;
  return t.app.inject({
    method: 'GET',
    url: `${API}${url}`,
    headers: {
      'x-risaina-client-ip': `10.7.${ipCounter >> 8}.${ipCounter & 255}`,
      'x-risaina-proxy': SECRET,
    },
  });
};
const putObject = (url: string, body: Buffer, contentType: string) =>
  t.app.inject({ method: 'PUT', url, headers: { 'content-type': contentType }, payload: body });
const objectExists = (key: string) => existsSync(path.join(t.storageDir, key));

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]),
  Buffer.alloc(200, 0x11),
  Buffer.from([0xff, 0xd9]),
]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

async function site(prefix: string, opts: { publish?: boolean } = {}) {
  const owner = await register(t.app, `${prefix}Owner`);
  const { celebration: c } = await ok(owner, 'POST', '/celebrations', {
    title: 'Mira & Arjun',
    partnerNames: { a: 'Mira', b: 'Arjun' },
  });
  const { event } = await ok(owner, 'POST', `/celebrations/${c.id}/events`, {
    kind: 'wedding',
    title: 'The wedding',
    startsAt: '2027-02-20T18:30:00+05:30',
    rsvpOpen: true,
  });
  if (opts.publish !== false) await ok(owner, 'POST', `/celebrations/${c.id}/publish`);
  return { owner, c: c as { id: string; slug: string }, eventId: event.id as string };
}

/** The whole upload journey: start → PUT (image and thumb) → complete. Returns the completed item. */
async function upload(
  s: Session,
  cid: string,
  body: Json & { album: string },
  file: { bytes: Buffer; type: string } = { bytes: TINY_PNG, type: 'image/png' },
  thumb: { bytes: Buffer; type: string } | null = null,
) {
  const start = await req(s, 'POST', `/celebrations/${cid}/media/uploads`, {
    contentType: file.type,
    size: file.bytes.byteLength,
    ...(thumb ? { thumb: { contentType: thumb.type, size: thumb.bytes.byteLength } } : {}),
    ...body,
  });
  expect(start.statusCode, start.body).toBe(201);
  const up = start.json();
  expect((await putObject(up.uploadUrl, file.bytes, file.type)).statusCode).toBe(204);
  if (thumb) expect((await putObject(up.thumbUploadUrl, thumb.bytes, thumb.type)).statusCode).toBe(204);
  const done = await req(s, 'POST', `/celebrations/${cid}/media/${up.mediaId}/complete`);
  expect(done.statusCode, done.body).toBe(200);
  return done.json();
}

const external = (s: Session, cid: string, body: Json) =>
  req(s, 'POST', `/celebrations/${cid}/media/external`, body);

describe('uploads', () => {
  it('start → PUT image and thumb → complete; the owner DTO carries signed URLs; GET lists it with the storage used', async () => {
    const { owner, c } = await site('Up');
    const start = await req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
      album: 'gallery',
      contentType: 'image/jpeg',
      size: JPEG.byteLength,
      width: 2560,
      height: 1707,
      caption: '  Mehendi night ',
      thumb: { contentType: 'image/png', size: TINY_PNG.byteLength },
    });
    expect(start.statusCode, start.body).toBe(201);
    const up = start.json();
    expect(up).toEqual({
      mediaId: expect.stringMatching(/^[a-f0-9]{24}$/),
      uploadUrl: expect.stringContaining('/api/v1/_local-storage/object?'),
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(JPEG.byteLength) },
      thumbUploadUrl: expect.stringContaining('/api/v1/_local-storage/object?'),
      thumbHeaders: { 'Content-Type': 'image/png', 'Content-Length': String(TINY_PNG.byteLength) },
      expiresAt: expect.any(String),
    });
    const row = await t.db.celebrationMedia.findOne({ _id: new ObjectId(up.mediaId) });
    expect(row).toMatchObject({ status: 'pending', kind: 'upload', type: 'image', album: 'gallery' });
    expect(row!.r2Key).toBe(`celebrations/${c.id}/gallery/${up.mediaId}.jpg`);
    expect(row!.thumbR2Key).toBe(`celebrations/${c.id}/gallery/${up.mediaId}.thumb.png`);
    // pending items are not listed
    expect((await ok(owner, 'GET', `/celebrations/${c.id}/media`)).items).toEqual([]);

    // completing before the PUT, then before the thumb's PUT
    const early = await req(owner, 'POST', `/celebrations/${c.id}/media/${up.mediaId}/complete`);
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe('media_not_ready');
    expect((await putObject(up.uploadUrl, JPEG, 'image/jpeg')).statusCode).toBe(204);
    const noThumb = await req(owner, 'POST', `/celebrations/${c.id}/media/${up.mediaId}/complete`);
    expect(noThumb.statusCode).toBe(409);
    expect(noThumb.json().error.message).toContain('thumbnail');
    expect((await putObject(up.thumbUploadUrl, TINY_PNG, 'image/png')).statusCode).toBe(204);

    const done = await req(owner, 'POST', `/celebrations/${c.id}/media/${up.mediaId}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.headers['cache-control']).toBe('private, no-store');
    expect(done.json()).toEqual({
      id: up.mediaId,
      album: 'gallery',
      kind: 'upload',
      type: 'image',
      url: expect.stringContaining('/api/v1/_local-storage/object?'),
      thumbUrl: expect.stringContaining('/api/v1/_local-storage/object?'),
      caption: 'Mehendi night',
      width: 2560,
      height: 1707,
      eventId: null,
      ownerRef: null,
      order: 0,
      sizeBytes: JPEG.byteLength + TINY_PNG.byteLength,
      linkCheck: null,
      createdAt: expect.any(String),
    });
    // the signed URL serves the image
    const get = await t.app.inject({ method: 'GET', url: done.json().url });
    expect(get.statusCode).toBe(200);
    expect(get.rawPayload.equals(JPEG)).toBe(true);
    // completing again: the same item
    const again = await req(owner, 'POST', `/celebrations/${c.id}/media/${up.mediaId}/complete`);
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(up.mediaId);

    const list = await req(owner, 'GET', `/celebrations/${c.id}/media?album=gallery`);
    expect(list.headers['cache-control']).toBe('private, no-store');
    expect(list.json()).toEqual({
      items: [expect.objectContaining({ id: up.mediaId })],
      storage: { usedBytes: JPEG.byteLength + TINY_PNG.byteLength, limitBytes: MAX_CELEBRATION_MEDIA_BYTES },
    });
  });

  it('types and sizes: 415 for other types (and PDFs outside invitations), 413 past the caps', async () => {
    const { owner, c, eventId } = await site('Types');
    const start = (body: Json) => req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, body);
    const cases: [Json, number][] = [
      [{ album: 'gallery', contentType: 'image/gif', size: 100 }, 415],
      [{ album: 'gallery', contentType: 'image/svg+xml', size: 100 }, 415],
      [{ album: 'gallery', contentType: 'application/pdf', size: 100 }, 415],
      [{ album: 'cover', contentType: 'application/pdf', size: 100 }, 415],
      [{ album: 'gallery', contentType: 'image/jpeg', size: MEDIA_IMAGE_MAX_BYTES + 1 }, 413],
      [{ album: 'invitation', eventId, contentType: 'application/pdf', size: MEDIA_PDF_MAX_BYTES + 1 }, 413],
      [
        {
          album: 'gallery',
          contentType: 'image/jpeg',
          size: 100,
          thumb: { contentType: 'image/png', size: MEDIA_THUMB_MAX_BYTES + 1 },
        },
        413,
      ],
      [
        {
          album: 'gallery',
          contentType: 'image/jpeg',
          size: 100,
          thumb: { contentType: 'image/gif', size: 10 },
        },
        415,
      ],
      [{ album: 'album_link', contentType: 'image/jpeg', size: 100 }, 400],
      [{ album: 'upi_qr', contentType: 'image/png', size: 100 }, 400],
    ];
    for (const [body, status] of cases) {
      const res = await start(body);
      expect(res.statusCode, `${JSON.stringify(body)}: ${res.body}`).toBe(status);
    }
    // at the caps: fine
    expect(
      (await start({ album: 'gallery', contentType: 'image/webp', size: MEDIA_IMAGE_MAX_BYTES })).statusCode,
    ).toBe(201);
    expect(
      (
        await start({
          album: 'invitation',
          eventId,
          contentType: 'application/pdf',
          size: MEDIA_PDF_MAX_BYTES,
        })
      ).statusCode,
    ).toBe(201);
    expect(MEDIA_IMAGE_MAX_BYTES).toBe(3 * 1024 * 1024);
    expect(MEDIA_PDF_MAX_BYTES).toBe(4 * 1024 * 1024);
    expect(MEDIA_THUMB_MAX_BYTES).toBe(300 * 1024);
  });

  it('what an item is for: eventId only (and required) for invitation, ownerRef for registry and goal', async () => {
    const { owner, c, eventId } = await site('Target');
    const start = (body: Json) =>
      req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
        contentType: 'image/png',
        size: 100,
        ...body,
      });
    expect((await start({ album: 'invitation' })).statusCode).toBe(400);
    expect((await start({ album: 'invitation', eventId: new ObjectId().toHexString() })).statusCode).toBe(
      404,
    );
    expect((await start({ album: 'gallery', eventId })).statusCode).toBe(400);
    expect((await start({ album: 'registry' })).statusCode).toBe(400);
    expect((await start({ album: 'registry', ownerRef: new ObjectId().toHexString() })).statusCode).toBe(404);
    expect((await start({ album: 'gallery', ownerRef: new ObjectId().toHexString() })).statusCode).toBe(400);
    expect((await start({ album: 'invitation', eventId })).statusCode).toBe(201);
  });

  it('a wrong size is 422 upload_mismatch and a wrong type 415; both discard the upload and its objects', async () => {
    const { owner, c } = await site('Mismatch');
    const begin = async (size: number, type = 'image/png') =>
      (await ok(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
        album: 'gallery',
        contentType: type,
        size,
      })) as {
        mediaId: string;
        uploadUrl: string;
      };
    // declared 10 bytes more than the PUT (the local driver, unlike R2, does not enforce Content-Length)
    const wrongSize = await begin(TINY_PNG.byteLength + 10);
    await putObject(wrongSize.uploadUrl, TINY_PNG, 'image/png');
    const res = await req(owner, 'POST', `/celebrations/${c.id}/media/${wrongSize.mediaId}/complete`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({
      code: 'upload_mismatch',
      details: { declared: TINY_PNG.byteLength + 10, actual: TINY_PNG.byteLength },
    });
    const gone = await t.db.celebrationMedia.findOne({ _id: new ObjectId(wrongSize.mediaId) });
    expect(gone).toMatchObject({ status: 'deleted', objectDeleted: true });
    expect(objectExists(gone!.r2Key!)).toBe(false);
    expect(
      (await req(owner, 'POST', `/celebrations/${c.id}/media/${wrongSize.mediaId}/complete`)).statusCode,
    ).toBe(404);

    // a JPEG declared as PNG
    const notPng = await begin(JPEG.byteLength);
    await putObject(notPng.uploadUrl, JPEG, 'image/png');
    const bad = await req(owner, 'POST', `/celebrations/${c.id}/media/${notPng.mediaId}/complete`);
    expect(bad.statusCode).toBe(415);
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(notPng.mediaId) }))?.status).toBe(
      'deleted',
    );
  });

  it('an invitation PDF is checked by its magic bytes too', async () => {
    const { owner, c, eventId } = await site('Pdf');
    const item = await upload(
      owner,
      c.id,
      { album: 'invitation', eventId },
      { bytes: PDF, type: 'application/pdf' },
    );
    expect(item).toMatchObject({ type: 'pdf', kind: 'upload', eventId, thumbUrl: null });
    expect(item.url).toContain('.pdf');
  });

  it('owner or partner; anyone else 404', async () => {
    const { owner, c } = await site('Who');
    const partner = await register(t.app, 'WhoPartner');
    const stranger = await register(t.app, 'WhoStranger');
    await pair(t.app, owner, partner);
    expect((await req(stranger, 'GET', `/celebrations/${c.id}/media`)).statusCode).toBe(404);
    expect(
      (await external(stranger, c.id, { album: 'gallery', type: 'image', url: 'https://x.example/a.jpg' }))
        .statusCode,
    ).toBe(404);
    expect((await req(null, 'GET', `/celebrations/${c.id}/media`)).statusCode).toBe(401);
    const item = await upload(partner, c.id, { album: 'gallery' });
    expect((await req(stranger, 'DELETE', `/celebrations/${c.id}/media/${item.id}`)).statusCode).toBe(404);
    expect((await req(owner, 'GET', `/celebrations/${c.id}/media`)).json().items).toHaveLength(1);
  });
});

describe('the cover', () => {
  it('completing a cover sets celebration.cover (version + 1) and deletes the previous one; PATCH cover: null goes back to the template', async () => {
    const { owner, c } = await site('Cover');
    const before = (await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration;
    expect(before.cover).toBeNull();
    const first = await upload(
      owner,
      c.id,
      { album: 'cover', width: 1600, height: 900 },
      { bytes: TINY_PNG, type: 'image/png' },
      { bytes: TINY_PNG, type: 'image/png' },
    );
    const after = (await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration;
    expect(after.cover).toEqual({ mediaId: first.id });
    expect(after.version).toBe(before.version + 1);

    const page = (await pub(`/public/c/${c.slug}`)).json();
    expect(page.cover).toEqual({
      url: expect.any(String),
      thumbUrl: expect.any(String),
      width: 1600,
      height: 900,
    });

    // a second cover replaces the first, row and objects
    const firstRow = await t.db.celebrationMedia.findOne({ _id: new ObjectId(first.id) });
    const second = await upload(owner, c.id, { album: 'cover' });
    expect((await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration.cover).toEqual({
      mediaId: second.id,
    });
    const old = await t.db.celebrationMedia.findOne({ _id: new ObjectId(first.id) });
    expect(old).toMatchObject({ status: 'deleted', objectDeleted: true });
    expect(objectExists(firstRow!.r2Key!)).toBe(false);
    expect(objectExists(firstRow!.thumbR2Key!)).toBe(false);

    // an external cover replaces it too
    const ext = await external(owner, c.id, {
      album: 'cover',
      type: 'image',
      url: 'https://img.example/cover.jpg',
    });
    expect(ext.statusCode, ext.body).toBe(201);
    expect((await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration.cover).toEqual({
      mediaId: ext.json().id,
    });
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(second.id) }))?.status).toBe('deleted');

    const cleared = await ok(owner, 'PATCH', `/celebrations/${c.id}`, { cover: null });
    expect(cleared.celebration.cover).toBeNull();
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(ext.json().id) }))?.status).toBe(
      'deleted',
    );
    expect((await pub(`/public/c/${c.slug}`)).json().cover).toBeNull();
    // only null is accepted
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}`, { cover: { mediaId: second.id } })).statusCode,
    ).toBe(400);
  });

  it('deleting the cover item goes back to the template (version + 1)', async () => {
    const { owner, c } = await site('CoverDel');
    const item = await upload(owner, c.id, { album: 'cover' });
    const v = (await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration.version;
    const row = await t.db.celebrationMedia.findOne({ _id: new ObjectId(item.id) });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/media/${item.id}`)).statusCode).toBe(204);
    const after = (await ok(owner, 'GET', `/celebrations/${c.id}`)).celebration;
    expect(after.cover).toBeNull();
    expect(after.version).toBe(v + 1);
    expect(objectExists(row!.r2Key!)).toBe(false);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/media/${item.id}`)).statusCode).toBe(404);
  });
});

describe('gallery, album links and their limits', () => {
  it('external pictures and links: validated, attached at once, checked after the answer', async () => {
    const { owner, c } = await site('Ext');
    for (const [body, status] of [
      [{ album: 'gallery', type: 'image', url: 'http://img.example/a.jpg' }, 400],
      [{ album: 'gallery', type: 'image', url: 'https://user:pw@img.example/a.jpg' }, 400],
      [{ album: 'gallery', type: 'image', url: 'https://img.example:8443/a.jpg' }, 400],
      [{ album: 'gallery', type: 'link', url: 'https://img.example/a' }, 400],
      [{ album: 'album_link', type: 'image', url: 'https://img.example/a.jpg' }, 400],
      [{ album: 'registry', type: 'image', url: 'https://img.example/a.jpg' }, 400],
      [{ album: 'gallery', type: 'pdf', url: 'https://img.example/a.pdf' }, 400],
      [{ album: 'gallery', type: 'image', url: `https://img.example/${'a'.repeat(2000)}` }, 400],
    ] as [Json, number][]) {
      expect((await external(owner, c.id, body)).statusCode, JSON.stringify(body)).toBe(status);
    }
    const res = await external(owner, c.id, {
      album: 'gallery',
      type: 'image',
      url: 'https://img.example/haldi.jpg',
      caption: 'Haldi',
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({
      kind: 'external',
      type: 'image',
      url: 'https://img.example/haldi.jpg',
      thumbUrl: null,
      sizeBytes: null,
      linkCheck: { status: 'unchecked', httpStatus: null, checkedAt: null },
    });
    await t.ctx.background.drain();
    expect(checked).toContain('https://img.example/haldi.jpg');
    const [item] = (await ok(owner, 'GET', `/celebrations/${c.id}/media?album=gallery`)).items;
    expect(item.linkCheck).toEqual({ status: 'ok', httpStatus: 200, checkedAt: expect.any(String) });
  });

  it(`at most ${MAX_GALLERY_ITEMS} gallery items (uploads and external together) and ${MAX_ALBUM_LINKS} album links: 409 media_limit`, async () => {
    const { owner, c } = await site('Limits');
    await upload(owner, c.id, { album: 'gallery' });
    for (let i = 1; i < MAX_GALLERY_ITEMS; i++) {
      const res = await external(owner, c.id, {
        album: 'gallery',
        type: 'image',
        url: `https://img.example/${i}.jpg`,
      });
      expect(res.statusCode, res.body).toBe(201);
    }
    const full = await external(owner, c.id, {
      album: 'gallery',
      type: 'image',
      url: 'https://img.example/x.jpg',
    });
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toMatchObject({
      code: 'media_limit',
      details: { album: 'gallery', max: MAX_GALLERY_ITEMS },
    });
    const fullUpload = await req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
      album: 'gallery',
      contentType: 'image/png',
      size: 100,
    });
    expect(fullUpload.statusCode).toBe(409);
    expect(fullUpload.json().error.code).toBe('media_limit');

    for (let i = 0; i < MAX_ALBUM_LINKS; i++) {
      expect(
        (
          await external(owner, c.id, {
            album: 'album_link',
            type: 'link',
            url: `https://photos.example/${i}`,
          })
        ).statusCode,
      ).toBe(201);
    }
    const links = await external(owner, c.id, {
      album: 'album_link',
      type: 'link',
      url: 'https://photos.example/x',
    });
    expect(links.statusCode).toBe(409);
    expect(links.json().error.code).toBe('media_limit');
  });

  it('409 storage_full past 150 MiB per site (pending uploads count while pending)', async () => {
    const { owner, c } = await site('Full');
    const now = t.clock.now();
    const bigId = new ObjectId();
    await t.db.celebrationMedia.insertOne({
      _id: bigId,
      celebrationId: new ObjectId(c.id),
      kind: 'upload',
      type: 'image',
      album: 'gallery',
      r2Key: `celebrations/${c.id}/gallery/${new ObjectId().toHexString()}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: MAX_CELEBRATION_MEDIA_BYTES - 1000,
      status: 'pending',
      uploadedBy: new ObjectId(owner.user.id),
      objectDeleted: false,
      createdAt: now,
      readyAt: null,
      deletedAt: null,
    });
    const res = await req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
      album: 'gallery',
      contentType: 'image/png',
      size: 2000,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'storage_full',
      details: { usedBytes: MAX_CELEBRATION_MEDIA_BYTES - 1000, limitBytes: MAX_CELEBRATION_MEDIA_BYTES },
    });
    expect(
      (
        await req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
          album: 'gallery',
          contentType: 'image/png',
          size: 900,
        })
      ).statusCode,
    ).toBe(201);
    // an abandoned pending upload stops counting once its URL is long expired
    await t.db.celebrationMedia.updateOne(
      { _id: bigId },
      { $set: { createdAt: new Date(now.getTime() - 2 * 3600 * 1000) } },
    );
    expect(
      (
        await req(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
          album: 'gallery',
          contentType: 'image/png',
          size: 5000,
        })
      ).statusCode,
    ).toBe(201);
  });

  it('reorder: exactly the album’s ready items, each once (400 otherwise); captions; the public order follows', async () => {
    const { owner, c } = await site('Order');
    const a = await upload(owner, c.id, { album: 'gallery', caption: 'A' });
    const b = (
      await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://img.example/b.jpg' })
    ).json();
    const d = await upload(owner, c.id, { album: 'gallery' });
    expect([a.order, b.order, d.order]).toEqual([0, 1, 2]);
    const put = (body: Json) => req(owner, 'PUT', `/celebrations/${c.id}/media/order`, body);
    expect((await put({ album: 'gallery', ids: [a.id, b.id] })).statusCode).toBe(400);
    expect((await put({ album: 'gallery', ids: [a.id, a.id, b.id] })).statusCode).toBe(400);
    expect(
      (await put({ album: 'gallery', ids: [a.id, b.id, new ObjectId().toHexString()] })).statusCode,
    ).toBe(400);
    expect((await put({ album: 'cover', ids: [] })).statusCode).toBe(400);
    expect(
      (await put({ album: 'gallery', eventId: new ObjectId().toHexString(), ids: [a.id, b.id, d.id] }))
        .statusCode,
    ).toBe(400);
    const res = await put({ album: 'gallery', ids: [d.id, a.id, b.id] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().items.map((x: Json) => [x.id, x.order])).toEqual([
      [d.id, 0],
      [a.id, 1],
      [b.id, 2],
    ]);
    const cap = await req(owner, 'PATCH', `/celebrations/${c.id}/media/${b.id}`, { caption: 'Baraat' });
    expect(cap.json().caption).toBe('Baraat');
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}/media/${b.id}`, { caption: 'x'.repeat(301) }))
        .statusCode,
    ).toBe(400);
    expect(
      (await req(owner, 'PATCH', `/celebrations/${c.id}/media/${b.id}`, { caption: '' })).json().caption,
    ).toBeNull();

    const page = (await pub(`/public/c/${c.slug}`)).json();
    expect(page.gallery.map((g: Json) => g.id)).toEqual([d.id, a.id, b.id]);
    expect(page.gallery[1]).toEqual({
      id: a.id,
      url: expect.any(String),
      thumbUrl: null,
      caption: 'A',
      width: null,
      height: null,
    });
    expect(page.gallery[2]).toMatchObject({ url: 'https://img.example/b.jpg', thumbUrl: null });
  });
});

describe('event invitations', () => {
  it('items of an event, up to 6; mode media needs one (409 invitation_empty); mediaIds follow order and deletes', async () => {
    const { owner, c, eventId } = await site('Inv');
    const empty = await req(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, {
      invitation: { mode: 'media' },
    });
    expect(empty.statusCode).toBe(409);
    expect(empty.json().error.code).toBe('invitation_empty');
    expect(
      (
        await req(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, {
          invitation: { mode: 'other' },
        })
      ).statusCode,
    ).toBe(400);

    const img = await upload(owner, c.id, { album: 'invitation', eventId, width: 1080, height: 1920 });
    const pdf = await upload(
      owner,
      c.id,
      { album: 'invitation', eventId },
      { bytes: PDF, type: 'application/pdf' },
    );
    const link = (
      await external(owner, c.id, {
        album: 'invitation',
        eventId,
        type: 'link',
        url: 'https://www.canva.com/design/abc/view',
        caption: 'Our card',
      })
    ).json();
    const getEvent = async () =>
      (await ok(owner, 'GET', `/celebrations/${c.id}`)).events.find((e: Json) => e.id === eventId);
    expect((await getEvent()).invitation).toEqual({ mode: 'template', mediaIds: [img.id, pdf.id, link.id] });
    // template mode: the public event shows none of them
    let page = (await pub(`/public/c/${c.slug}`)).json();
    expect(page.events[0].invitation).toEqual({ mode: 'template', items: [] });

    const patched = await ok(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, {
      invitation: { mode: 'media' },
    });
    expect(patched.event.invitation).toEqual({ mode: 'media', mediaIds: [img.id, pdf.id, link.id] });
    page = (await pub(`/public/c/${c.slug}`)).json();
    expect(page.events[0].invitation).toEqual({
      mode: 'media',
      items: [
        { type: 'image', url: expect.any(String), thumbUrl: null, caption: null, width: 1080, height: 1920 },
        { type: 'pdf', url: expect.any(String), thumbUrl: null, caption: null, width: null, height: null },
        {
          type: 'link',
          url: 'https://www.canva.com/design/abc/view',
          thumbUrl: null,
          caption: 'Our card',
          width: null,
          height: null,
        },
      ],
    });
    // the event page and the order
    const reordered = await req(owner, 'PUT', `/celebrations/${c.id}/media/order`, {
      album: 'invitation',
      eventId,
      ids: [link.id, img.id, pdf.id],
    });
    expect(reordered.statusCode, reordered.body).toBe(200);
    expect((await getEvent()).invitation.mediaIds).toEqual([link.id, img.id, pdf.id]);
    expect(
      (
        await req(owner, 'PUT', `/celebrations/${c.id}/media/order`, {
          album: 'invitation',
          ids: [link.id, img.id, pdf.id],
        })
      ).statusCode,
    ).toBe(400);
    const eventPage = (await pub(`/public/c/${c.slug}/${'wedding'}`)).json();
    expect(eventPage.event.invitation.items.map((x: Json) => x.type)).toEqual(['link', 'image', 'pdf']);
    expect(Object.keys(eventPage).sort()).toEqual(['albumLinks', 'celebration', 'cover', 'event', 'gallery']);

    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/media/${img.id}`)).statusCode).toBe(204);
    expect((await getEvent()).invitation).toEqual({ mode: 'media', mediaIds: [link.id, pdf.id] });

    // at most 6 per event
    for (let i = 0; i < MAX_INVITATION_ITEMS - 2; i++) {
      expect(
        (
          await external(owner, c.id, {
            album: 'invitation',
            eventId,
            type: 'image',
            url: `https://img.example/i${i}.jpg`,
          })
        ).statusCode,
      ).toBe(201);
    }
    const full = await external(owner, c.id, {
      album: 'invitation',
      eventId,
      type: 'image',
      url: 'https://img.example/x.jpg',
    });
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toMatchObject({
      code: 'media_limit',
      details: { album: 'invitation', max: 6 },
    });
  });

  it('deleting an event removes its invitation items and objects', async () => {
    const { owner, c, eventId } = await site('InvDel');
    const { event: other } = await ok(owner, 'POST', `/celebrations/${c.id}/events`, {
      kind: 'haldi',
      title: 'Haldi',
      startsAt: '2027-02-19T10:00:00+05:30',
    });
    const item = await upload(owner, c.id, { album: 'invitation', eventId });
    const row = await t.db.celebrationMedia.findOne({ _id: new ObjectId(item.id) });
    expect(objectExists(row!.r2Key!)).toBe(true);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/events/${eventId}`)).statusCode).toBe(204);
    expect(await t.db.celebrationMedia.findOne({ _id: new ObjectId(item.id) })).toMatchObject({
      status: 'deleted',
      objectDeleted: true,
    });
    expect(objectExists(row!.r2Key!)).toBe(false);
    expect(other.id).toBeTruthy();
  });
});

describe('gift and goal pictures', () => {
  it('an upload becomes the gift’s imageMediaId (imageUrl cleared, version + 1); a new imageUrl replaces it; the public registry gets a signed URL', async () => {
    const { owner, c } = await site('Reg');
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: true } });
    const { item } = await ok(owner, 'POST', `/celebrations/${c.id}/registry/items`, {
      name: 'Toaster',
      imageUrl: 'https://shop.example/toaster.jpg',
    });
    const pic = await upload(owner, c.id, { album: 'registry', ownerRef: item.id });
    expect(pic.ownerRef).toBe(item.id);
    const [fresh] = (await ok(owner, 'GET', `/celebrations/${c.id}/registry/items`)).items;
    expect(fresh).toMatchObject({ imageUrl: null, imageMediaId: pic.id, version: item.version + 1 });
    const publicItem = (await pub(`/public/c/${c.slug}/registry`)).json().items[0];
    expect(publicItem.imageUrl).toContain('/api/v1/_local-storage/object?');
    expect(publicItem).not.toHaveProperty('imageMediaId');

    // a second upload replaces the first
    const pic2 = await upload(owner, c.id, { album: 'registry', ownerRef: item.id });
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(pic.id) }))?.status).toBe('deleted');
    // a URL replaces the upload
    const patched = await ok(owner, 'PATCH', `/celebrations/${c.id}/registry/items/${item.id}`, {
      imageUrl: 'https://shop.example/new.jpg',
    });
    expect(patched.item).toMatchObject({ imageUrl: 'https://shop.example/new.jpg', imageMediaId: null });
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(pic2.id) }))?.status).toBe('deleted');

    // deleting the gift deletes its picture
    const pic3 = await upload(owner, c.id, { album: 'registry', ownerRef: item.id });
    const row3 = await t.db.celebrationMedia.findOne({ _id: new ObjectId(pic3.id) });
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}/registry/items/${item.id}`)).statusCode).toBe(
      204,
    );
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(pic3.id) }))?.status).toBe('deleted');
    expect(objectExists(row3!.r2Key!)).toBe(false);
    // an upload for a gift deleted before it completes is discarded
    const { item: other } = await ok(owner, 'POST', `/celebrations/${c.id}/registry/items`, {
      name: 'Kettle',
    });
    const start = await ok(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
      album: 'registry',
      ownerRef: other.id,
      contentType: 'image/png',
      size: TINY_PNG.byteLength,
    });
    await putObject(start.uploadUrl, TINY_PNG, 'image/png');
    await ok(owner, 'DELETE', `/celebrations/${c.id}/registry/items/${other.id}`);
    const late = await req(owner, 'POST', `/celebrations/${c.id}/media/${start.mediaId}/complete`);
    expect(late.statusCode).toBe(404);
    expect((await t.db.celebrationMedia.findOne({ _id: new ObjectId(start.mediaId) }))?.status).toBe(
      'deleted',
    );
  });

  it('goals too; deleting the picture item clears imageMediaId', async () => {
    const { owner, c } = await site('Goal');
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, {
      upi: { upiId: 'mira.arjun@okaxis' },
      gifts: { money: true },
    });
    const { goal } = await ok(owner, 'POST', `/celebrations/${c.id}/gifts/goals`, { title: 'Honeymoon' });
    const pic = await upload(owner, c.id, { album: 'goal', ownerRef: goal.id });
    expect((await ok(owner, 'GET', `/celebrations/${c.id}/gifts/goals`)).goals[0]).toMatchObject({
      imageMediaId: pic.id,
      version: 2,
    });
    expect((await pub(`/public/c/${c.slug}/gifts`)).json().goals[0].imageUrl).toContain('_local-storage');
    await ok(owner, 'DELETE', `/celebrations/${c.id}/media/${pic.id}`);
    expect((await ok(owner, 'GET', `/celebrations/${c.id}/gifts/goals`)).goals[0]).toMatchObject({
      imageMediaId: null,
      imageUrl: null,
      version: 3,
    });
    expect((await pub(`/public/c/${c.slug}/gifts`)).json().goals[0].imageUrl).toBeNull();
  });
});

describe('link checks', () => {
  it('a broken, not_image or blocked external picture is left out of public pages; the cover falls back; links always show', async () => {
    const { owner, c, eventId } = await site('Broken');
    linkResults.set('https://bad.example/cover.jpg', { status: 'broken', httpStatus: 404 });
    linkResults.set('https://photos.app.goo.gl/page', { status: 'not_image', httpStatus: 200 });
    linkResults.set('https://bad.example/blocked.jpg', { status: 'blocked', httpStatus: null });
    linkResults.set('https://bad.example/album', { status: 'broken', httpStatus: 500 });
    await external(owner, c.id, { album: 'cover', type: 'image', url: 'https://bad.example/cover.jpg' });
    await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://photos.app.goo.gl/page' });
    await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://bad.example/blocked.jpg' });
    await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://good.example/a.jpg' });
    await external(owner, c.id, {
      album: 'album_link',
      type: 'link',
      url: 'https://bad.example/album',
      caption: 'Full album',
    });
    await external(owner, c.id, {
      album: 'invitation',
      eventId,
      type: 'image',
      url: 'https://bad.example/blocked.jpg',
    });
    await ok(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, { invitation: { mode: 'media' } });
    await t.ctx.background.drain();

    const page = (await pub(`/public/c/${c.slug}`)).json();
    expect(page.cover).toBeNull();
    expect(page.gallery.map((g: Json) => g.url)).toEqual(['https://good.example/a.jpg']);
    expect(page.albumLinks).toEqual([{ title: 'Full album', url: 'https://bad.example/album' }]);
    expect(page.events[0].invitation).toEqual({ mode: 'template', items: [] });
    const statuses = (await ok(owner, 'GET', `/celebrations/${c.id}/media`)).items.map((i: Json) => [
      i.album,
      (i.linkCheck as Json).status,
    ]);
    expect(statuses).toEqual(
      expect.arrayContaining([
        ['cover', 'broken'],
        ['gallery', 'not_image'],
        ['gallery', 'blocked'],
        ['gallery', 'ok'],
        ['album_link', 'broken'],
        ['invitation', 'blocked'],
      ]),
    );
  });

  it('POST …/check: a fresh check of an external item, at most one a minute; uploads are 400', async () => {
    const { owner, c } = await site('Check');
    const item = (
      await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://flaky.example/a.jpg' })
    ).json();
    await t.ctx.background.drain();
    linkResults.set('https://flaky.example/a.jpg', { status: 'broken', httpStatus: 503 });
    const first = await req(owner, 'POST', `/celebrations/${c.id}/media/${item.id}/check`);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().linkCheck).toEqual({
      status: 'broken',
      httpStatus: 503,
      checkedAt: expect.any(String),
    });
    const again = await req(owner, 'POST', `/celebrations/${c.id}/media/${item.id}/check`);
    expect(again.statusCode).toBe(429);
    expect(again.json().error.code).toBe('rate_limited');
    expect(Number(again.headers['retry-after'])).toBeGreaterThan(0);
    t.clock.advance(61_000);
    linkResults.set('https://flaky.example/a.jpg', { status: 'ok', httpStatus: 200 });
    expect(
      (await req(owner, 'POST', `/celebrations/${c.id}/media/${item.id}/check`)).json().linkCheck.status,
    ).toBe('ok');
    const up = await upload(owner, c.id, { album: 'gallery' });
    expect((await req(owner, 'POST', `/celebrations/${c.id}/media/${up.id}/check`)).statusCode).toBe(400);
  });

  it('GET …/link-checks lists every external link the site uses; registry, goal and venue URLs are checked in the background', async () => {
    const { owner, c, eventId } = await site('Links');
    linkResults.set('https://shop.example/broken.jpg', { status: 'not_image', httpStatus: 200 });
    await ok(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, {
      venue: { mapUrl: 'https://maps.example/venue' },
    });
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { gifts: { physical: true } });
    const { item } = await ok(owner, 'POST', `/celebrations/${c.id}/registry/items`, {
      name: 'Lamp',
      imageUrl: 'https://shop.example/broken.jpg',
      productUrl: 'https://shop.example/lamp',
    });
    const media = (
      await external(owner, c.id, {
        album: 'album_link',
        type: 'link',
        url: 'https://photos.example/all',
        caption: 'All photos',
      })
    ).json();
    await t.ctx.background.drain();

    const res = await req(owner, 'GET', `/celebrations/${c.id}/link-checks`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json().items).toEqual([
      {
        url: 'https://photos.example/all',
        where: 'album_link',
        field: 'link',
        label: 'All photos',
        status: 'ok',
        httpStatus: 200,
        checkedAt: expect.any(String),
        mediaId: media.id,
        eventId: null,
        ownerRef: null,
      },
      {
        url: 'https://shop.example/broken.jpg',
        where: 'registry',
        field: 'image',
        label: 'Lamp',
        status: 'not_image',
        httpStatus: 200,
        checkedAt: expect.any(String),
        mediaId: null,
        eventId: null,
        ownerRef: item.id,
      },
      expect.objectContaining({
        url: 'https://shop.example/lamp',
        where: 'registry',
        field: 'product',
        status: 'ok',
      }),
      expect.objectContaining({
        url: 'https://maps.example/venue',
        where: 'venue',
        field: 'map',
        label: 'The wedding',
        eventId,
      }),
    ]);
    // a gift picture whose link is bad is left out of the public registry; product links always show
    const pubItem = (await pub(`/public/c/${c.slug}/registry`)).json().items[0];
    expect(pubItem).toMatchObject({ imageUrl: null, productUrl: 'https://shop.example/lamp' });

    // a URL the site no longer uses loses its row
    await ok(owner, 'PATCH', `/celebrations/${c.id}/registry/items/${item.id}`, { productUrl: null });
    await t.ctx.background.drain();
    const rows = await t.db.linkChecks.find({ celebrationId: new ObjectId(c.id) }).toArray();
    expect(rows.map((r) => r.url).sort()).toEqual([
      'https://maps.example/venue',
      'https://shop.example/broken.jpg',
    ]);
    expect(
      (await req(await register(t.app, 'LinksStranger'), 'GET', `/celebrations/${c.id}/link-checks`))
        .statusCode,
    ).toBe(404);
  });
});

describe('the personal page and the privacy of public media', () => {
  it('the personal route carries cover, gallery and albumLinks; no public answer carries r2Key, uploadedBy, sizeBytes or linkCheck', async () => {
    const { owner, c, eventId } = await site('Pers');
    await ok(owner, 'PATCH', `/celebrations/${c.id}`, { personalLinks: true });
    await upload(
      owner,
      c.id,
      { album: 'cover' },
      { bytes: TINY_PNG, type: 'image/png' },
      { bytes: TINY_PNG, type: 'image/png' },
    );
    await upload(owner, c.id, { album: 'gallery', caption: 'Sangeet' });
    await external(owner, c.id, {
      album: 'album_link',
      type: 'link',
      url: 'https://photos.example/all',
      caption: 'All',
    });
    await upload(owner, c.id, { album: 'invitation', eventId });
    await ok(owner, 'PATCH', `/celebrations/${c.id}/events/${eventId}`, { invitation: { mode: 'media' } });
    const { guest } = await ok(owner, 'POST', `/celebrations/${c.id}/guests`, { name: 'Kavya' });
    const { token } = await ok(owner, 'POST', `/celebrations/${c.id}/guests/${guest.id}/link`, {});
    const personal = await pub(`/public/i/${token}`);
    expect(personal.statusCode).toBe(200);
    const body = personal.json();
    expect(body.cover).toMatchObject({ url: expect.any(String), thumbUrl: expect.any(String) });
    expect(body.gallery).toHaveLength(1);
    expect(body.albumLinks).toEqual([{ title: 'All', url: 'https://photos.example/all' }]);
    expect(body.events[0].invitation.mode).toBe('media');
    for (const res of [
      personal,
      await pub(`/public/c/${c.slug}`),
      await pub(`/public/c/${c.slug}/wedding`),
    ]) {
      for (const key of [
        'r2Key',
        'thumbR2Key',
        'uploadedBy',
        'sizeBytes',
        'linkCheck',
        'mimeType',
        'ownerRef',
        'objectDeleted',
      ]) {
        expect(res.body).not.toContain(`"${key}"`);
      }
      expect(res.body).not.toContain(owner.user.id);
    }
  });
});

describe('deletes, cleanup and the schema', () => {
  it('deleting a celebration removes every row and object, thumbs included, and its link checks', async () => {
    const { owner, c } = await site('Cascade');
    const item = await upload(
      owner,
      c.id,
      { album: 'gallery' },
      { bytes: TINY_PNG, type: 'image/png' },
      { bytes: TINY_PNG, type: 'image/png' },
    );
    await ok(
      owner,
      'PATCH',
      `/celebrations/${c.id}/events/${(await ok(owner, 'GET', `/celebrations/${c.id}`)).events[0].id}`,
      {
        venue: { mapUrl: 'https://maps.example/x' },
      },
    );
    await t.ctx.background.drain();
    const row = await t.db.celebrationMedia.findOne({ _id: new ObjectId(item.id) });
    expect(objectExists(row!.thumbR2Key!)).toBe(true);
    expect(await t.db.linkChecks.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(1);
    expect((await req(owner, 'DELETE', `/celebrations/${c.id}`)).statusCode).toBe(204);
    expect(await t.db.celebrationMedia.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(await t.db.linkChecks.countDocuments({ celebrationId: new ObjectId(c.id) })).toBe(0);
    expect(objectExists(row!.r2Key!)).toBe(false);
    expect(objectExists(row!.thumbR2Key!)).toBe(false);
  });

  it('the cleanup worker discards uploads pending for 24 h (every album), retries failed deletes and checks due links', async () => {
    const { owner, c } = await site('Clean');
    const start = await ok(owner, 'POST', `/celebrations/${c.id}/media/uploads`, {
      album: 'gallery',
      contentType: 'image/png',
      size: TINY_PNG.byteLength,
    });
    await putObject(start.uploadUrl, TINY_PNG, 'image/png');
    const pending = await t.db.celebrationMedia.findOne({ _id: new ObjectId(start.mediaId) });
    const ext = (
      await external(owner, c.id, { album: 'gallery', type: 'image', url: 'https://later.example/a.jpg' })
    ).json();
    await t.ctx.background.drain();

    const before = checked.length;
    const worker = new CleanupWorker(t.db, t.storage, t.clock.now, pino({ level: 'silent' }), {
      intervalMs: 60_000,
      abandonedUploadHours: 24,
      linkChecks: new SiteLinkService({
        db: t.db,
        linkChecker: checker,
        now: t.clock.now,
        logger: pino({ level: 'silent' }),
      }),
    });
    t.clock.advance(25 * 3600 * 1000);
    const report = await worker.runOnce();
    expect(report.celebrationUploadsAbandoned).toBeGreaterThanOrEqual(1);
    // every link of this file's sites is due now: at most 25 per run, until none is left
    let runs = 1;
    let last = report;
    while (last.linksChecked > 0 && runs < 30) {
      expect(last.linksChecked).toBeLessThanOrEqual(25);
      last = await worker.runOnce();
      runs++;
    }
    expect(last.linksChecked).toBe(0);
    expect(await t.db.celebrationMedia.findOne({ _id: pending!._id })).toMatchObject({
      status: 'deleted',
      objectDeleted: true,
    });
    expect(objectExists(pending!.r2Key!)).toBe(false);
    // the external item was checked at add time; 25 h later it is due again
    expect(report.linksChecked).toBeGreaterThan(0);
    expect(report.linksChecked).toBeLessThanOrEqual(25);
    expect(checked.slice(before)).toContain('https://later.example/a.jpg');
    const fresh = await t.db.celebrationMedia.findOne({ _id: new ObjectId(ext.id) });
    expect(fresh!.linkCheck!.nextCheckAt.getTime()).toBeGreaterThan(t.clock.now().getTime());
    // once checked, not again for 24 h
    const again = await worker.runOnce();
    expect(again.linksChecked).toBe(0);
    expect(checked.slice(before).filter((u) => u === 'https://later.example/a.jpg')).toHaveLength(1);
    expect(again.celebrationUploadsAbandoned).toBe(0);
  });

  it('validators: patterns, never enums, no additionalProperties, nothing new required', () => {
    const media = VALIDATORS.celebrationMedia!.$jsonSchema;
    expect(media.required).toEqual(['celebrationId', 'kind', 'type', 'album', 'status', 'createdAt']);
    const links = VALIDATORS.linkChecks!.$jsonSchema;
    for (const schema of [
      media,
      links,
      VALIDATORS.celebrations!.$jsonSchema,
      VALIDATORS.celebrationEvents!.$jsonSchema,
    ]) {
      expect(JSON.stringify(schema)).not.toContain('"enum"');
      expect(schema).not.toHaveProperty('additionalProperties');
    }
    expect(VALIDATORS.celebrations!.$jsonSchema.required).not.toContain('cover');
    expect(VALIDATORS.celebrationEvents!.$jsonSchema.required).not.toContain('invitation');
    expect(VALIDATORS.registryItems!.$jsonSchema.required).not.toContain('imageMediaId');
  });

  it('indexes: {celebrationId, album, order}, {celebrationId, eventId}, and linkChecks unique per URL', async () => {
    const media = (await t.db.celebrationMedia.indexes()).map((i) => i.key);
    expect(media).toEqual(
      expect.arrayContaining([
        { celebrationId: 1, album: 1, order: 1 },
        { celebrationId: 1, eventId: 1 },
      ]),
    );
    const links = await t.db.linkChecks.indexes();
    expect(links.find((i) => i.name === 'celebrationId_urlHash_unique')).toMatchObject({
      key: { celebrationId: 1, urlHash: 1 },
      unique: true,
    });
  });
});
