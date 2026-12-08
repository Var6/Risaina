import 'server-only';
import { cache } from 'react';
import { giftsApi, PLEDGE_PAGE_SIZE } from '../gifts-admin';
import { GUEST_PAGE_SIZE } from '../guests';
import type { MediaAlbum } from '../media';
import { mediaApi } from '../media-admin';
import { type DirectoryGuest, normalizeStats, RSVP_PAGE_SIZE, toDirectoryGuest } from '../rsvp-admin';
import type {
  ApiResult,
  Celebration,
  CelebrationEvent,
  CurrentInvitation,
  GuestPage,
  MeResponse,
  RegistryItem,
  RsvpEventStats,
  RsvpPage,
} from '../types';
import { apiFetch } from './api';

/** Reads for the signed-in dashboard (server components), deduplicated within one request. */

export const OBJECT_ID = /^[a-f0-9]{24}$/;

export const getMe = cache((): Promise<ApiResult<MeResponse>> => apiFetch<MeResponse>('/me'));

export const listCelebrations = cache(
  (): Promise<ApiResult<{ items: Celebration[] }>> => apiFetch<{ items: Celebration[] }>('/celebrations'),
);

export const getCelebration = cache(
  (id: string): Promise<ApiResult<{ celebration: Celebration; events: CelebrationEvent[] }>> => {
    if (!OBJECT_ID.test(id)) {
      return Promise.resolve({ ok: false, status: 404, error: { code: 'not_found', message: 'Celebration not found' } });
    }
    return apiFetch<{ celebration: Celebration; events: CelebrationEvent[] }>(`/celebrations/${id}`);
  },
);

/** The first page of a celebration's guest list (by name). */
export const getGuestsFirstPage = cache((id: string): Promise<ApiResult<GuestPage>> => {
  if (!OBJECT_ID.test(id)) {
    return Promise.resolve({ ok: false, status: 404, error: { code: 'not_found', message: 'Celebration not found' } });
  }
  return apiFetch<GuestPage>(`/celebrations/${id}/guests?limit=${GUEST_PAGE_SIZE}`);
});

const notFound = <T>(): Promise<ApiResult<T>> =>
  Promise.resolve({ ok: false, status: 404, error: { code: 'not_found', message: 'Celebration not found' } });

/** RSVP counts per event (stage 5). */
export const getRsvpStats = cache((id: string): Promise<ApiResult<RsvpEventStats[]>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(`/celebrations/${id}/rsvps/stats`).then((res) => (res.ok ? { ...res, data: normalizeStats(res.data) } : res));
});

/** The first page of replies, newest first (stage 5). */
export const getRsvpsFirstPage = cache((id: string): Promise<ApiResult<RsvpPage>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<RsvpPage>(`/celebrations/${id}/rsvps?limit=${RSVP_PAGE_SIZE}`);
});

/**
 * Every guest, slimmed down, for the RSVPs page: names for "Possible duplicate of…", the "No reply yet" list and
 * recording an answer. At most 2,000 guests, so at most 10 pages of 200.
 */
export const getGuestDirectory = cache(async (id: string): Promise<ApiResult<DirectoryGuest[]>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  const guests: DirectoryGuest[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 12; page++) {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const res: ApiResult<GuestPage> = await apiFetch<GuestPage>(`/celebrations/${id}/guests?${params.toString()}`);
    if (!res.ok) return res;
    guests.push(...res.data.items.map(toDirectoryGuest));
    cursor = res.data.nextCursor;
    if (!cursor) break;
  }
  return { ok: true, status: 200, data: guests };
});

/** The registry's items, in the couple's order, hidden ones included (stage 6). */
export const getRegistryItems = cache((id: string): Promise<ApiResult<{ items: RegistryItem[] }>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<{ items: RegistryItem[] }>(`/celebrations/${id}/registry/items`);
});

/** The registry's totals (stage 6). */
export const getRegistrySummary = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(`/celebrations/${id}/registry/summary`);
});

/** Money gift goals, in the couple's order, closed and hidden ones included (stages 7–8). */
export const getGiftGoals = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(giftsApi.goals(id));
});

/** Money gift totals: confirmed, waiting (stages 7–8). */
export const getGiftSummary = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(giftsApi.summary(id));
});

/** The uploaded UPI QR's signed preview link (stages 7–8): `{qr: {mediaId, url, expiresAt} | null}`. */
export const getUpiQr = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(giftsApi.qr(id));
});

/** The first page of pledges, newest first (stages 7–8). */
export const getPledgesFirstPage = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(`${giftsApi.pledges(id)}?limit=${PLEDGE_PAGE_SIZE}`);
});

/**
 * The couple's overview (stage 9): totals, what's waiting and the newest activity. An older server answers 404,
 * and the Overview then shows without the new sections.
 */
export const getOverview = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(`/celebrations/${id}/overview`);
});

/**
 * One album's media, in order (stage 10): `{items: [owner media DTO]}`. An older server answers 404, and the pages then
 * hide the photo features with a short note (media-admin.ts mediaReadFrom).
 */
export const getMedia = cache((id: string, album: MediaAlbum, eventId?: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id) || (eventId !== undefined && !OBJECT_ID.test(eventId))) return notFound();
  return apiFetch<unknown>(mediaApi.list(id, album, eventId));
});

/** Every external link the site uses, with its last check (stage 10), for the Overview's "Links to fix". */
export const getLinkChecks = cache((id: string): Promise<ApiResult<unknown>> => {
  if (!OBJECT_ID.test(id)) return notFound();
  return apiFetch<unknown>(mediaApi.linkChecks(id));
});

/** The open partner invite, without its code (the API shows a code only once, when it is made). */
export const getCurrentInvitation = cache(
  (): Promise<ApiResult<{ invitation: CurrentInvitation | null }>> =>
    apiFetch<{ invitation: CurrentInvitation | null }>('/invitations/current'),
);
