'use server';

import { revalidatePath, revalidateTag, updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { type InvitationMode, MEDIA_LIMITS, type MediaAlbum, type MediaType } from '@/lib/media';
import {
  type ExternalAlbum,
  EXTERNAL_ALBUMS,
  type ExternalBody,
  externalUrlProblem,
  type MediaAction,
  mediaApi,
  mediaErrorMessage,
  normalizeMedia,
  normalizeMediaList,
  type OwnerMedia,
} from '@/lib/media-admin';
import { publicTag } from '@/lib/public-tag';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { isValidSlug } from '@/lib/slug';
import type { ApiResult, CelebrationEvent } from '@/lib/types';

/**
 * Server actions for photos, links and invitations (stage 10). Next.js checks each action's Origin (CSRF); each calls
 * the API as the signed-in person (owner or partner). Uploads go through the route handler at
 * /dashboard/[id]/media/upload instead (actions take at most 1 MB).
 *
 * `quiet` (the events editor): refresh the public pages in the background without re-rendering the page the couple
 * is on, so the event form next to the invitation keeps whatever they typed.
 */

export type MediaResult<T = undefined> = { ok: true; data: T } | { ok: false; code: string; message: string };

interface Options {
  slug?: string | null;
  quiet?: boolean;
}

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, action: MediaAction): MediaResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  return { ok: false, code: res.error.code, message: mediaErrorMessage(res.error, res.status, action) };
}

const bad = <T>(message = 'That no longer exists. Reload to see the latest.'): MediaResult<T> => ({ ok: false, code: 'validation_failed', message });
const valid = (...ids: Array<string | null | undefined>) => ids.every((id) => !id || OBJECT_ID.test(id));

function refresh(id: string, { slug, quiet }: Options) {
  const publicSlug = slug && isValidSlug(slug) ? slug : null;
  if (quiet) {
    if (publicSlug) revalidateTag(publicTag(publicSlug), 'max');
    return;
  }
  revalidatePath(`/dashboard/${id}`, 'layout');
  if (publicSlug) {
    updateTag(publicTag(publicSlug));
    revalidatePath(`/${publicSlug}`, 'layout');
  }
}

function mediaOrFail(raw: unknown): MediaResult<OwnerMedia> {
  const media = normalizeMedia(raw);
  return media ? { ok: true, data: media } : { ok: false, code: 'bad_response', message: 'Something went wrong. Please reload and try again.' };
}

/** One album's items, fresh (after a conflict, or another tab's change). */
export async function listMedia(id: string, album: MediaAlbum, eventId?: string): Promise<MediaResult<OwnerMedia[]>> {
  if (!valid(id, eventId)) return bad();
  const res = await actionFetch<unknown>(mediaApi.list(id, album, eventId));
  if (!res.ok) return fail(res, 'list');
  return { ok: true, data: normalizeMediaList(res.data) };
}

/** A picture or page by link: stored, never downloaded. The API checks it a moment later. */
export async function addExternalMedia(
  id: string,
  input: { album: ExternalAlbum; url: string; type: MediaType; caption?: string | null; eventId?: string | null },
  options: Options = {},
): Promise<MediaResult<OwnerMedia>> {
  if (!valid(id, input.eventId)) return bad();
  if (!EXTERNAL_ALBUMS.includes(input.album)) return bad('That can’t be added here.');
  const url = input.url.trim();
  const problem = externalUrlProblem(url);
  if (problem) return bad(problem);
  // Links are pages; the cover and gallery are pictures; an invitation can be either.
  const type: MediaType = input.album === 'album_link' ? 'link' : input.album === 'invitation' && input.type === 'link' ? 'link' : 'image';
  const body: ExternalBody = { album: input.album, url, type };
  const caption = input.caption?.trim();
  if (caption) body.caption = caption.slice(0, MEDIA_LIMITS.caption);
  if (input.album === 'invitation') {
    if (!input.eventId) return bad();
    body.eventId = input.eventId;
  }
  const res = await actionFetch<unknown>(mediaApi.external(id), { method: 'POST', body });
  if (!res.ok) return fail(res, input.album === 'invitation' ? 'invitation' : 'external');
  refresh(id, options);
  return mediaOrFail(res.data);
}

