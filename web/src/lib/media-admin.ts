import { friendlyError, WAKING_UP } from './errors';
import { formatBytes, PDF_MAX_BYTES, PHOTO_MAX_BYTES } from './image-resize';
import { type InvitationMode, isMediaUrl, type MediaAlbum, type MediaKind, MEDIA_LIMITS, type MediaType, type PublicMedia } from './media';
import type { ApiErrorBody, ApiResult } from './types';

/**
 * Dashboard → Photos, the events editor's "Invitation" section, and the registry and goal pictures (stage 10): pure
 * helpers for the couple's side. All the owner API's shapes are here, so a small change after the server lands is
 * a one-line fix. Contract: docs/specs/2026-12-10-stage10-contract.md, "Server" §3–5.
 */

// --- the owner API ------------------------------------------------------------------------------------

export type LinkStatus = 'ok' | 'broken' | 'not_image' | 'blocked' | 'unchecked';

export interface LinkCheck {
  status: LinkStatus;
  httpStatus: number | null;
  checkedAt: string | null;
}

/** The owner media DTO. `url` is a signed GET link for uploads and the couple's own link for external items. */
export interface OwnerMedia {
  id: string;
  album: MediaAlbum;
  kind: MediaKind;
  type: MediaType;
  url: string | null;
  thumbUrl: string | null;
  caption: string | null;
  width: number | null;
  height: number | null;
  eventId: string | null;
  ownerRef: string | null;
  order: number;
  sizeBytes: number | null;
  linkCheck: LinkCheck | null;
  createdAt: string | null;
}

export type LinkWhere = 'cover' | 'gallery' | 'invitation' | 'album_link' | 'registry' | 'goal' | 'venue';

/** `GET /celebrations/:id/link-checks` → one external link the site uses. */
export interface LinkCheckRow {
  url: string;
  where: LinkWhere;
  label: string;
  status: LinkStatus;
  checkedAt: string | null;
  /** Not in the contract: used when the server sends it, to link straight to the event, gift or goal. */
  eventId: string | null;
  ref: string | null;
}

/** `POST /celebrations/:id/media/uploads` → where the website PUTs the picture (and its thumbnail). */
export interface UploadTicket {
  mediaId: string;
  uploadUrl: string;
  headers: unknown;
  thumbUploadUrl: string | null;
  thumbHeaders: unknown;
}

/** The body of `POST /celebrations/:id/media/uploads`. */
export interface UploadRequestBody {
  album: UploadAlbum;
  contentType: string;
  size: number;
  width?: number;
  height?: number;
  eventId?: string;
  ownerRef?: string;
  caption?: string;
  thumb?: { contentType: string; size: number };
}

/** The body of `POST /celebrations/:id/media/external`. */
export interface ExternalBody {
  album: ExternalAlbum;
  url: string;
  type: MediaType;
  caption?: string;
  eventId?: string;
  ownerRef?: string;
}

/** Albums a file can be uploaded to from the website (the UPI QR has its own route since stage 7). */
export type UploadAlbum = 'cover' | 'gallery' | 'invitation' | 'registry' | 'goal';
export const UPLOAD_ALBUMS: readonly UploadAlbum[] = ['cover', 'gallery', 'invitation', 'registry', 'goal'];
/** Albums an external link can be added to. Registry items and goals keep their own `imageUrl` field. */
export type ExternalAlbum = 'cover' | 'gallery' | 'invitation' | 'album_link';
export const EXTERNAL_ALBUMS: readonly ExternalAlbum[] = ['cover', 'gallery', 'invitation', 'album_link'];

/** The owner routes (all under /api/v1), in one place. */
export const mediaApi = {
  list: (id: string, album: MediaAlbum, eventId?: string | null) =>
    `/celebrations/${id}/media?${new URLSearchParams(eventId ? { album, eventId } : { album }).toString()}`,
  uploads: (id: string) => `/celebrations/${id}/media/uploads`,
  complete: (id: string, mediaId: string) => `/celebrations/${id}/media/${mediaId}/complete`,
  external: (id: string) => `/celebrations/${id}/media/external`,
  item: (id: string, mediaId: string) => `/celebrations/${id}/media/${mediaId}`,
  order: (id: string) => `/celebrations/${id}/media/order`,
  check: (id: string, mediaId: string) => `/celebrations/${id}/media/${mediaId}/check`,
  linkChecks: (id: string) => `/celebrations/${id}/link-checks`,
} as const;

