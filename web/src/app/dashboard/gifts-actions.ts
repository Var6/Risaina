'use server';

import { revalidatePath, updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { GIFT_LIMITS } from '@/lib/gifts';
import {
  type GiftsAdminAction,
  giftsAdminErrorMessage,
  giftsApi,
  type GoalBody,
  goalFrom,
  goalsFrom,
  normalizeGiftSummary,
  normalizePledgePage,
  type PledgeDecision,
  pledgeQuery,
  upiFrom,
} from '@/lib/gifts-admin';
import { publicTag } from '@/lib/public-tag';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { isValidSlug } from '@/lib/slug';
import type { ApiResult, Celebration, GiftGoal, GiftSummary, Pledge, PledgePage, UpiSettings } from '@/lib/types';

/**
 * Server actions for Dashboard → Money gifts (stages 7–8). Next.js checks each action's Origin (CSRF); each calls the
 * API as the signed-in person (owner or partner) through actionFetch. Nothing here moves money: the couple's UPI
 * settings tell guests where to pay, and the couple marks each guest's record received or not.
 */

export type GiftsResult<T = undefined> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      message: string;
      /** The goal as it is now, after a version_conflict. */
      latest?: GiftGoal;
    };

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, action: GiftsAdminAction): GiftsResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  const details = res.error.details as { goal?: GiftGoal } | undefined;
  const latest = details && typeof details === 'object' && !Array.isArray(details) ? details.goal : undefined;
  return { ok: false, code: res.error.code, message: giftsAdminErrorMessage(res.error, res.status, action), latest };
}

const badId = <T>(): GiftsResult<T> => ({ ok: false, code: 'not_found', message: 'That no longer exists. Reload to see the latest.' });
const valid = (...ids: string[]) => ids.every((id) => OBJECT_ID.test(id));

function refresh(id: string) {
  revalidatePath(`/dashboard/${id}/gifts`);
}

/** The site's own pages show the "Send a gift" link only while money gifts are on: expire their cached copies. */
function refreshPublic(id: string, slug: string | null | undefined) {
  revalidatePath('/dashboard', 'layout');
  if (slug && isValidSlug(slug)) {
    updateTag(publicTag(slug));
    // The layout covers the site, its event pages and /{slug}/gifts.
    revalidatePath(`/${slug}`, 'layout');
  }
}

// --- the switch and the UPI settings ----------------------------------------------------------------

/** Money gifts on or off. Only this one field, so a partner's other edits never block it. 409 upi_missing explains itself. */
export async function setMoneyGifts(id: string, on: boolean): Promise<GiftsResult<Celebration>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<{ celebration: Celebration }>(`/celebrations/${id}`, { method: 'PATCH', body: { gifts: { money: on } } });
  if (!res.ok) return fail(res, 'toggle');
  refreshPublic(id, res.data.celebration.slug);
  return { ok: true, data: res.data.celebration };
}

/** The UPI ID and payee name (`upi` merges on the server, like `gifts`). */
export async function saveUpiSettings(
  id: string,
  upi: { upiId?: string | null; payeeName?: string | null },
): Promise<GiftsResult<Celebration>> {
  if (!valid(id)) return badId();
  const body: Record<string, string | null> = {};
  if (upi.upiId !== undefined) body.upiId = upi.upiId ? upi.upiId.slice(0, 330) : null;
  if (upi.payeeName !== undefined) body.payeeName = upi.payeeName ? upi.payeeName.slice(0, GIFT_LIMITS.payeeName) : null;
  const res = await actionFetch<{ celebration: Celebration }>(`/celebrations/${id}`, { method: 'PATCH', body: { upi: body } });
  if (!res.ok) return fail(res, 'upi');
  refreshPublic(id, res.data.celebration.slug);
  return { ok: true, data: res.data.celebration };
}

/** Removes the uploaded QR picture. */
export async function removeUpiQr(id: string, slug: string): Promise<GiftsResult<UpiSettings | null>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<unknown>(giftsApi.qr(id), { method: 'DELETE' });
  // Already gone counts as removed.
  if (!res.ok && res.status !== 404) return fail(res, 'qr');
  refreshPublic(id, slug);
  return { ok: true, data: res.ok ? upiFrom(res.data) : null };
}

