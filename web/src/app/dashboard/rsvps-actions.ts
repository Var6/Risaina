'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  type AnswerBody,
  normalizeStats,
  RSVP_PAGE_SIZE,
  type RsvpAdminAction,
  rsvpAdminErrorMessage,
  type StatusFilter,
} from '@/lib/rsvp-admin';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import type { ApiResult, Rsvp, RsvpEventStats, RsvpPage } from '@/lib/types';

/**
 * Server actions for Dashboard → RSVPs (stage 5). Next.js checks each action's Origin (CSRF); each calls the API
 * as the signed-in person (owner or partner) through actionFetch.
 */

export type RsvpResult<T = undefined> = { ok: true; data: T } | { ok: false; code: string; message: string };

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, action: RsvpAdminAction): RsvpResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  return { ok: false, code: res.error.code, message: rsvpAdminErrorMessage(res.error, res.status, action) };
}

const badId = <T>(): RsvpResult<T> => ({ ok: false, code: 'not_found', message: 'That no longer exists. Reload to see the latest.' });
const valid = (...ids: string[]) => ids.every((id) => OBJECT_ID.test(id));
const STATUSES = new Set(['attending', 'declined', 'maybe']);

function refresh(id: string) {
  revalidatePath(`/dashboard/${id}/rsvps`);
}

function listQuery(options: { eventId?: string | null; status?: StatusFilter; cursor?: string | null; limit?: number }): string {
  const params = new URLSearchParams({ limit: String(options.limit ?? RSVP_PAGE_SIZE) });
  if (options.eventId && OBJECT_ID.test(options.eventId)) params.set('eventId', options.eventId);
  if (options.status && STATUSES.has(options.status)) params.set('status', options.status);
  if (options.cursor) params.set('cursor', options.cursor.slice(0, 500));
  return params.toString();
}

export async function listRsvps(
  id: string,
  options: { eventId?: string | null; status?: StatusFilter; cursor?: string | null } = {},
): Promise<RsvpResult<RsvpPage>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<RsvpPage>(`/celebrations/${id}/rsvps?${listQuery(options)}`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'list');
  return { ok: true, data: { items: res.data.items ?? [], nextCursor: res.data.nextCursor ?? null } };
}

export async function getStats(id: string): Promise<RsvpResult<RsvpEventStats[]>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<unknown>(`/celebrations/${id}/rsvps/stats`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'list');
  return { ok: true, data: normalizeStats(res.data) };
}

/**
 * The ids of guests who replied (to one event, or to any), for the "No reply yet" list. Pages through the
 * replies; a guest list has at most 2,000 guests, so this stays a handful of calls.
 */
export async function answeredGuestIds(id: string, eventId: string | null): Promise<RsvpResult<string[]>> {
  if (!valid(id) || (eventId !== null && !valid(eventId))) return badId();
  const ids = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 200; page++) {
    const res: ApiResult<RsvpPage> = await actionFetch<RsvpPage>(
      `/celebrations/${id}/rsvps?${listQuery({ eventId, cursor, limit: 100 })}`,
      { timeoutMs: 60_000 },
    );
    if (!res.ok) return fail(res, 'list');
    for (const item of res.data.items ?? []) ids.add(item.guest?.id ?? item.rsvp.guestId);
    cursor = res.data.nextCursor ?? null;
    if (!cursor) break;
  }
  return { ok: true, data: [...ids] };
}

/** The couple records an answer they got by phone or in person (PUT, so a second call updates it). */
export async function recordAnswer(id: string, guestId: string, eventId: string, body: AnswerBody): Promise<RsvpResult<Rsvp>> {
  if (!valid(id, guestId, eventId)) return badId();
  const res = await actionFetch<{ rsvp: Rsvp } | Rsvp>(`/celebrations/${id}/guests/${guestId}/rsvps/${eventId}`, {
    method: 'PUT',
    body,
  });
  if (!res.ok) return fail(res, 'record');
  refresh(id);
  const data = res.data as { rsvp?: Rsvp } & Partial<Rsvp>;
  return { ok: true, data: (data.rsvp ?? data) as Rsvp };
}

export async function deleteRsvp(id: string, rsvpId: string): Promise<RsvpResult> {
  if (!valid(id, rsvpId)) return badId();
  const res = await actionFetch<undefined>(`/celebrations/${id}/rsvps/${rsvpId}`, { method: 'DELETE' });
  // Already gone counts as deleted.
  if (!res.ok && res.status !== 404) return fail(res, 'delete');
  refresh(id);
  return { ok: true, data: undefined };
}