export async function updateMediaCaption(id: string, mediaId: string, caption: string, options: Options = {}): Promise<MediaResult<OwnerMedia>> {
  if (!valid(id, mediaId)) return bad();
  const value = caption.trim().slice(0, MEDIA_LIMITS.caption);
  const res = await actionFetch<unknown>(mediaApi.item(id, mediaId), { method: 'PATCH', body: { caption: value || null } });
  if (!res.ok) return fail(res, 'caption');
  refresh(id, options);
  return mediaOrFail(res.data);
}

/** The album's new order. `ids` must be exactly its ready items, or the API says 400 (the list changed elsewhere). */
export async function reorderMedia(
  id: string,
  input: { album: MediaAlbum; eventId?: string | null; ids: string[] },
  options: Options = {},
): Promise<MediaResult<OwnerMedia[]>> {
  if (!valid(id, input.eventId, ...input.ids) || input.ids.length === 0 || input.ids.length > MEDIA_LIMITS.gallery) return bad();
  const body: Record<string, unknown> = { album: input.album, ids: input.ids };
  if (input.eventId) body.eventId = input.eventId;
  const res = await actionFetch<unknown>(mediaApi.order(id), { method: 'PUT', body });
  if (!res.ok) return fail(res, 'order');
  refresh(id, options);
  return { ok: true, data: normalizeMediaList(res.data) };
}

/** Deletes a photo or link everywhere it's used, and its stored file. Already gone counts as deleted. */
export async function deleteMedia(id: string, mediaId: string, options: Options = {}): Promise<MediaResult> {
  if (!valid(id, mediaId)) return bad();
  const res = await actionFetch<unknown>(mediaApi.item(id, mediaId), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) return fail(res, 'delete');
  refresh(id, options);
  return { ok: true, data: undefined };
}

/** "Check again": a fresh link check (at most once a minute per item). Nothing on the site changes. */
export async function checkMediaLink(id: string, mediaId: string): Promise<MediaResult<OwnerMedia>> {
  if (!valid(id, mediaId)) return bad();
  const res = await actionFetch<unknown>(mediaApi.check(id, mediaId), { method: 'POST', timeoutMs: 15_000 });
  if (!res.ok) return fail(res, 'check');
  return mediaOrFail(res.data);
}

/** Back to the design's own artwork: the cover photo is removed (and its file deleted). Only this one field. */
export async function removeCover(id: string, options: Options = {}): Promise<MediaResult> {
  if (!valid(id)) return bad();
  const res = await actionFetch<unknown>(`/celebrations/${id}`, { method: 'PATCH', body: { cover: null } });
  if (!res.ok) return fail(res, 'cover');
  refresh(id, options);
  return { ok: true, data: undefined };
}

/**
 * An event's invitation: the design's template, or the couple's own pictures, PDF or link. Only this one field, with
 * no expectedVersion, so it never clashes with the event form's other edits; the new version goes back to that form.
 */
export async function setInvitationMode(
  id: string,
  eventId: string,
  mode: InvitationMode,
  options: Options = {},
): Promise<MediaResult<{ version: number | null }>> {
  if (!valid(id, eventId) || (mode !== 'template' && mode !== 'media')) return bad();
  const res = await actionFetch<{ event?: CelebrationEvent }>(`/celebrations/${id}/events/${eventId}`, {
    method: 'PATCH',
    body: { invitation: { mode } },
  });
  if (!res.ok) return fail(res, 'invitation');
  refresh(id, options);
  const version = typeof res.data?.event?.version === 'number' ? res.data.event.version : null;
  return { ok: true, data: { version } };
}