// --- reading the answers ------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 4000): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? Math.round(n) : null;
};

const ALBUMS = new Set<MediaAlbum>(['cover', 'gallery', 'invitation', 'album_link', 'registry', 'goal', 'upi_qr']);
const TYPES = new Set<MediaType>(['image', 'pdf', 'link']);
const STATUSES = new Set<LinkStatus>(['ok', 'broken', 'not_image', 'blocked', 'unchecked']);
const WHERES = new Set<LinkWhere>(['cover', 'gallery', 'invitation', 'album_link', 'registry', 'goal', 'venue']);

export function normalizeLinkCheck(raw: unknown): LinkCheck | null {
  if (!isObj(raw)) return null;
  const status = typeof raw.status === 'string' && STATUSES.has(raw.status as LinkStatus) ? (raw.status as LinkStatus) : 'unchecked';
  return { status, httpStatus: num(raw.httpStatus), checkedAt: str(raw.checkedAt, 40) };
}

/** One owner media DTO (bare, or under `media`), or null when it isn't one. */
export function normalizeMedia(raw: unknown): OwnerMedia | null {
  const o = isObj(raw) && isObj(raw.media) ? raw.media : raw;
  if (!isObj(o)) return null;
  const id = str(o.id, 64);
  const album = typeof o.album === 'string' && ALBUMS.has(o.album as MediaAlbum) ? (o.album as MediaAlbum) : null;
  if (!id || !album) return null;
  const kind: MediaKind = o.kind === 'external' ? 'external' : 'upload';
  const type: MediaType = typeof o.type === 'string' && TYPES.has(o.type as MediaType) ? (o.type as MediaType) : album === 'album_link' ? 'link' : 'image';
  return {
    id,
    album,
    kind,
    type,
    url: isMediaUrl(o.url) ? o.url : null,
    thumbUrl: isMediaUrl(o.thumbUrl) ? o.thumbUrl : null,
    caption: str(o.caption, MEDIA_LIMITS.caption),
    width: pos(o.width),
    height: pos(o.height),
    eventId: str(o.eventId, 64),
    ownerRef: str(o.ownerRef, 64),
    order: num(o.order) ?? 0,
    sizeBytes: num(o.sizeBytes),
    linkCheck: normalizeLinkCheck(o.linkCheck),
    createdAt: str(o.createdAt, 40),
  };
}

/** `{items: [...]}` (or a bare list) → the items in order. */
export function normalizeMediaList(raw: unknown): OwnerMedia[] {
  const list = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : [];
  return sortMedia(list.map(normalizeMedia).filter((m): m is OwnerMedia => m !== null));
}

export function normalizeTicket(raw: unknown): UploadTicket | null {
  if (!isObj(raw)) return null;
  const mediaId = str(raw.mediaId, 64);
  const uploadUrl = str(raw.uploadUrl);
  if (!mediaId || !uploadUrl) return null;
  return { mediaId, uploadUrl, headers: raw.headers, thumbUploadUrl: str(raw.thumbUploadUrl), thumbHeaders: raw.thumbHeaders };
}

export function normalizeLinkChecks(raw: unknown): LinkCheckRow[] {
  const list = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : [];
  const out: LinkCheckRow[] = [];
  for (const entry of list) {
    if (!isObj(entry)) continue;
    const url = str(entry.url, MEDIA_LIMITS.url);
    const where = typeof entry.where === 'string' && WHERES.has(entry.where as LinkWhere) ? (entry.where as LinkWhere) : null;
    if (!url || !where) continue;
    const status = typeof entry.status === 'string' && STATUSES.has(entry.status as LinkStatus) ? (entry.status as LinkStatus) : 'unchecked';
    out.push({
      url,
      where,
      label: str(entry.label, 200)?.trim() || WHERE_LABELS[where],
      status,
      checkedAt: str(entry.checkedAt, 40),
      eventId: str(entry.eventId, 64),
      ref: str(entry.ref, 64) ?? str(entry.ownerRef, 64),
    });
  }
  return out;
}

/**
 * What a page can do with a media read: the items, or `unsupported` when the server is older than stage 10 (the
 * media routes answer 404 there), or an error worth a retry.
 */
