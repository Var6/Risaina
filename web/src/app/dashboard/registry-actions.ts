'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  activeReservationsFrom,
  type ItemBody,
  normalizeReservationPage,
  RESERVATION_PAGE_SIZE,
  type RegistryAdminAction,
  registryAdminErrorMessage,
  reservedFrom,
} from '@/lib/registry-admin';
import { REGISTRY_LIMITS } from '@/lib/registry';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import type { ApiResult, RegistryItem, Reservation, ReservationPage } from '@/lib/types';

/**
 * Server actions for Dashboard → Registry (stage 6). Next.js checks each action's Origin (CSRF); each calls the API
 * as the signed-in person (owner or partner) through actionFetch. The public registry's items load live, so
 * nothing here needs to expire a cached public page.
 */

export type RegistryResult<T = undefined> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      message: string;
      /** The item as it is now, after a version_conflict. */
      latest?: RegistryItem;
      /** Active reservations (has_reservations) or units reserved (below_reserved), when the API says. */
      count?: number | null;
    };

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, action: RegistryAdminAction): RegistryResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  const details = res.error.details as { item?: RegistryItem } | undefined;
  const latest = details && typeof details === 'object' && !Array.isArray(details) ? details.item : undefined;
  const count =
    res.error.code === 'has_reservations'
      ? activeReservationsFrom(res.error.details)
      : res.error.code === 'below_reserved'
        ? reservedFrom(res.error.details)
        : undefined;
  return { ok: false, code: res.error.code, message: registryAdminErrorMessage(res.error, res.status, action), latest, count };
}

const badId = <T>(): RegistryResult<T> => ({ ok: false, code: 'not_found', message: 'That no longer exists. Reload to see the latest.' });
const valid = (...ids: string[]) => ids.every((id) => OBJECT_ID.test(id));

function refresh(id: string) {
  revalidatePath(`/dashboard/${id}/registry`);
}

const ITEM_KEYS = ['name', 'description', 'imageUrl', 'productUrl', 'pricePaise', 'quantityRequired', 'status'] as const;

/** Only the fields the API takes, so a stray key never fails a save. */
function itemFields(input: Partial<ItemBody>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of ITEM_KEYS) if (input[key] !== undefined) body[key] = input[key];
  return body;
}

const itemOf = (data: unknown): RegistryItem => ((data as { item?: RegistryItem }).item ?? data) as RegistryItem;

export async function listItems(id: string): Promise<RegistryResult<RegistryItem[]>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<{ items: RegistryItem[] }>(`/celebrations/${id}/registry/items`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'list');
  return { ok: true, data: res.data.items ?? [] };
}

export async function createItem(id: string, body: ItemBody): Promise<RegistryResult<RegistryItem>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<{ item: RegistryItem }>(`/celebrations/${id}/registry/items`, { method: 'POST', body: itemFields(body) });
  if (!res.ok) return fail(res, 'create');
  refresh(id);
  return { ok: true, data: itemOf(res.data) };
}

export async function updateItem(
  id: string,
  itemId: string,
  patch: Partial<ItemBody>,
  expectedVersion: number,
): Promise<RegistryResult<RegistryItem>> {
  if (!valid(id, itemId)) return badId();
  const res = await actionFetch<{ item: RegistryItem }>(`/celebrations/${id}/registry/items/${itemId}`, {
    method: 'PATCH',
    body: { ...itemFields(patch), expectedVersion },
  });
  if (!res.ok) return fail(res, 'update');
  refresh(id);
  return { ok: true, data: itemOf(res.data) };
}

/**
 * Deletes an item. With active reservations the API answers 409 has_reservations; `force` (after the couple
 * confirms) cancels those reservations too.
 */
export async function deleteItem(id: string, itemId: string, force = false): Promise<RegistryResult> {
  if (!valid(id, itemId)) return badId();
  const res = await actionFetch<undefined>(`/celebrations/${id}/registry/items/${itemId}${force ? '?force=true' : ''}`, {
    method: 'DELETE',
  });
  // Already gone counts as deleted.
  if (!res.ok && res.status !== 404) return fail(res, 'delete');
  refresh(id);
  return { ok: true, data: undefined };
}

export async function reorderItems(id: string, itemIds: string[]): Promise<RegistryResult<RegistryItem[] | null>> {
  if (!valid(id, ...itemIds) || itemIds.length > REGISTRY_LIMITS.items) return badId();
  const res = await actionFetch<{ items?: RegistryItem[] }>(`/celebrations/${id}/registry/items/reorder`, {
    method: 'POST',
    body: { itemIds },
  });
  if (!res.ok) return fail(res, 'reorder');
  refresh(id);
  return { ok: true, data: Array.isArray(res.data?.items) ? res.data.items : null };
}

const RESERVATION_STATUSES = new Set(['active', 'cancelled', 'delivered']);

export async function listReservations(
  id: string,
  options: { itemId?: string | null; status?: string | null; cursor?: string | null } = {},
): Promise<RegistryResult<ReservationPage>> {
  if (!valid(id) || (options.itemId && !valid(options.itemId))) return badId();
  const params = new URLSearchParams({ limit: String(RESERVATION_PAGE_SIZE) });
  if (options.itemId) params.set('itemId', options.itemId);
  if (options.status && RESERVATION_STATUSES.has(options.status)) params.set('status', options.status);
  if (options.cursor) params.set('cursor', options.cursor.slice(0, 500));
  const res = await actionFetch<unknown>(`/celebrations/${id}/registry/reservations?${params.toString()}`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'reservations');
  return { ok: true, data: normalizeReservationPage(res.data) };
}

export async function setReservationStatus(
  id: string,
  reservationId: string,
  status: 'delivered' | 'cancelled',
): Promise<RegistryResult<Reservation | null>> {
  if (!valid(id, reservationId) || (status !== 'delivered' && status !== 'cancelled')) return badId();
  const res = await actionFetch<{ reservation?: Reservation }>(`/celebrations/${id}/registry/reservations/${reservationId}`, {
    method: 'PATCH',
    body: { status },
  });
  if (!res.ok) return fail(res, 'reservation');
  refresh(id);
  return { ok: true, data: res.data?.reservation ?? null };
}
