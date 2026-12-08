import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { giftsApi, isUploadUrl, uploadHeaders, upiFrom } from '@/lib/gifts-admin';
import { isQrType, QR_MAX_BYTES, sniffImageType } from '@/lib/image-resize';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { isSameOrigin } from '@/lib/server/origin';

/**
 * Dashboard → Money gifts → "Upload your QR code" (stages 7–8). The browser posts the picture here (already shrunk to
 * 2 MB or less, PNG/JPEG/WebP); this handler asks the API for a signed upload URL, PUTs the bytes to storage server
 * to server, then tells the API it's done, which checks the object and swaps it in for the old QR.
 *
 * The PUT runs here rather than in the browser so the storage bucket needs no CORS rules for the website, and the
 * browser never talks to storage at all. A route handler, not a server action: actions take at most 1 MB.
 */

const NO_STORE = { 'cache-control': 'private, no-store' };

function answer(status: number, body: unknown): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function error(status: number, code: string): NextResponse {
  return answer(status, { ok: false, error: { code, message: code } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSameOrigin(request)) return error(403, 'forbidden_origin');
  if (!OBJECT_ID.test(id)) return error(404, 'not_found');

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!isQrType(type)) return error(415, 'unsupported_media_type');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > QR_MAX_BYTES) return error(413, 'payload_too_large');

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return error(400, 'validation_failed');
  }
  if (bytes.byteLength === 0) return error(400, 'validation_failed');
  if (bytes.byteLength > QR_MAX_BYTES) return error(413, 'payload_too_large');
  // The bytes must be the picture type they claim to be.
  if (sniffImageType(bytes) !== type) return error(415, 'unsupported_media_type');

  const upload = await actionFetch<{ uploadUrl?: unknown; mediaId?: unknown; headers?: unknown }>(giftsApi.qrUpload(id), {
    method: 'POST',
    body: { contentType: type, size: bytes.byteLength },
    timeoutMs: 60_000,
  });
  if (!upload.ok) return error(upload.status === 0 ? 503 : upload.status, upload.error.code);
  const { uploadUrl, mediaId, headers } = upload.data ?? {};
  if (!isUploadUrl(uploadUrl, process.env.NODE_ENV !== 'production') || typeof mediaId !== 'string') {
    return error(502, 'upload_incomplete');
  }

  let put: Response;
  try {
    put = await fetch(uploadUrl, {
      method: 'PUT',
      headers: uploadHeaders(headers, type),
      body: bytes as unknown as BodyInit,
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return error(503, 'upload_incomplete');
  }
  if (!put.ok) return error(502, 'upload_incomplete');

  const done = await actionFetch<unknown>(giftsApi.qrComplete(id), { method: 'POST', body: { mediaId }, timeoutMs: 60_000 });
  if (!done.ok) return error(done.status === 0 ? 503 : done.status, done.error.code);

  revalidatePath(`/dashboard/${id}/gifts`);
  return answer(200, { ok: true, data: { upi: upiFrom(done.data) } });
}