export type MediaRead = { kind: 'ok'; items: OwnerMedia[] } | { kind: 'unsupported' } | { kind: 'error'; message: string };

export function mediaReadFrom(res: ApiResult<unknown>): MediaRead {
  if (res.ok) return { kind: 'ok', items: normalizeMediaList(res.data) };
  if (res.status === 404 || res.status === 405 || res.status === 501) return { kind: 'unsupported' };
  return { kind: 'error', message: mediaErrorMessage(res.error, res.status, 'list') };
}

/** The bad links for the Overview's "Links to fix" card, or none (on any failure, an older server included). */
export function linksToFixFrom(res: ApiResult<unknown> | null | undefined): LinkCheckRow[] {
  if (!res || !res.ok) return [];
  return normalizeLinkChecks(res.data).filter((row) => isBadLink(row.status));
}

// --- the list -----------------------------------------------------------------------------------------

/** By `order`, then oldest first. */
export function sortMedia<T extends { order: number; createdAt: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.order - b.order || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

/** Adds an item at the end, or puts a newer copy of it in place. */
export function upsertMedia(items: OwnerMedia[], item: OwnerMedia): OwnerMedia[] {
  const at = items.findIndex((m) => m.id === item.id);
  if (at < 0) return [...items, { ...item, order: items.length === 0 ? item.order : Math.max(item.order, items[items.length - 1].order + 1) }];
  const next = [...items];
  next[at] = item;
  return next;
}

export function removeMedia(items: OwnerMedia[], mediaId: string): OwnerMedia[] {
  return items.filter((m) => m.id !== mediaId).map((m, order) => ({ ...m, order }));
}

/** The ids with one moved up (-1) or down (+1), or null at either end. */
export function moveMediaId(ids: string[], id: string, direction: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** The ids with one moved to a new place (drag and drop), or null when nothing moves. */
export function moveMediaTo(ids: string[], id: string, to: number): string[] | null {
  const from = ids.indexOf(id);
  const target = Math.max(0, Math.min(ids.length - 1, to));
  if (from < 0 || from === target) return null;
  const next = ids.filter((x) => x !== id);
  next.splice(target, 0, id);
  return next;
}

/** The items in a new order; `order` follows the place. Ids not in the list keep their place at the end. */
export function applyMediaOrder(items: OwnerMedia[], ids: string[]): OwnerMedia[] {
  const byId = new Map(items.map((m) => [m.id, m]));
  const ordered = ids.map((id) => byId.get(id)).filter((m): m is OwnerMedia => !!m);
  const rest = items.filter((m) => !ids.includes(m.id));
  return [...ordered, ...rest].map((m, order) => ({ ...m, order }));
}

/** How many more fit in an album, by its limit. */
export function roomLeft(album: 'gallery' | 'album_link' | 'invitation', count: number): number {
  const max = album === 'gallery' ? MEDIA_LIMITS.gallery : album === 'album_link' ? MEDIA_LIMITS.albumLinks : MEDIA_LIMITS.invitationItems;
  return Math.max(0, max - count);
}

/** Uploaded bytes across the lists (external links take no space). */
export function storageUsed(...lists: OwnerMedia[][]): number {
  return lists.flat().reduce((sum, m) => sum + (m.kind === 'upload' && m.sizeBytes ? m.sizeBytes : 0), 0);
}

/** "12 MB of 150 MB used" */
export function storageLine(bytes: number): string {
  return `${formatBytes(bytes)} of ${formatBytes(MEDIA_LIMITS.storageBytes)} used`;
}

// --- link checks ----------------------------------------------------------------------------------------

export function isBadLink(status: LinkStatus | null | undefined): boolean {
  return status === 'broken' || status === 'not_image' || status === 'blocked';
}

export type BadgeTone = 'ok' | 'warn' | 'bad' | 'muted';

/** The badge next to an external item, and one line saying what to do. */
export function linkBadge(check: LinkCheck | null, type: MediaType): { label: string; tone: BadgeTone; hint: string | null } {
  switch (check?.status) {
    case 'ok':
      return { label: 'Link works', tone: 'ok', hint: null };
    case 'broken':
      return {
        label: 'Link not working',
        tone: 'bad',
        hint:
          type === 'link'
            ? 'This page didn’t open when we checked. Guests still see the button; check the link is right and public.'
            : 'This picture didn’t load when we checked, so guests don’t see it. Check the link, or upload the picture instead.',
      };
    case 'not_image':
      return {
        label: 'Not a picture',
        tone: 'bad',
        hint: 'This link opens a page, not a picture, so guests don’t see it. Open the picture itself and copy its address (right-click, “Copy image address”), or upload it.',
      };
    case 'blocked':
      return {
        label: 'Link not allowed',
        tone: 'bad',
        hint: 'This address points somewhere private, so we can’t use it. Use a public https link, or upload the picture.',
      };
    default:
      return { label: 'Not checked yet', tone: 'muted', hint: 'We check each link a moment after you add it, and again every day.' };
  }
}

/** "Not working", for the Overview's list. */
export const LINK_STATUS_TEXT: Record<LinkStatus, string> = {
  ok: 'Works',
  broken: 'Not working',
  not_image: 'Not a picture',
  blocked: 'Not allowed',
  unchecked: 'Not checked yet',
};

export const WHERE_LABELS: Record<LinkWhere, string> = {
  cover: 'Cover photo',
  gallery: 'Photo gallery',
  invitation: 'Event invitation',
  album_link: 'Album link',
  registry: 'Gift registry',
  goal: 'Money gift goal',
  venue: 'Map link',
};

/** Where to fix a link: the Photos tab's section, the event, the registry or the money gifts tab. */
export function linkFixHref(row: Pick<LinkCheckRow, 'where' | 'eventId'>, celebrationId: string): string {
  const base = `/dashboard/${celebrationId}`;
  switch (row.where) {
    case 'cover':
      return `${base}/photos#cover`;
    case 'gallery':
      return `${base}/photos#gallery`;
    case 'album_link':
      return `${base}/photos#album-links`;
    case 'invitation':
      return row.eventId ? `${base}/events/${row.eventId}#invitation` : `${base}#events`;
    case 'venue':
      return row.eventId ? `${base}/events/${row.eventId}` : `${base}#events`;
    case 'registry':
      return `${base}/registry`;
    case 'goal':
      return `${base}/gifts`;
  }
}

// --- the couple's input ----------------------------------------------------------------------------------

/** Why a link can't be added, or null when it is fine. */
export function externalUrlProblem(value: string): string | null {
  const url = value.trim();
  if (!url) return 'Paste a link that starts with https://';
  if (url.length > MEDIA_LIMITS.url) return `That link is too long (up to ${MEDIA_LIMITS.url} characters).`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return 'The link must start with https://';
    if (parsed.username || parsed.password) return 'Use a link without a name or password in it.';
    if (!parsed.hostname.includes('.')) return 'That doesn’t look like a web address.';
  } catch {
    return 'That doesn’t look like a web address. Paste the whole link, starting with https://';
  }
  return null;
}

export function captionProblem(value: string, max: number = MEDIA_LIMITS.caption): string | null {
  return value.trim().length > max ? `Use up to ${max} characters.` : null;
}

/** "photo.jpg is a HEIC file…": what's wrong with a picked file before any work, or null. */
export function fileProblem(file: { name: string; type: string; size: number }, allowPdf: boolean): string | null {
  const type = file.type.toLowerCase();
  if (type === 'application/pdf') {
    if (!allowPdf) return 'PDFs can only be added as an event invitation.';
    return file.size > PDF_MAX_BYTES ? `This PDF is ${formatBytes(file.size)}. PDFs can be up to ${formatBytes(PDF_MAX_BYTES)}.` : null;
  }
  if (type && !type.startsWith('image/')) return allowPdf ? 'Choose a photo or a PDF.' : 'Choose a photo (JPEG, PNG, WebP or HEIC).';
  // Bigger photos are fine: they are made smaller in the browser first. Absurd ones would only crash the tab.
  if (file.size > 60 * 1024 * 1024) return 'This file is too big to work with. Please choose a smaller photo.';
  return null;
}

/** Whether a picked file is a PDF (by type, or by name when the browser leaves the type empty). */
export function isPdfFile(file: { name: string; type: string }): boolean {
  return file.type.toLowerCase() === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name));
}

