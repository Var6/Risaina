import { describe, expect, it } from 'vitest';
import {
  encodeToFit,
  fitWithin,
  formatBytes,
  isPdfBytes,
  PHOTO_ATTEMPTS,
  PHOTO_MAX_BYTES,
  preparePhoto,
  type ShrinkDeps,
  THUMB_ATTEMPTS,
  THUMB_MAX_BYTES,
} from '@/lib/image-resize';
import { imageBox, isMediaUrl, MEDIA_LIMITS, normalizeEventInvitation, photoSrcSet, publicMediaFrom } from '@/lib/media';
import {
  applyMediaOrder,
  dropImageClear,
  externalUrlProblem,
  fileProblem,
  invitationModeOf,
  isBadLink,
  linkBadge,
  linkFixHref,
  linksToFixFrom,
  mediaApi,
  mediaErrorMessage,
  mediaReadFrom,
  moveMediaId,
  moveMediaTo,
  normalizeLinkChecks,
  normalizeMedia,
  normalizeMediaList,
  normalizeTicket,
  type OwnerMedia,
  picturesByOwner,
  pictureSrc,
  previewMediaFrom,
  removeMedia,
  roomLeft,
  sameApartFromImage,
  storageLine,
  storageUsed,
  uploadReducer,
  uploadsBusy,
  type UploadRow,
  upsertMedia,
} from '@/lib/media-admin';

// --- resize and thumbnail maths ----------------------------------------------------------------------

/** A fake canvas: a picture of the given size whose encoded size is `bytesPerPixel × pixels × quality`. */
function fakeDeps(size: { width: number; height: number } | null, bytesPerPixel = 0.5): ShrinkDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    measure: async () => size,
    encode: async (_file, target, type, quality = 1) => {
      calls.push(`${target.width}x${target.height}@${quality}`);
      return new Blob([new Uint8Array(Math.round(target.width * target.height * bytesPerPixel * quality))], { type });
    },
  };
}

const picked = (bytes = 8_000_000) => new Blob([new Uint8Array(bytes)], { type: 'image/heic' });

