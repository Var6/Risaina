import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { isUploadUrl, uploadHeaders } from '@/lib/gifts-admin';
import { isPdfBytes, PDF_MAX_BYTES, PHOTO_MAX_BYTES, sniffImageType, THUMB_MAX_BYTES } from '@/lib/image-resize';
import { MEDIA_LIMITS } from '@/lib/media';
import { mediaApi, normalizeMedia, normalizeTicket, type UploadAlbum, UPLOAD_ALBUMS, type UploadRequestBody } from '@/lib/media-admin';
import { publicTag } from '@/lib/public-tag';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { isSameOrigin } from '@/lib/server/origin';
import { isValidSlug } from '@/lib/slug';

/**
 * Dashboard → Photos, the events editor's invitation, and registry and goal pictures (stage 10). The browser posts one
 * file here as multipart form data, already made smaller (a photo at most 3 MB with its thumbnail at most 300 KB, or
 * an invitation PDF at most 4 MB), with its album and details. This handler:
 *   1. checks the Origin (CSRF), the sizes, and that the bytes really are the picture or PDF they claim to be;
 *   2. asks the API for signed upload URLs (`POST …/media/uploads`, which counts the bytes against the site's space);
 *   3. PUTs the file and its thumbnail to storage, server to server;
 *   4. tells the API it's done (`POST …/media/:mediaId/complete`), which checks both objects and attaches the item.
 *
 * Like stage 7's UPI QR route, the storage bucket needs no CORS rules and the browser never talks to storage. A route
 * handler, not a server action: actions take at most 1 MB, and Vercel caps any request at 4.5 MB, hence the sizes.
 *
 * Form fields: `file` (required), `thumb` (images), `album`, `width`, `height`, `eventId` (invitations), `ownerRef`
 * (registry items and goals), `caption`, and `slug` (to refresh the public pages).
 */

const NO_STORE = { 'cache-control': 'private, no-store' };
/** The form's overhead (boundaries, the small fields) on top of the files. */
const FORM_OVERHEAD = 64 * 1024;
const UPLOAD_REQUEST_MAX =Math.max(PDF_MAX_BYTES, PHOTO_MAX_BYTES + THUMB_MAX_BYTES) + FORM_OVERHEAD;

function answer(status: number, body: unknown): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function error(status: number, code: string): NextResponse {
  return answer(status, { ok: false, error: { code, message: code } });
}

const field = (form: FormData, name: string): string | null => {
  const value = form.get(name);
  return typeof value === 'string' ? value : null;
};

const dimension = (value: string | null): number | undefined => {
  if (!value || !/^\d{1,5}$/.test(value)) return undefined;
  const n = Number(value);
  return n > 0 && n <= 20_000 ? n : undefined;
};

async function bytesOf(value: FormDataEntryValue | null): Promise<Uint8Array | null> {
  if (!value || typeof value === 'string') return null;
  try {
    return new Uint8Array(await value.arrayBuffer());
  } catch {
    return null;
  }
}

async function put(url: string, signed: unknown, type: string, bytes: Uint8Array): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: uploadHeaders(signed, type),
      body: bytes as unknown as BodyInit,
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSameOrigin(request)) return error(403, 'forbidden_origin');
  if (!OBJECT_ID.test(id)) return error(404, 'not_found');

  const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.startsWith('multipart/form-data')) return error(415, 'unsupported_media_type');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > UPLOAD_REQUEST_MAX) return error(413, 'payload_too_large');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error(400, 'validation_failed');
  }

  const album = field(form, 'album') as UploadAlbum | null;
  if (!album || !UPLOAD_ALBUMS.includes(album)) return error(400, 'validation_failed');

  const file = await bytesOf(form.get('file'));
  if (!file || file.byteLength === 0) return error(400, 'validation_failed');

  // What the bytes really are, whatever the browser said.
  const pdf = isPdfBytes(file);
  const type = pdf ? 'application/pdf' : sniffImageType(file);
  if (!type) return error(415, 'unsupported_media_type');
  if (pdf && album !== 'invitation') return error(415, 'unsupported_media_type');
  if (file.byteLength > (pdf ? PDF_MAX_BYTES : PHOTO_MAX_BYTES)) return error(413, 'payload_too_large');

  let thumb: { bytes: Uint8Array; type: string } | null = null;
  if (!pdf && form.get('thumb')) {
    const bytes = await bytesOf(form.get('thumb'));
    if (!bytes || bytes.byteLength === 0) return error(400, 'validation_failed');
    if (bytes.byteLength > THUMB_MAX_BYTES) return error(413, 'payload_too_large');
    const thumbType = sniffImageType(bytes);
    if (!thumbType) return error(415, 'unsupported_media_type');
    thumb = { bytes, type: thumbType };
  }

  const body: UploadRequestBody = { album, contentType: type, size: file.byteLength };
  if (!pdf) {
    const width = dimension(field(form, 'width'));
    const height = dimension(field(form, 'height'));
    if (width && height) {
      body.width = width;
      body.height = height;
    }
  }
  if (album === 'invitation') {
    const eventId = field(form, 'eventId');
    if (!eventId || !OBJECT_ID.test(eventId)) return error(400, 'validation_failed');
    body.eventId = eventId;
  }
  if (album === 'registry' || album === 'goal') {
    const ownerRef = field(form, 'ownerRef');
    if (!ownerRef || !OBJECT_ID.test(ownerRef)) return error(400, 'validation_failed');
    body.ownerRef = ownerRef;
  }
  const caption = field(form, 'caption')?.trim();
  if (caption) body.caption = caption.slice(0, MEDIA_LIMITS.caption);
  if (thumb) body.thumb = { contentType: thumb.type, size: thumb.bytes.byteLength };

  const upload = await actionFetch<unknown>(mediaApi.uploads(id), { method: 'POST', body, timeoutMs: 60_000 });
  if (!upload.ok) return error(upload.status === 0 ? 503 : upload.status, upload.error.code);
  const ticket = normalizeTicket(upload.data);
  const allowHttp = process.env.NODE_ENV !== 'production';
  if (!ticket || !isUploadUrl(ticket.uploadUrl, allowHttp)) return error(502, 'upload_incomplete');
  const thumbUrl = thumb && ticket.thumbUploadUrl && isUploadUrl(ticket.thumbUploadUrl, allowHttp) ? ticket.thumbUploadUrl : null;
  if (thumb && ticket.thumbUploadUrl && !thumbUrl) return error(502, 'upload_incomplete');

  const [mainOk, thumbOk] = await Promise.all([
    put(ticket.uploadUrl, ticket.headers, type, file),
    thumb && thumbUrl ? put(thumbUrl, ticket.thumbHeaders, thumb.type, thumb.bytes) : Promise.resolve(true),
  ]);
  // The pending row is cleaned up by the API after a day; nothing to undo here.
  if (!mainOk || !thumbOk) return error(502, 'upload_incomplete');

  const done = await actionFetch<unknown>(mediaApi.complete(id, ticket.mediaId), { method: 'POST', timeoutMs: 60_000 });
  if (!done.ok) return error(done.status === 0 ? 503 : done.status, done.error.code);
  const media = normalizeMedia(done.data);
  if (!media) return error(502, 'upload_incomplete');

  // Guests see the new photo at once. (A route handler can't re-render the page; the browser keeps its own list.)
  const slug = field(form, 'slug');
  if (slug && isValidSlug(slug)) {
    revalidateTag(publicTag(slug), { expire: 0 });
    revalidatePath(`/${slug}`, 'layout');
  }
  return answer(200, { ok: true, data: { media } });
}
