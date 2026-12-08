import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The route handler's outside world: the API (actionFetch), Next's cache, and storage (global fetch).
const actionFetch = vi.fn();
vi.mock('@/lib/server/api', () => ({ actionFetch: (...args: unknown[]) => actionFetch(...args) }));
const revalidatePath = vi.fn();
const revalidateTag = vi.fn();
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  revalidateTag: (...args: unknown[]) => revalidateTag(...args),
}));

const { POST } = await import('@/app/dashboard/(manage)/[id]/media/upload/route');

const ID = 'a'.repeat(24);
const EVENT = 'b'.repeat(24);
const ORIGIN = 'https://risaina.app';

const jpeg = (size = 1000) => {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
};
const png = (size = 1000) => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
};
const pdf = (size = 1000) => {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('%PDF-1.7'));
  return bytes;
};

function form(fields: Record<string, string | Uint8Array>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') fd.set(key, value);
    else fd.set(key, new Blob([value as BlobPart]), `${key}.bin`);
  }
  return fd;
}

function request(body: FormData | string, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/dashboard/${ID}/media/upload`, {
    method: 'POST',
    headers: { origin: ORIGIN, host: 'risaina.app', 'x-forwarded-proto': 'https', ...headers },
    body,
  });
}

const call = (req: Request, id = ID) => POST(req, { params: Promise.resolve({ id }) });

const MEDIA = {
  id: 'm1',
  album: 'gallery',
  kind: 'upload',
  type: 'image',
  url: 'https://storage.example/signed/m1.jpg',
  thumbUrl: 'https://storage.example/signed/m1.thumb.jpg',
  caption: null,
  width: 2560,
  height: 1920,
  eventId: null,
  ownerRef: null,
  order: 0,
  sizeBytes: 1300,
  linkCheck: null,
  createdAt: '2026-12-10T10:00:00Z',
};

let storage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  actionFetch.mockReset();
  revalidatePath.mockReset();
  revalidateTag.mockReset();
  storage = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', storage);
  actionFetch.mockImplementation(async (path: string) => {
    if (path.endsWith('/media/uploads')) {
      return {
        ok: true,
        status: 200,
        data: {
          mediaId: 'm1',
          uploadUrl: 'https://r2.example/put/m1.jpg?sig=1',
          headers: { 'Content-Type': 'image/jpeg', 'x-amz-meta-x': '1', host: 'evil' },
          thumbUploadUrl: 'https://r2.example/put/m1.thumb.jpg?sig=2',
          thumbHeaders: { 'Content-Type': 'image/png' },
        },
      };
    }
    if (path.endsWith('/complete')) return { ok: true, status: 200, data: MEDIA };
    throw new Error(`unexpected ${path}`);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /dashboard/[id]/media/upload (stage 10)', () => {
  it('uploads the photo and its thumbnail server to server, then completes', async () => {
    const res = await call(request(form({ album: 'gallery', file: jpeg(1000), thumb: png(300), width: '2560', height: '1920', caption: '  Us  ', slug: 'aanya-kabir' })));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.media).toMatchObject({ id: 'm1', thumbUrl: 'https://storage.example/signed/m1.thumb.jpg' });
    expect(res.headers.get('cache-control')).toBe('private, no-store');

    const [uploadPath, uploadInit] = actionFetch.mock.calls[0];
    expect(uploadPath).toBe(`/celebrations/${ID}/media/uploads`);
    expect(uploadInit.method).toBe('POST');
    expect(uploadInit.body).toEqual({
      album: 'gallery',
      contentType: 'image/jpeg',
      size: 1000,
      width: 2560,
      height: 1920,
      caption: 'Us',
      thumb: { contentType: 'image/png', size: 300 },
    });

    expect(storage).toHaveBeenCalledTimes(2);
    const puts = storage.mock.calls.map(([url, init]) => ({ url, init }));
    const main = puts.find((p) => String(p.url).includes('m1.jpg'))!;
    expect(main.init.method).toBe('PUT');
    expect(main.init.headers).toEqual({ 'content-type': 'image/jpeg', 'x-amz-meta-x': '1' });
    expect((main.init.body as Uint8Array).byteLength).toBe(1000);
    const thumb = puts.find((p) => String(p.url).includes('thumb'))!;
    expect((thumb.init.body as Uint8Array).byteLength).toBe(300);

    expect(actionFetch.mock.calls[1][0]).toBe(`/celebrations/${ID}/media/m1/complete`);
    expect(revalidateTag).toHaveBeenCalledWith('celebration:aanya-kabir', { expire: 0 });
    expect(revalidatePath).toHaveBeenCalledWith('/aanya-kabir', 'layout');
  });

  it('refuses another site (no Origin, or the wrong one) before reading anything', async () => {
    const noOrigin = new Request(`${ORIGIN}/dashboard/${ID}/media/upload`, { method: 'POST', body: form({ album: 'gallery', file: jpeg() }) });
    expect((await call(noOrigin)).status).toBe(403);
    expect((await call(request(form({ album: 'gallery', file: jpeg() }), { origin: 'https://evil.example' }))).status).toBe(403);
    expect(actionFetch).not.toHaveBeenCalled();
  });

  it('refuses a bad celebration id, a non-form body and an unknown album', async () => {
    expect((await call(request(form({ album: 'gallery', file: jpeg() })), 'nope')).status).toBe(404);
    expect((await call(request('hello', { 'content-type': 'text/plain' }))).status).toBe(415);
    expect((await call(request(form({ album: 'upi_qr', file: jpeg() })))).status).toBe(400);
    expect((await call(request(form({ album: 'album_link', file: jpeg() })))).status).toBe(400);
    expect((await call(request(form({ album: 'gallery' })))).status).toBe(400);
    expect(actionFetch).not.toHaveBeenCalled();
  });

  it('sniffs the bytes: a file that isn’t a JPEG, PNG, WebP (or a PDF for invitations) is refused', async () => {
    const text = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect((await call(request(form({ album: 'gallery', file: text })))).status).toBe(415);
    expect((await call(request(form({ album: 'gallery', file: pdf() })))).status).toBe(415);
    expect((await call(request(form({ album: 'gallery', file: jpeg(), thumb: text })))).status).toBe(415);
    expect(actionFetch).not.toHaveBeenCalled();
  });

  it('caps the sizes: photos 3 MB, thumbnails 300 KB, the whole request', async () => {
    expect((await call(request(form({ album: 'gallery', file: jpeg(3 * 1024 * 1024 + 1) })))).status).toBe(413);
    expect((await call(request(form({ album: 'gallery', file: jpeg(), thumb: jpeg(300 * 1024 + 1) })))).status).toBe(413);
    const declared = request(form({ album: 'gallery', file: jpeg() }), { 'content-length': String(5 * 1024 * 1024) });
    expect((await call(declared)).status).toBe(413);
    expect(actionFetch).not.toHaveBeenCalled();
  });

  it('takes a PDF up to 4 MB for an event invitation only, with its event', async () => {
    expect((await call(request(form({ album: 'invitation', file: pdf() })))).status).toBe(400);
    expect((await call(request(form({ album: 'invitation', eventId: EVENT, file: pdf(4 * 1024 * 1024 + 1) })))).status).toBe(413);
    const ok = await call(request(form({ album: 'invitation', eventId: EVENT, file: pdf(2000), thumb: png(10), width: '10', height: '10' })));
    expect(ok.status).toBe(200);
    // No thumbnail and no dimensions for a PDF.
    expect(actionFetch.mock.calls[0][1].body).toEqual({ album: 'invitation', contentType: 'application/pdf', size: 2000, eventId: EVENT });
    expect(storage).toHaveBeenCalledTimes(1);
  });

  it('needs the item or goal for registry and goal pictures', async () => {
    expect((await call(request(form({ album: 'registry', file: jpeg() })))).status).toBe(400);
    const ok = await call(request(form({ album: 'goal', ownerRef: EVENT, file: jpeg() })));
    expect(ok.status).toBe(200);
    expect(actionFetch.mock.calls[0][1].body).toMatchObject({ album: 'goal', ownerRef: EVENT });
  });

  it('passes the API’s refusals through (limits, space) and never touches storage then', async () => {
    actionFetch.mockResolvedValueOnce({ ok: false, status: 409, error: { code: 'storage_full', message: 'full' } });
    const res = await call(request(form({ album: 'gallery', file: jpeg() })));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('storage_full');
    expect(storage).not.toHaveBeenCalled();
  });

  it('says the upload didn’t finish when storage fails or the signed URL looks wrong', async () => {
    storage.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const failed = await call(request(form({ album: 'gallery', file: jpeg() })));
    expect(failed.status).toBe(502);
    expect((await failed.json()).error.code).toBe('upload_incomplete');

    actionFetch.mockImplementationOnce(async () => ({ ok: true, status: 200, data: { mediaId: 'm1', uploadUrl: 'ftp://r2.example/x' } }));
    expect((await call(request(form({ album: 'gallery', file: jpeg() })))).status).toBe(502);
  });

  it('passes a failed completion through (a size mismatch)', async () => {
    actionFetch.mockImplementation(async (path: string) =>
      path.endsWith('/complete')
        ? { ok: false, status: 422, error: { code: 'upload_mismatch', message: 'x' } }
        : { ok: true, status: 200, data: { mediaId: 'm1', uploadUrl: 'https://r2.example/put' } },
    );
    const res = await call(request(form({ album: 'cover', file: jpeg() })));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('upload_mismatch');
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
