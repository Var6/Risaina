'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { IMPORT_LIMITS, importErrorMessage } from '@/lib/guest-import';
import { type GuestAction, type GuestBody, guestErrorMessage, GUEST_PAGE_SIZE } from '@/lib/guests';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import type { ApiResult, CreatedGuestLink, Guest, GuestImportResult, GuestImportRow, GuestPage } from '@/lib/types';

/**
 * Server actions for Dashboard → Guests (stage 3). Next.js checks the Origin of every action request (CSRF),
 * and each one calls the API as the signed-in person through actionFetch. A personal link's token comes back
 * only from createGuestLink and is never stored or logged here.
 */

export type GuestResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; latest?: Guest };

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, action: GuestAction): GuestResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  const details = res.error.details as { guest?: Guest } | undefined;
  return {
    ok: false,
    code: res.error.code,
    message: guestErrorMessage(res.error, res.status, action),
    latest: details && typeof details === 'object' && !Array.isArray(details) ? details.guest : undefined,
  };
}

const badId = <T>(): GuestResult<T> => ({ ok: false, code: 'not_found', message: 'That guest no longer exists. Reload to see the latest list.' });

const valid = (...ids: string[]) => ids.every((id) => OBJECT_ID.test(id));

function refresh(id: string) {
  revalidatePath(`/dashboard/${id}/guests`);
}

export async function listGuests(id: string, options: { q?: string; cursor?: string | null } = {}): Promise<GuestResult<GuestPage>> {
  if (!valid(id)) return badId();
  const params = new URLSearchParams({ limit: String(GUEST_PAGE_SIZE) });
  const q = options.q?.trim().slice(0, 120);
  if (q) params.set('q', q);
  if (options.cursor) params.set('cursor', options.cursor.slice(0, 500));
  const res = await actionFetch<GuestPage>(`/celebrations/${id}/guests?${params.toString()}`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'list');
  return { ok: true, data: res.data };
}

export async function createGuest(id: string, body: GuestBody): Promise<GuestResult<Guest>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<{ guest: Guest }>(`/celebrations/${id}/guests`, { method: 'POST', body });
  if (!res.ok) return fail(res, 'create');
  refresh(id);
  return { ok: true, data: res.data.guest };
}

export async function updateGuest(
  id: string,
  guestId: string,
  patch: Partial<GuestBody>,
  expectedVersion: number,
): Promise<GuestResult<Guest>> {
  if (!valid(id, guestId)) return badId();
  const res = await actionFetch<{ guest: Guest }>(`/celebrations/${id}/guests/${guestId}`, {
    method: 'PATCH',
    body: { ...patch, expectedVersion },
  });
  if (!res.ok) return fail(res, 'update');
  refresh(id);
  return { ok: true, data: res.data.guest };
}

export async function deleteGuest(id: string, guestId: string): Promise<GuestResult> {
  if (!valid(id, guestId)) return badId();
  const res = await actionFetch<undefined>(`/celebrations/${id}/guests/${guestId}`, { method: 'DELETE' });
  // Already gone counts as deleted.
  if (!res.ok && res.status !== 404) return fail(res, 'delete');
  refresh(id);
  return { ok: true, data: undefined };
}

/** Makes (or replaces) the guest's personal link. The URL is shown once, in the browser that asked. */
export async function createGuestLink(id: string, guestId: string): Promise<GuestResult<{ url: string }>> {
  if (!valid(id, guestId)) return badId();
  const res = await actionFetch<CreatedGuestLink>(`/celebrations/${id}/guests/${guestId}/link`, { method: 'POST', body: {} });
  if (!res.ok) return fail(res, 'link');
  refresh(id);
  return { ok: true, data: { url: res.data.url } };
}

/**
 * One batch of a spreadsheet import (stage 5): at most 500 rows. `dryRun` checks without adding anyone, for the
 * preview. Duplicates are skipped and reported by the API, never merged.
 */
export async function importGuests(id: string, rows: GuestImportRow[], dryRun: boolean): Promise<GuestResult<GuestImportResult>> {
  if (!valid(id)) return badId();
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > IMPORT_LIMITS.chunk) {
    return { ok: false, code: 'validation_failed', message: 'Something went wrong preparing the rows. Please try again.' };
  }
  const res = await actionFetch<GuestImportResult>(`/celebrations/${id}/guests/import`, {
    method: 'POST',
    body: { rows, dryRun },
    timeoutMs: 60_000,
  });
  if (!res.ok) {
    if (res.status === 401) redirect('/signin?expired=1');
    return { ok: false, code: res.error.code, message: importErrorMessage(res.error, res.status) };
  }
  if (!dryRun) refresh(id);
  return {
    ok: true,
    data: {
      created: Number(res.data?.created) || 0,
      skipped: Array.isArray(res.data?.skipped) ? res.data.skipped : [],
      duplicates: Array.isArray(res.data?.duplicates) ? res.data.duplicates : [],
    },
  };
}

export async function removeGuestLink(id: string, guestId: string): Promise<GuestResult> {
  if (!valid(id, guestId)) return badId();
  const res = await actionFetch<undefined>(`/celebrations/${id}/guests/${guestId}/link`, { method: 'DELETE' });
  if (!res.ok) return fail(res, 'unlink');
  refresh(id);
  return { ok: true, data: undefined };
}