// --- goals ------------------------------------------------------------------------------------------

const GOAL_KEYS = ['title', 'description', 'imageUrl', 'targetPaise', 'progressDisplay', 'status'] as const;

function goalFields(input: Partial<GoalBody>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const key of GOAL_KEYS) if (input[key] !== undefined) body[key] = input[key];
  return body;
}

/** The goals, fresh (stage 10: after a picture upload, which may move a goal's version on). */
export async function listGoals(id: string): Promise<GiftsResult<GiftGoal[]>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<unknown>(giftsApi.goals(id));
  if (!res.ok) return fail(res, 'goals');
  return { ok: true, data: goalsFrom(res.data) };
}

export async function createGoal(id: string, body: GoalBody): Promise<GiftsResult<GiftGoal>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<unknown>(giftsApi.goals(id), { method: 'POST', body: goalFields(body) });
  if (!res.ok) return fail(res, 'create');
  refresh(id);
  return { ok: true, data: goalFrom(res.data) };
}

export async function updateGoal(id: string, goalId: string, patch: Partial<GoalBody>, expectedVersion: number): Promise<GiftsResult<GiftGoal>> {
  if (!valid(id, goalId)) return badId();
  const res = await actionFetch<unknown>(giftsApi.goal(id, goalId), { method: 'PATCH', body: { ...goalFields(patch), expectedVersion } });
  if (!res.ok) return fail(res, 'update');
  refresh(id);
  return { ok: true, data: goalFrom(res.data) };
}

/** Deletes a goal. With pledges the API answers 409 has_pledges: the couple closes or hides it instead. */
export async function deleteGoal(id: string, goalId: string): Promise<GiftsResult> {
  if (!valid(id, goalId)) return badId();
  const res = await actionFetch<undefined>(giftsApi.goal(id, goalId), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) return fail(res, 'delete');
  refresh(id);
  return { ok: true, data: undefined };
}

export async function reorderGoals(id: string, goalIds: string[]): Promise<GiftsResult<GiftGoal[] | null>> {
  if (!valid(id, ...goalIds) || goalIds.length > GIFT_LIMITS.goals) return badId();
  const res = await actionFetch<unknown>(giftsApi.reorder(id), { method: 'POST', body: { goalIds } });
  if (!res.ok) return fail(res, 'reorder');
  refresh(id);
  const goals = goalsFrom(res.data);
  return { ok: true, data: goals.length > 0 ? goals : null };
}

// --- pledges and totals -----------------------------------------------------------------------------

export async function listPledges(
  id: string,
  options: { status?: string | null; goalId?: string | null; cursor?: string | null } = {},
): Promise<GiftsResult<PledgePage>> {
  if (!valid(id) || (options.goalId && options.goalId !== 'general' && !valid(options.goalId))) return badId();
  const res = await actionFetch<unknown>(`${giftsApi.pledges(id)}?${pledgeQuery(options)}`, { timeoutMs: 60_000 });
  if (!res.ok) return fail(res, 'pledges');
  return { ok: true, data: normalizePledgePage(res.data) };
}

/** The couple's decision on one pledge. The only way a pledge ever becomes "received". */
export async function setPledgeStatus(
  id: string,
  pledgeId: string,
  status: PledgeDecision,
  expectedVersion?: number,
): Promise<GiftsResult<Pledge | null>> {
  if (!valid(id, pledgeId) || !['received', 'rejected', 'pending'].includes(status)) return badId();
  const body: Record<string, unknown> = { status };
  if (typeof expectedVersion === 'number' && Number.isInteger(expectedVersion)) body.expectedVersion = expectedVersion;
  const res = await actionFetch<{ pledge?: Pledge }>(giftsApi.pledge(id, pledgeId), { method: 'PATCH', body });
  if (!res.ok) return fail(res, 'pledge');
  refresh(id);
  return { ok: true, data: res.data?.pledge ?? null };
}

export async function getGiftSummary(id: string): Promise<GiftsResult<GiftSummary | null>> {
  if (!valid(id)) return badId();
  const res = await actionFetch<unknown>(giftsApi.summary(id));
  if (!res.ok) return fail(res, 'summary');
  return { ok: true, data: normalizeGiftSummary(res.data) };
}
