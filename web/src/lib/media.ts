import { fitWithin, THUMB_MAX_SIDE } from './image-resize';

/**
 * Photos, invitations and links (stage 10, docs/specs/2026-12-10-stage10-contract.md): the shapes guests see, the
 * limits both sides share, and the readers that turn the API's public answers into them. The couple's side (owner
 * routes, the list helpers, the link-check badges) is in media-admin.ts.
 *
 * Every reader here is forgiving: an older server sends none of these fields, and a site then simply has no cover,
 * no gallery and template invitations, exactly as before.
 */

// --- the shapes ---------------------------------------------------------------------------------------

export type MediaAlbum = 'cover' | 'gallery' | 'invitation' | 'album_link' | 'registry' | 'goal' | 'upi_qr';
export type MediaKind = 'upload' | 'external';
/** `link` is a page (a Google Photos album, a Canva invitation); `pdf` only for invitations. */
export type MediaType = 'image' | 'pdf' | 'link';
export type InvitationMode = 'template' | 'media';

/** `GET /public/c/:slug` → `cover`. */
export interface PublicCover {
  url: string;
  thumbUrl: string | null;
  width: number | null;
  height: number | null;
}

/** `GET /public/c/:slug` → `gallery[]`, in the couple's order. */
export interface PublicPhoto {
  id: string;
  url: string;
  thumbUrl: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
}

/** `GET /public/c/:slug` → `albumLinks[]` ("Full album on Google Photos"). */
export interface PublicAlbumLink {
  title: string;
  url: string;
}

/** One item of an event's own invitation. */
export interface PublicInvitationItem {
  type: MediaType;
  url: string;
  thumbUrl: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
}

/** Each public event → `invitation`. Template mode has no items. */
export interface PublicEventInvitation {
  mode: InvitationMode;
  items: PublicInvitationItem[];
}

export interface PublicMedia {
  cover: PublicCover | null;
  gallery: PublicPhoto[];
  albumLinks: PublicAlbumLink[];
}

// --- limits (the server checks them too, with clear error codes) --------------------------------------

export const MEDIA_LIMITS = {
  gallery: 60,
  albumLinks: 10,
  invitationItems: 6,
  caption: 300,
  /** Album link titles are stored as the caption. */
  albumTitle: 120,
  url: 2000,
  /** Uploaded bytes per celebration, thumbs included. */
  storageBytes: 150 * 1024 * 1024,
} as const;

/** How many photos the site page shows before "See all photos". */
export const SITE_PHOTO_PREVIEW = 9;

export const INVITATION_MODES: readonly InvitationMode[] = ['template', 'media'];

/** "/aanya-kabir/photos" */
export function photosPath(slug: string): string {
  return `/${slug}/photos`;
}

// --- reading the API's answers --------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const dimension = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 100_000 ? Math.round(v) : null);

/**
 * An address the page may load or link to: https (an external link, or storage's signed link). Plain http only to
 * this machine, where the API's development storage runs. Never `javascript:`, `data:` or anything with a password.
 */
export function isMediaUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4000) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return !!url.hostname;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

const mediaUrl = (v: unknown): string | null => (isMediaUrl(v) ? v : null);

export function normalizeCover(raw: unknown): PublicCover | null {
  if (!isObj(raw)) return null;
  const url = mediaUrl(raw.url);
  if (!url) return null;
  return { url, thumbUrl: mediaUrl(raw.thumbUrl), width: dimension(raw.width), height: dimension(raw.height) };
}

export function normalizeGallery(raw: unknown): PublicPhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicPhoto[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    if (!isObj(entry)) return;
    const url = mediaUrl(entry.url);
    if (!url) return;
    let id = text(entry.id, 64) ?? `photo-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    out.push({
      id,
      url,
      thumbUrl: mediaUrl(entry.thumbUrl),
      caption: text(entry.caption, MEDIA_LIMITS.caption),
      width: dimension(entry.width),
      height: dimension(entry.height),
    });
  });
  return out.slice(0, MEDIA_LIMITS.gallery);
}

export function normalizeAlbumLinks(raw: unknown): PublicAlbumLink[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicAlbumLink[] = [];
  for (const entry of raw) {
    if (!isObj(entry)) continue;
    const url = mediaUrl(entry.url);
    if (!url) continue;
    out.push({ url, title: text(entry.title, MEDIA_LIMITS.albumTitle) ?? text(entry.caption, MEDIA_LIMITS.albumTitle) ?? 'See more photos' });
  }
  return out.slice(0, MEDIA_LIMITS.albumLinks);
}

const MEDIA_TYPES = new Set<MediaType>(['image', 'pdf', 'link']);

export function normalizeEventInvitation(raw: unknown): PublicEventInvitation {
  if (!isObj(raw) || raw.mode !== 'media') return { mode: 'template', items: [] };
  const items: PublicInvitationItem[] = [];
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      if (!isObj(entry)) continue;
      const type = typeof entry.type === 'string' && MEDIA_TYPES.has(entry.type as MediaType) ? (entry.type as MediaType) : null;
      const url = mediaUrl(entry.url);
      if (!type || !url) continue;
      items.push({
        type,
        url,
        thumbUrl: mediaUrl(entry.thumbUrl),
        caption: text(entry.caption, MEDIA_LIMITS.caption),
        width: dimension(entry.width),
        height: dimension(entry.height),
      });
    }
  }
  // "Your own invitation" with nothing guests can see (its only picture's link broke) shows the design instead.
  if (items.length === 0) return { mode: 'template', items: [] };
  return { mode: 'media', items: items.slice(0, MEDIA_LIMITS.invitationItems) };
}

/**
 * The cover, gallery and album links from a public answer. The contract adds them to `GET /public/c/:slug` and the
 * personal route; they are read from the top level of the answer or from inside `celebration`, whichever the
 * server uses.
 */
export function publicMediaFrom(raw: unknown): PublicMedia {
  const top = isObj(raw) ? raw : {};
  const inner = isObj(top.celebration) ? top.celebration : {};
  const pick = (key: string) => (top[key] !== undefined ? top[key] : inner[key]);
  return {
    cover: normalizeCover(pick('cover')),
    gallery: normalizeGallery(pick('gallery')),
    albumLinks: normalizeAlbumLinks(pick('albumLinks')),
  };
}

export const NO_PUBLIC_MEDIA: PublicMedia = { cover: null, gallery: [], albumLinks: [] };

// --- layout --------------------------------------------------------------------------------------------

/**
 * The width and height to put on an `<img>` so the page doesn't jump while it loads: the picture's own when known,
 * else a 4:3 placeholder. `maxSide` scales them down (a thumbnail's real size).
 */
export function imageBox(width: number | null, height: number | null, maxSide?: number): { width: number; height: number } {
  const w = width && width > 0 ? width : 1200;
  const h = height && height > 0 ? height : 900;
  return maxSide ? fitWithin(w, h, maxSide) : { width: w, height: h };
}

/** A `srcset` with the thumbnail and the full picture, so phones fetch the small one where it is enough. */
export function photoSrcSet(photo: { url: string; thumbUrl: string | null; width: number | null; height: number | null }): string | undefined {
  if (!photo.thumbUrl || !photo.width || !photo.height) return undefined;
  const thumbWidth = fitWithin(photo.width, photo.height, THUMB_MAX_SIDE).width;
  if (thumbWidth >= photo.width) return undefined;
  return `${photo.thumbUrl} ${thumbWidth}w, ${photo.url} ${photo.width}w`;
}