export const PHOTO_SIZE_TEXT = `Photos are made smaller in your browser first (up to 2560 pixels, ${formatBytes(PHOTO_MAX_BYTES)}).`;
export const PUBLIC_PHOTOS_NOTE = 'Anyone with your site link can see these photos.';
export const UNSUPPORTED_TEXT =
  'Photos aren’t available just yet: we’re finishing an update on our side. Everything else works as before; please check back soon.';

// --- uploads, one after another ----------------------------------------------------------------------------

export type UploadPhase = 'waiting' | 'preparing' | 'uploading' | 'saving' | 'done' | 'error';

export interface UploadRow {
  key: string;
  name: string;
  phase: UploadPhase;
  /** 0–100 while uploading. */
  progress: number;
  error: string | null;
}

export type UploadAction =
  | { type: 'add'; rows: Array<Pick<UploadRow, 'key' | 'name'>> }
  | { type: 'phase'; key: string; phase: Exclude<UploadPhase, 'error'> }
  | { type: 'progress'; key: string; progress: number }
  | { type: 'fail'; key: string; error: string }
  | { type: 'dismiss'; key: string }
  | { type: 'clearDone' };

/** The upload rows: one per picked file, with its phase, progress and any error. */
export function uploadReducer(rows: UploadRow[], action: UploadAction): UploadRow[] {
  switch (action.type) {
    case 'add':
      return [...rows, ...action.rows.map((r) => ({ key: r.key, name: r.name, phase: 'waiting' as const, progress: 0, error: null }))];
    case 'phase':
      return rows.map((r) => (r.key === action.key ? { ...r, phase: action.phase, progress: action.phase === 'done' || action.phase === 'saving' ? 100 : r.progress, error: null } : r));
    case 'progress':
      return rows.map((r) => (r.key === action.key ? { ...r, progress: Math.max(0, Math.min(100, Math.round(action.progress))) } : r));
    case 'fail':
      return rows.map((r) => (r.key === action.key ? { ...r, phase: 'error', error: action.error } : r));
    case 'dismiss':
      return rows.filter((r) => r.key !== action.key);
    case 'clearDone':
      return rows.filter((r) => r.phase !== 'done');
  }
}