describe('photo resize (stage 10)', () => {
  it('fits the long edge within 2560 and 640, never upscaling', () => {
    expect(fitWithin(4032, 3024, 2560)).toEqual({ width: 2560, height: 1920 });
    expect(fitWithin(3024, 4032, 2560)).toEqual({ width: 1920, height: 2560 });
    expect(fitWithin(4032, 3024, 640)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(1200, 800, 2560)).toEqual({ width: 1200, height: 800 });
    expect(fitWithin(10000, 10, 640)).toEqual({ width: 640, height: 1 });
  });

  it('makes a full photo ≤ 3 MB at ≤ 2560 px and a thumbnail ≤ 300 KB at ≤ 640 px, with the width and height', async () => {
    const deps = fakeDeps({ width: 4032, height: 3024 }, 0.6);
    const result = await preparePhoto(picked(), deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Math.max(result.full.width, result.full.height)).toBeLessThanOrEqual(2560);
    expect(result.full.blob.size).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
    expect(Math.max(result.thumb.width, result.thumb.height)).toBeLessThanOrEqual(640);
    expect(result.thumb.blob.size).toBeLessThanOrEqual(THUMB_MAX_BYTES);
    expect(result.full.type).toBe('image/jpeg');
    expect(result.original).toEqual({ width: 4032, height: 3024, bytes: 8_000_000 });
    // 2560 × 1920 × 0.6 × 0.86 ≈ 2.5 MB: the first attempt fits.
    expect(result.full).toMatchObject({ width: 2560, height: 1920 });
  });

  it('falls back to smaller sizes and lower quality until the photo fits', async () => {
    const deps = fakeDeps({ width: 6000, height: 4000 }, 1.2);
    const result = await preparePhoto(picked(), deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.full.width).toBeLessThan(2560);
    expect(result.full.blob.size).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
    expect(deps.calls[0]).toBe('2560x1707@0.86');
  });

  it('redraws even a small photo (dropping its EXIF), at its own size', async () => {
    const deps = fakeDeps({ width: 800, height: 600 });
    const result = await preparePhoto(new Blob([new Uint8Array(100_000)], { type: 'image/jpeg' }), deps);
    expect(result.ok && result.full).toMatchObject({ width: 800, height: 600 });
    expect(result.ok && result.thumb).toMatchObject({ width: 640, height: 480 });
    // Same size, type and quality are never tried twice.
    expect(new Set(deps.calls).size).toBe(deps.calls.length);
  });

  it('says unreadable or too big', async () => {
    expect(await preparePhoto(picked(), fakeDeps(null))).toEqual({ ok: false, reason: 'unreadable' });
    expect(await preparePhoto(picked(), fakeDeps({ width: 0, height: 10 }))).toEqual({ ok: false, reason: 'unreadable' });
    expect(await preparePhoto(picked(), fakeDeps({ width: 6000, height: 4000 }, 50))).toEqual({ ok: false, reason: 'too_big' });
  });

  it('keeps the attempt lists in order of preference', () => {
    expect(PHOTO_ATTEMPTS[0].maxSide).toBe(2560);
    expect(THUMB_ATTEMPTS[0].maxSide).toBe(640);
    for (const list of [PHOTO_ATTEMPTS, THUMB_ATTEMPTS]) {
      for (let i = 1; i < list.length; i++) expect(list[i].maxSide).toBeLessThanOrEqual(list[i - 1].maxSide);
    }
  });

  it('encodeToFit skips an encoder that fails and gives null when nothing fits', async () => {
    let n = 0;
    const flaky: ShrinkDeps['encode'] = async (_f, target, type) => {
      n += 1;
      if (n === 1) throw new Error('canvas lost');
      return new Blob([new Uint8Array(10)], { type });
    };
    expect(await encodeToFit(picked(), { width: 1000, height: 1000 }, THUMB_ATTEMPTS, 100, flaky)).toMatchObject({ width: 640, height: 640 });
    expect(await encodeToFit(picked(), { width: 1000, height: 1000 }, THUMB_ATTEMPTS, 5, flaky)).toBeNull();
  });

  it('recognises a PDF and words sizes', () => {
    expect(isPdfBytes(new TextEncoder().encode('%PDF-1.7\n'))).toBe(true);
    expect(isPdfBytes(new TextEncoder().encode('%PDX-'))).toBe(false);
    expect(isPdfBytes(new Uint8Array([0x25, 0x50]))).toBe(false);
    expect(formatBytes(0)).toBe('0 KB');
    expect(formatBytes(300 * 1024)).toBe('300 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3 MB');
    expect(formatBytes(2.45 * 1024 * 1024)).toBe('2.5 MB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
  });

  it('sizes images to avoid layout shift and offers the thumbnail in a srcset', () => {
    expect(imageBox(4000, 3000)).toEqual({ width: 4000, height: 3000 });
    expect(imageBox(null, null)).toEqual({ width: 1200, height: 900 });
    expect(imageBox(2560, 1920, 640)).toEqual({ width: 640, height: 480 });
    expect(photoSrcSet({ url: 'https://s/full.jpg', thumbUrl: 'https://s/t.jpg', width: 2560, height: 1920 })).toBe(
      'https://s/t.jpg 640w, https://s/full.jpg 2560w',
    );
    expect(photoSrcSet({ url: 'https://s/full.jpg', thumbUrl: null, width: 2560, height: 1920 })).toBeUndefined();
    expect(photoSrcSet({ url: 'https://s/full.jpg', thumbUrl: 'https://s/t.jpg', width: 500, height: 400 })).toBeUndefined();
  });
});

// --- reading the API ---------------------------------------------------------------------------------

const media = (over: Partial<OwnerMedia> & { id: string }): OwnerMedia => ({
  album: 'gallery',
  kind: 'upload',
  type: 'image',
  url: `https://storage.example/${over.id}.jpg`,
  thumbUrl: `https://storage.example/${over.id}.thumb.jpg`,
  caption: null,
  width: 2560,
  height: 1920,
  eventId: null,
  ownerRef: null,
  order: 0,
  sizeBytes: 1_000_000,
  linkCheck: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  ...over,
});

describe('owner media DTOs', () => {
  it('reads a media DTO, bare or under `media`, and drops unsafe links', () => {
    const raw = {
      id: 'm1',
      album: 'gallery',
      kind: 'external',
      type: 'image',
      url: 'https://photos.example/a.jpg',
      thumbUrl: null,
      caption: 'Us',
      width: 1200.4,
      height: 800,
      eventId: null,
      ownerRef: null,
      order: 2,
      sizeBytes: null,
      linkCheck: { status: 'not_image', httpStatus: 200, checkedAt: '2026-12-10T10:00:00Z' },
      createdAt: '2026-12-10T09:00:00Z',
      r2Key: 'should-not-matter',
    };
    const m = normalizeMedia(raw)!;
    expect(m).toMatchObject({ id: 'm1', kind: 'external', type: 'image', caption: 'Us', width: 1200, order: 2 });
    expect(m.linkCheck).toEqual({ status: 'not_image', httpStatus: 200, checkedAt: '2026-12-10T10:00:00Z' });
    expect(normalizeMedia({ media: raw })?.id).toBe('m1');
    expect(normalizeMedia({ ...raw, url: 'javascript:alert(1)' })?.url).toBeNull();
    expect(normalizeMedia({ ...raw, linkCheck: { status: 'weird' } })?.linkCheck?.status).toBe('unchecked');
    expect(normalizeMedia({ id: 'x', album: 'nope' })).toBeNull();
    expect(normalizeMedia(null)).toBeNull();
    // An album link is a page even when the type is missing.
    expect(normalizeMedia({ id: 'l1', album: 'album_link', kind: 'external', url: 'https://photos.app.goo.gl/x' })?.type).toBe('link');
  });

  it('reads a list in order', () => {
    const list = normalizeMediaList({
      items: [
        { id: 'b', album: 'gallery', order: 1, url: 'https://s/b.jpg' },
        { id: 'a', album: 'gallery', order: 0, url: 'https://s/a.jpg' },
        { junk: true },
      ],
    });
    expect(list.map((m) => m.id)).toEqual(['a', 'b']);
    expect(normalizeMediaList(null)).toEqual([]);
  });

  it('reads the upload ticket', () => {
    expect(normalizeTicket({ mediaId: 'm1', uploadUrl: 'https://r2/put', headers: { 'content-type': 'image/jpeg' }, thumbUploadUrl: 'https://r2/thumb' })).toMatchObject({
      mediaId: 'm1',
      uploadUrl: 'https://r2/put',
      thumbUploadUrl: 'https://r2/thumb',
    });
    expect(normalizeTicket({ mediaId: 'm1' })).toBeNull();
  });

  it('builds the owner routes', () => {
    expect(mediaApi.list('c1', 'gallery')).toBe('/celebrations/c1/media?album=gallery');
    expect(mediaApi.list('c1', 'invitation', 'e1')).toBe('/celebrations/c1/media?album=invitation&eventId=e1');
    expect(mediaApi.uploads('c1')).toBe('/celebrations/c1/media/uploads');
    expect(mediaApi.complete('c1', 'm1')).toBe('/celebrations/c1/media/m1/complete');
    expect(mediaApi.external('c1')).toBe('/celebrations/c1/media/external');
    expect(mediaApi.order('c1')).toBe('/celebrations/c1/media/order');
    expect(mediaApi.check('c1', 'm1')).toBe('/celebrations/c1/media/m1/check');
    expect(mediaApi.linkChecks('c1')).toBe('/celebrations/c1/link-checks');
  });

  it('treats a 404 as an older server, and other failures as worth a retry', () => {
    expect(mediaReadFrom({ ok: true, status: 200, data: { items: [] } })).toEqual({ kind: 'ok', items: [] });
    expect(mediaReadFrom({ ok: false, status: 404, error: { code: 'not_found', message: '' } })).toEqual({ kind: 'unsupported' });
    const failed = mediaReadFrom({ ok: false, status: 0, error: { code: 'network_unavailable', message: '' } });
    expect(failed.kind).toBe('error');
  });
});

// --- the list ------------------------------------------------------------------------------------------

describe('media list reducers and reorder', () => {
  const list = [media({ id: 'a', order: 0 }), media({ id: 'b', order: 1 }), media({ id: 'c', order: 2 })];

  it('moves one up or down, and refuses at either end', () => {
    expect(moveMediaId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveMediaId(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveMediaId(['a', 'b', 'c'], 'a', -1)).toBeNull();
    expect(moveMediaId(['a', 'b', 'c'], 'c', 1)).toBeNull();
    expect(moveMediaId(['a', 'b', 'c'], 'x', 1)).toBeNull();
  });

  it('moves one to a new place (drag and drop)', () => {
    expect(moveMediaTo(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveMediaTo(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveMediaTo(['a', 'b', 'c'], 'b', 1)).toBeNull();
    expect(moveMediaTo(['a', 'b', 'c'], 'b', 99)).toEqual(['a', 'c', 'b']);
  });

  it('applies an order and renumbers', () => {
    const next = applyMediaOrder(list, ['c', 'a', 'b']);
    expect(next.map((m) => [m.id, m.order])).toEqual([
      ['c', 0],
      ['a', 1],
      ['b', 2],
    ]);
    // Ids it doesn't know are ignored; items missing from the ids keep their place at the end.
    expect(applyMediaOrder(list, ['b', 'zz']).map((m) => m.id)).toEqual(['b', 'a', 'c']);
  });

  it('adds at the end, replaces in place and removes', () => {
    const added = upsertMedia(list, media({ id: 'd', order: 0 }));
    expect(added.map((m) => m.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(added[3].order).toBe(3);
    const replaced = upsertMedia(list, media({ id: 'b', order: 1, caption: 'New' }));
    expect(replaced.map((m) => m.caption)).toEqual([null, 'New', null]);
    expect(removeMedia(list, 'a').map((m) => [m.id, m.order])).toEqual([
      ['b', 0],
      ['c', 1],
    ]);
  });

  it('counts room and space', () => {
    expect(roomLeft('gallery', 58)).toBe(2);
    expect(roomLeft('gallery', 70)).toBe(0);
    expect(roomLeft('album_link', 3)).toBe(MEDIA_LIMITS.albumLinks - 3);
    expect(roomLeft('invitation', 6)).toBe(0);
    expect(storageUsed(list, [media({ id: 'x', kind: 'external', sizeBytes: 5_000_000 })])).toBe(3_000_000);
    expect(storageLine(3 * 1024 * 1024)).toBe('3 MB of 150 MB used');
  });

  it('tracks upload rows one by one', () => {
    let rows: UploadRow[] = [];
    rows = uploadReducer(rows, { type: 'add', rows: [{ key: 'u1', name: 'a.jpg' }, { key: 'u2', name: 'b.jpg' }] });
    expect(rows.map((r) => r.phase)).toEqual(['waiting', 'waiting']);
    expect(uploadsBusy(rows)).toBe(true);
    rows = uploadReducer(rows, { type: 'phase', key: 'u1', phase: 'uploading' });
    rows = uploadReducer(rows, { type: 'progress', key: 'u1', progress: 140 });
    expect(rows[0].progress).toBe(100);
    rows = uploadReducer(rows, { type: 'phase', key: 'u1', phase: 'done' });
    rows = uploadReducer(rows, { type: 'fail', key: 'u2', error: 'Too big' });
    expect(rows[1]).toMatchObject({ phase: 'error', error: 'Too big' });
    expect(uploadsBusy(rows)).toBe(false);
    rows = uploadReducer(rows, { type: 'clearDone' });
    expect(rows.map((r) => r.key)).toEqual(['u2']);
    rows = uploadReducer(rows, { type: 'dismiss', key: 'u2' });
    expect(rows).toEqual([]);
  });

  it('keeps registry and goal pictures by owner, and never sends a clear for an uploaded one', () => {
    const pics = picturesByOwner([media({ id: 'p1', album: 'registry', ownerRef: 'i1' }), media({ id: 'p2', album: 'registry', ownerRef: null })]);
    expect(Object.keys(pics)).toEqual(['i1']);
    expect(dropImageClear({ name: 'Toaster', imageUrl: null }, true)).toEqual({ name: 'Toaster' });
    expect(dropImageClear({ imageUrl: null }, false)).toEqual({ imageUrl: null });
    expect(dropImageClear({ imageUrl: 'https://x/y.jpg' }, true)).toEqual({ imageUrl: 'https://x/y.jpg' });
    expect(pictureSrc('https://x/y.jpg', pics.i1)).toBe('https://x/y.jpg');
    expect(pictureSrc(null, pics.i1)).toBe('https://storage.example/p1.thumb.jpg');
    expect(pictureSrc(null, undefined)).toBeNull();
    expect(sameApartFromImage({ name: 'A', imageUrl: 'x' }, { name: 'A', imageUrl: '' })).toBe(true);
    expect(sameApartFromImage({ name: 'A', imageUrl: 'x' }, { name: 'B', imageUrl: 'x' })).toBe(false);
  });

  it('reads an event’s invitation mode', () => {
    expect(invitationModeOf({})).toBe('template');
    expect(invitationModeOf({ invitation: null })).toBe('template');
    expect(invitationModeOf({ invitation: { mode: 'media' } })).toBe('media');
  });
});

// --- link checks ------------------------------------------------------------------------------------------

describe('link checks', () => {
  it('knows which statuses need fixing and words the badge', () => {
    expect(['broken', 'not_image', 'blocked'].every((s) => isBadLink(s as never))).toBe(true);
    expect(isBadLink('ok')).toBe(false);
    expect(isBadLink('unchecked')).toBe(false);
    expect(linkBadge({ status: 'ok', httpStatus: 200, checkedAt: null }, 'image')).toMatchObject({ label: 'Link works', tone: 'ok' });
    expect(linkBadge({ status: 'not_image', httpStatus: 200, checkedAt: null }, 'image').hint).toContain('Copy image address');
    expect(linkBadge({ status: 'broken', httpStatus: 404, checkedAt: null }, 'link').hint).toContain('Guests still see the button');
    expect(linkBadge(null, 'image').label).toBe('Not checked yet');
  });

  it('lists only the bad links for the Overview, and nothing from an older server', () => {
    const rows = normalizeLinkChecks({
      items: [
        { url: 'https://a/x.jpg', where: 'gallery', label: 'Photo 3', status: 'broken', checkedAt: '2026-12-10T00:00:00Z' },
        { url: 'https://maps.example/x', where: 'venue', label: 'Wedding venue', status: 'ok', checkedAt: null },
        { url: 'https://b/y', where: 'nowhere', label: 'x', status: 'broken' },
        { url: 'https://c/z.jpg', where: 'registry', label: '', status: 'not_image', ref: 'i1' },
      ],
    });
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ label: 'Gift registry', ref: 'i1' });
    const bad = linksToFixFrom({ ok: true, status: 200, data: { items: rows } });
    expect(bad.map((r) => r.where)).toEqual(['gallery', 'registry']);
    expect(linksToFixFrom({ ok: false, status: 404, error: { code: 'not_found', message: '' } })).toEqual([]);
    expect(linksToFixFrom(null)).toEqual([]);
  });

  it('links each row to where it can be fixed', () => {
    expect(linkFixHref({ where: 'cover', eventId: null }, 'c1')).toBe('/dashboard/c1/photos#cover');
    expect(linkFixHref({ where: 'gallery', eventId: null }, 'c1')).toBe('/dashboard/c1/photos#gallery');
    expect(linkFixHref({ where: 'album_link', eventId: null }, 'c1')).toBe('/dashboard/c1/photos#album-links');
    expect(linkFixHref({ where: 'invitation', eventId: 'e1' }, 'c1')).toBe('/dashboard/c1/events/e1#invitation');
    expect(linkFixHref({ where: 'invitation', eventId: null }, 'c1')).toBe('/dashboard/c1#events');
    expect(linkFixHref({ where: 'venue', eventId: null }, 'c1')).toBe('/dashboard/c1#events');
    expect(linkFixHref({ where: 'registry', eventId: null }, 'c1')).toBe('/dashboard/c1/registry');
    expect(linkFixHref({ where: 'goal', eventId: null }, 'c1')).toBe('/dashboard/c1/gifts');
  });
});

// --- the couple's input and errors -------------------------------------------------------------------------

describe('input checks and error words', () => {
  it('checks external links like the API does', () => {
    expect(externalUrlProblem('https://photos.app.goo.gl/abc')).toBeNull();
    expect(externalUrlProblem('')).toContain('https://');
    expect(externalUrlProblem('http://example.com/a.jpg')).toContain('https://');
    expect(externalUrlProblem('https://user:pw@example.com/a.jpg')).toContain('password');
    expect(externalUrlProblem('https://localhost/a.jpg')).not.toBeNull();
    expect(externalUrlProblem(`https://example.com/${'a'.repeat(2000)}`)).toContain('too long');
    expect(externalUrlProblem('not a link')).not.toBeNull();
  });

  it('checks picked files before any work', () => {
    expect(fileProblem({ name: 'a.jpg', type: 'image/jpeg', size: 20_000_000 }, false)).toBeNull();
    expect(fileProblem({ name: 'a.heic', type: 'image/heic', size: 3_000_000 }, false)).toBeNull();
    expect(fileProblem({ name: 'card.pdf', type: 'application/pdf', size: 1_000_000 }, false)).toContain('invitation');
    expect(fileProblem({ name: 'card.pdf', type: 'application/pdf', size: 1_000_000 }, true)).toBeNull();
    expect(fileProblem({ name: 'card.pdf', type: 'application/pdf', size: 5 * 1024 * 1024 }, true)).toContain('4 MB');
    expect(fileProblem({ name: 'a.mov', type: 'video/quicktime', size: 1000 }, false)).toContain('photo');
  });

  it('words the stage 10 errors plainly, never mentioning money', () => {
    const say = (code: string, status: number, action: Parameters<typeof mediaErrorMessage>[2], details?: unknown) =>
      mediaErrorMessage({ code, details }, status, action);
    expect(say('media_limit', 409, 'upload')).toContain('60 photos');
    expect(say('media_limit', 409, 'external', { album: 'album_link' })).toContain('10 album links');
    expect(say('media_limit', 409, 'invitation')).toContain('6');
    expect(say('storage_full', 409, 'upload')).toContain('150 MB');
    expect(say('upload_mismatch', 422, 'upload')).toContain('try again');
    expect(say('invitation_empty', 409, 'invitation')).toContain('at least one');
    expect(say('rate_limited', 429, 'check')).toContain('minute');
    expect(say('http_413', 413, 'upload')).toContain('too big');
    expect(say('http_415', 415, 'invitation')).toContain('PDF');
    for (const text of [say('storage_full', 409, 'upload'), say('media_limit', 409, 'upload')]) {
      expect(text).not.toMatch(/₹|pay|price|plan|upgrade/i);
    }
  });
});

// --- the public answer -----------------------------------------------------------------------------------

describe('public media', () => {
  it('reads the cover, gallery and album links from the top level or from inside celebration', () => {
    const top = publicMediaFrom({
      celebration: {},
      cover: { url: 'https://s/c.jpg', thumbUrl: 'https://s/c.t.jpg', width: 2560, height: 1440 },
      gallery: [{ id: 'g1', url: 'https://s/1.jpg', thumbUrl: null, caption: ' Hi ', width: 10, height: 10 }],
      albumLinks: [{ title: 'Full album', url: 'https://photos.app.goo.gl/x' }],
    });
    expect(top.cover?.url).toBe('https://s/c.jpg');
    expect(top.gallery[0]).toMatchObject({ id: 'g1', caption: 'Hi' });
    expect(top.albumLinks).toEqual([{ title: 'Full album', url: 'https://photos.app.goo.gl/x' }]);
    const inner = publicMediaFrom({ celebration: { cover: { url: 'https://s/c.jpg' } } });
    expect(inner.cover?.url).toBe('https://s/c.jpg');
  });

  it('gives nothing for an older server, and drops anything unsafe', () => {
    expect(publicMediaFrom({ celebration: {}, events: [] })).toEqual({ cover: null, gallery: [], albumLinks: [] });
    const unsafe = publicMediaFrom({
      cover: { url: 'javascript:alert(1)' },
      gallery: [{ id: 'g', url: 'data:image/png;base64,xx' }, { url: 'https://s/ok.jpg' }, 'junk'],
      albumLinks: [{ title: 'x', url: 'ftp://x' }],
    });
    expect(unsafe.cover).toBeNull();
    expect(unsafe.gallery.map((p) => p.url)).toEqual(['https://s/ok.jpg']);
    expect(unsafe.albumLinks).toEqual([]);
    expect(isMediaUrl('http://localhost:9000/x.jpg')).toBe(true);
    expect(isMediaUrl('http://example.com/x.jpg')).toBe(false);
  });

  it('reads an event invitation, falling back to the template when nothing can be shown', () => {
    expect(normalizeEventInvitation(undefined)).toEqual({ mode: 'template', items: [] });
    expect(normalizeEventInvitation({ mode: 'template', items: [] })).toEqual({ mode: 'template', items: [] });
    expect(normalizeEventInvitation({ mode: 'media', items: [] })).toEqual({ mode: 'template', items: [] });
    const read = normalizeEventInvitation({
      mode: 'media',
      items: [
        { type: 'image', url: 'https://s/i.jpg', thumbUrl: 'https://s/i.t.jpg', caption: null, width: 1000, height: 1400 },
        { type: 'pdf', url: 'https://s/card.pdf' },
        { type: 'video', url: 'https://s/v.mp4' },
      ],
    });
    expect(read.mode).toBe('media');
    expect(read.items.map((i) => i.type)).toEqual(['image', 'pdf']);
  });

  it('builds the preview’s photos from the owner’s lists, leaving out broken external pictures', () => {
    const preview = previewMediaFrom(
      [media({ id: 'cv', album: 'cover' })],
      [
        media({ id: 'g1' }),
        media({ id: 'g2', kind: 'external', thumbUrl: null, linkCheck: { status: 'broken', httpStatus: 404, checkedAt: null } }),
      ],
      [media({ id: 'l1', album: 'album_link', kind: 'external', type: 'link', caption: 'Full album', url: 'https://photos.app.goo.gl/x' })],
    );
    expect(preview.cover?.url).toBe('https://storage.example/cv.jpg');
    expect(preview.gallery.map((p) => p.id)).toEqual(['g1']);
    expect(preview.albumLinks).toEqual([{ title: 'Full album', url: 'https://photos.app.goo.gl/x' }]);
  });
});
