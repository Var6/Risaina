/**
 * Making a UPI QR picture small enough to upload (stages 7–8): the API takes PNG, JPEG or WebP up to 2 MB. Bank
 * apps' screenshots are often bigger, and iPhones may hand over HEIC, so anything too big or of another type is
 * drawn onto a canvas and encoded again, in the browser, with no library. The planning is pure (and tested);
 * only `browserShrink` touches the DOM.
 */

export const QR_MAX_BYTES = 2 * 1024 * 1024;
export const QR_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type QrType = (typeof QR_TYPES)[number];

export function isQrType(type: string): type is QrType {
  return (QR_TYPES as readonly string[]).includes(type);
}

/** Whether a picked file must be redrawn before upload: too big, or a type the API doesn't take. */
export function needsShrink(file: { size: number; type: string }): boolean {
  return file.size > QR_MAX_BYTES || !isQrType(file.type);
}

/** Width and height scaled down (never up) so the longer side is at most `maxSide`, in whole pixels. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface EncodeAttempt {
  maxSide: number;
  type: QrType;
  quality?: number;
}

/**
 * What to try, in order, until one fits. A QR is sharp black and white, so PNG keeps it crisp and is tried first;
 * then JPEG at falling sizes and qualities. Even at 800 px a phone camera reads a QR easily.
 */
export const ENCODE_ATTEMPTS: readonly EncodeAttempt[] = [
  { maxSide: 2048, type: 'image/png' },
  { maxSide: 1600, type: 'image/png' },
  { maxSide: 2048, type: 'image/jpeg', quality: 0.92 },
  { maxSide: 1600, type: 'image/jpeg', quality: 0.9 },
  { maxSide: 1200, type: 'image/jpeg', quality: 0.88 },
  { maxSide: 1000, type: 'image/jpeg', quality: 0.85 },
  { maxSide: 800, type: 'image/jpeg', quality: 0.8 },
];

export type ShrinkResult =
  | { ok: true; blob: Blob; type: QrType; width: number; height: number; changed: boolean }
  | { ok: false; reason: 'unreadable' | 'too_big' };

export interface ShrinkDeps {
  /** The picture's size in pixels, or null when the browser can't read it. */
  measure: (file: Blob) => Promise<{ width: number; height: number } | null>;
  /** The picture drawn at this size and encoded, or null when encoding failed. */
  encode: (file: Blob, size: { width: number; height: number }, type: QrType, quality?: number) => Promise<Blob | null>;
}

/**
 * A picture the API will take: the file itself when it already fits, else the first attempt that comes in at
 * 2 MB or less. Attempts at the same size as an earlier one are skipped for small pictures.
 */