/** Whether any row is still working. */
export function uploadsBusy(rows: UploadRow[]): boolean {
  return rows.some((r) => r.phase === 'waiting' || r.phase === 'preparing' || r.phase === 'uploading' || r.phase === 'saving');
}

export const UPLOAD_PHASE_TEXT: Record<UploadPhase, string> = {
  waiting: 'Waiting…',
  preparing: 'Making it smaller…',
  uploading: 'Uploading…',
  saving: 'Saving…',
  done: 'Added ✓',
  error: 'Not added',
};

// --- errors --------------------------------------------------------------------------------------------

export type MediaAction = 'list' | 'upload' | 'external' | 'caption' | 'order' | 'delete' | 'check' | 'cover' | 'invitation';

/** An API error, in words for the couple. */
export function mediaErrorMessage(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number, action: MediaAction): string {
  switch (error.code) {
    case 'network_unavailable':
    case 'network_error':
      return WAKING_UP;
    case 'media_limit':
      if (action === 'invitation') return `An event’s own invitation can have up to ${MEDIA_LIMITS.invitationItems} pictures, PDFs or links.`;
      return limitText(error.details);
    case 'storage_full':
      return `Your site has used its ${formatBytes(MEDIA_LIMITS.storageBytes)} for uploads. Delete a few photos, or add pictures by link instead.`;
    case 'upload_mismatch':
    case 'upload_incomplete':
      return 'The upload didn’t finish properly. Please try again.';
    case 'unreadable_image':
      return 'We couldn’t open that picture. Please try a JPEG or PNG photo.';
    case 'unsupported_media_type':
      return action === 'invitation' ? 'Choose a JPEG, PNG or WebP picture, or a PDF.' : 'Choose a JPEG, PNG or WebP picture.';
    case 'payload_too_large':
      return action === 'invitation'
        ? `That file is too big. Pictures can be up to ${formatBytes(PHOTO_MAX_BYTES)} and PDFs up to ${formatBytes(PDF_MAX_BYTES)}.`
        : `That picture is too big, even after making it smaller. Please try another.`;
    case 'invitation_empty':
      return 'Add at least one picture, PDF or link first, then choose your own invitation.';
    case 'rate_limited':
      return action === 'check' ? 'We checked this link a moment ago. Please wait a minute and try again.' : 'That was a lot at once. Please wait a moment and try again.';
    case 'forbidden_origin':
      return 'Please use the Risaina website to do that.';
    case 'not_found':
      return action === 'list' ? 'We couldn’t find that celebration.' : 'That photo or link no longer exists. Reload to see the latest.';
    case 'validation_failed':
      if (action === 'order') return 'The list changed in another tab or on your partner’s phone. Reload to see the latest, then try again.';
      if (action === 'external') return 'That link isn’t valid. Paste the whole link, starting with https://';
      if (action === 'caption') return `Captions can be up to ${MEDIA_LIMITS.caption} characters.`;
      return 'Some details aren’t quite right. Please try again.';
    default:
      if (status === 413) return mediaErrorMessage({ code: 'payload_too_large' }, status, action);
      if (status === 415) return mediaErrorMessage({ code: 'unsupported_media_type' }, status, action);
      return friendlyError(error, status);
  }
}