export async function shrinkImage(file: Blob & { type: string }, deps: ShrinkDeps, maxBytes = QR_MAX_BYTES): Promise<ShrinkResult> {
  const size = await deps.measure(file).catch(() => null);
  if (!size || !(size.width > 0) || !(size.height > 0)) return { ok: false, reason: 'unreadable' };
  if (!needsShrink(file) && file.size <= maxBytes && isQrType(file.type)) {
    return { ok: true, blob: file, type: file.type, width: size.width, height: size.height, changed: false };
  }
  const seen = new Set<string>();
  for (const attempt of ENCODE_ATTEMPTS) {
    const target = fitWithin(size.width, size.height, attempt.maxSide);
    const key = `${target.width}x${target.height}:${attempt.type}:${attempt.quality ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const blob = await deps.encode(file, target, attempt.type, attempt.quality).catch(() => null);
    if (blob && blob.size > 0 && blob.size <= maxBytes) {
      return { ok: true, blob, type: attempt.type, width: target.width, height: target.height, changed: true };
    }
  }
  return { ok: false, reason: 'too_big' };
}

/** The first bytes of a PNG, JPEG or WebP file, or null for anything else. */
export function sniffImageType(bytes: Uint8Array): QrType | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

// --- photos (stage 10) ------------------------------------------------------------------------------

/**
 * Photos for a wedding site (stage 10): the full picture with its long edge at most 2560 px and at most 3 MB, plus a
 * thumbnail (long edge at most 640 px, at most 300 KB) for grids, so guests on mobile data load the big picture only
 * in the lightbox. Uploads pass through the website's server, and Vercel caps a request at 4.5 MB: hence 3 MB.
 *
 * Every photo is drawn again on a canvas, even one that already fits: that drops the camera's hidden details
 * (EXIF, which can hold where the photo was taken) before it goes on a public page.
 */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const PHOTO_MAX_SIDE = 2560;
export const THUMB_MAX_BYTES = 300 * 1024;
export const THUMB_MAX_SIDE = 640;
/** Invitation PDFs (no shrinking: a PDF is sent as it is). */
export const PDF_MAX_BYTES = 4 * 1024 * 1024;

/** Full-size attempts, best first. JPEG: photos have no transparency to keep, and it is the smallest. */
export const PHOTO_ATTEMPTS: readonly EncodeAttempt[] = [
  { maxSide: PHOTO_MAX_SIDE, type: 'image/jpeg', quality: 0.86 },
  { maxSide: PHOTO_MAX_SIDE, type: 'image/jpeg', quality: 0.78 },
  { maxSide: 2048, type: 'image/jpeg', quality: 0.8 },
  { maxSide: 1600, type: 'image/jpeg', quality: 0.78 },
  { maxSide: 1280, type: 'image/jpeg', quality: 0.75 },
];

/** Thumbnail attempts, best first. */
export const THUMB_ATTEMPTS: readonly EncodeAttempt[] = [
  { maxSide: THUMB_MAX_SIDE, type: 'image/jpeg', quality: 0.8 },
  { maxSide: THUMB_MAX_SIDE, type: 'image/jpeg', quality: 0.68 },
  { maxSide: 480, type: 'image/jpeg', quality: 0.65 },
  { maxSide: 360, type: 'image/jpeg', quality: 0.6 },
];

export interface EncodedImage {
  blob: Blob;
  type: QrType;
  width: number;
  height: number;
}

/**
 * The first attempt that encodes at `maxBytes` or less, never larger than the picture itself. Attempts that land on
 * the same size, type and quality as an earlier one are skipped (small pictures).
 */
export async function encodeToFit(
  file: Blob,
  size: { width: number; height: number },
  attempts: readonly EncodeAttempt[],
  maxBytes: number,
  encode: ShrinkDeps['encode'],
): Promise<EncodedImage | null> {
  const seen = new Set<string>();
  for (const attempt of attempts) {
    const target = fitWithin(size.width, size.height, attempt.maxSide);
    if (!(target.width > 0)) return null;
    const key = `${target.width}x${target.height}:${attempt.type}:${attempt.quality ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const blob = await encode(file, target, attempt.type, attempt.quality).catch(() => null);
    if (blob && blob.size > 0 && blob.size <= maxBytes) return { blob, type: attempt.type, width: target.width, height: target.height };
  }
  return null;
}

export type PhotoResult =
  | {
      ok: true;
      full: EncodedImage;
      thumb: EncodedImage;
      /** The picture as picked, before shrinking. */
      original: { width: number; height: number; bytes: number };
    }
  | { ok: false; reason: 'unreadable' | 'too_big' };

/** A photo ready to upload: the full picture and its thumbnail, with the full picture's width and height. */
export async function preparePhoto(file: Blob, deps: ShrinkDeps): Promise<PhotoResult> {
  const size = await deps.measure(file).catch(() => null);
  if (!size || !(size.width > 0) || !(size.height > 0)) return { ok: false, reason: 'unreadable' };
  const full = await encodeToFit(file, size, PHOTO_ATTEMPTS, PHOTO_MAX_BYTES, deps.encode);
  if (!full) return { ok: false, reason: 'too_big' };
  // The thumbnail is drawn from the original, not the re-encoded copy: one less round of JPEG loss.
  const thumb = await encodeToFit(file, size, THUMB_ATTEMPTS, THUMB_MAX_BYTES, deps.encode);
  if (!thumb) return { ok: false, reason: 'too_big' };
  return { ok: true, full, thumb, original: { width: size.width, height: size.height, bytes: file.size } };
}

/** Whether these are the first bytes of a PDF ("%PDF-"). */
export function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/** "2.4 MB", "640 KB": for upload rows and the storage line. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

// --- the browser part -------------------------------------------------------------------------------

async function loadImage(file: Blob): Promise<CanvasImageSource & { width: number; height: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      // Fall back to an <img> (older Safari, some formats).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
  } finally {
    // The decoded image stays usable after the URL is revoked.
    URL.revokeObjectURL(url);
  }
}

/** The real canvas, for shrinkImage and preparePhoto. JPEG gets a white background, so transparency doesn't turn black. */
export const canvasDeps: ShrinkDeps = {
  async measure(blob) {
    const img = await loadImage(blob);
    const size = { width: img.width, height: img.height };
    img.close?.();
    return size;
  },
  async encode(blob, size, type, quality) {
    const img = await loadImage(blob);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, size.width, size.height);
    img.close?.();
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    // A browser that can't write this type hands back PNG instead: only accept what was asked for.
    return out && out.type === type ? out : null;
  },
};

/** shrinkImage with a real canvas (the UPI QR). */
export function browserShrink(file: File): Promise<ShrinkResult> {
  return shrinkImage(file, canvasDeps);
}

/** preparePhoto with a real canvas (stage 10 photos). */
export function browserPreparePhoto(file: File): Promise<PhotoResult> {
  return preparePhoto(file, canvasDeps);
}