function limitText(details: unknown): string {
  const album = isObj(details) && typeof details.album === 'string' ? details.album : null;
  if (album === 'album_link') return `You can add up to ${MEDIA_LIMITS.albumLinks} album links.`;
  if (album === 'invitation') return `An event’s own invitation can have up to ${MEDIA_LIMITS.invitationItems} pictures, PDFs or links.`;
  return `Your gallery can hold up to ${MEDIA_LIMITS.gallery} photos. Delete a few to add more.`;
}

// --- the owner's preview --------------------------------------------------------------------------------------

/**
 * The cover, gallery and album links as guests would see them, from the owner's lists (the dashboard preview).
 * Like the public answer, an external picture whose link check failed is left out.
 */
export function previewMediaFrom(cover: OwnerMedia[], gallery: OwnerMedia[], albumLinks: OwnerMedia[]): PublicMedia {
  const visible = (m: OwnerMedia) => !!m.url && !(m.kind === 'external' && isBadLink(m.linkCheck?.status));
  const coverItem = [...cover].reverse().find((m) => m.type === 'image' && visible(m));
  return {
    cover: coverItem ? { url: coverItem.url!, thumbUrl: coverItem.thumbUrl, width: coverItem.width, height: coverItem.height } : null,
    gallery: gallery
      .filter((m) => m.type === 'image' && visible(m))
      .map((m) => ({ id: m.id, url: m.url!, thumbUrl: m.thumbUrl, caption: m.caption, width: m.width, height: m.height })),
    albumLinks: albumLinks.filter((m) => !!m.url).map((m) => ({ title: m.caption?.trim() || 'See more photos', url: m.url! })),
  };
}

// --- registry items and goals -------------------------------------------------------------------------------

/** The uploaded pictures of registry items or goals, by the item or goal's id (`ownerRef`). The newest wins. */
export function picturesByOwner(items: OwnerMedia[]): Record<string, OwnerMedia> {
  const out: Record<string, OwnerMedia> = {};
  for (const item of items) if (item.ownerRef && item.type === 'image') out[item.ownerRef] = item;
  return out;
}

/**
 * The item or goal patch, without `imageUrl: null` when the picture is an upload: uploading already cleared the
 * link on the server, and sending the clear again must never be read as "remove the picture".
 */
export function dropImageClear<T extends { imageUrl?: string | null }>(patch: T, hasUpload: boolean): T {
  if (!hasUpload || patch.imageUrl !== null) return patch;
  const next = { ...patch };
  delete next.imageUrl;
  return next;
}

/**
 * Whether two sets of form values say the same, apart from the picture link. An item or goal form keeps what's being
 * typed when only the link changed around it (an upload clears the link on the server, and the form already did).
 */
export function sameApartFromImage<T extends { imageUrl: string }>(a: T, b: T): boolean {
  return JSON.stringify({ ...a, imageUrl: '' }) === JSON.stringify({ ...b, imageUrl: '' });
}

/** What to show as an item's or goal's picture in a list: its link, else its upload's thumbnail. */
export function pictureSrc(imageUrl: string | null | undefined, upload: OwnerMedia | null | undefined): string | null {
  return imageUrl || upload?.thumbUrl || upload?.url || null;
}

// --- events -------------------------------------------------------------------------------------------

/** An event's invitation as the owner routes send it (`event.invitation`); absent reads as the template. */
export function invitationModeOf(event: { invitation?: { mode?: unknown } | null }): InvitationMode {
  return event.invitation?.mode === 'media' ? 'media' : 'template';
}
