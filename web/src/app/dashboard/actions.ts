'use server';

import { revalidatePath, updateTag } from 'next/cache';
import { publicTag } from '@/lib/public-tag';
import { redirect } from 'next/navigation';
import { type ErrorContext, friendlyError } from '@/lib/errors';
import { actionFetch } from '@/lib/server/api';
import { OBJECT_ID } from '@/lib/server/data';
import { isValidSlug, SLUG_PROBLEM_TEXT, slugProblem } from '@/lib/slug';
import { canonicalTimeZone } from '@/lib/time';
import type { ApiResult, Celebration, CelebrationEvent, CreatedInvitation } from '@/lib/types';
import { DESIGN_INVALID_TEXT, designProblem } from '@/lib/design';

/**
 * Server actions for the dashboard. Next.js checks the Origin of every action request (CSRF), and each
 * action calls the API as the signed-in person through actionFetch, which refreshes the session once if
 * needed and stores the new cookies.
 */

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; suggestion?: string; latest?: unknown };

function fail<T>(res: Extract<ApiResult<unknown>, { ok: false }>, context: ErrorContext): ActionResult<T> {
  if (res.status === 401) redirect('/signin?expired=1');
  const details = res.error.details as { suggestion?: unknown; celebration?: unknown; event?: unknown } | undefined;
  return {
    ok: false,
    code: res.error.code,
    message: friendlyError(res.error, res.status, context),
    suggestion: typeof details?.suggestion === 'string' ? details.suggestion : undefined,
    latest: details?.celebration ?? details?.event,
  };
}

function badInput<T>(message: string): ActionResult<T> {
  return { ok: false, code: 'validation_failed', message };
}

/**
 * Re-renders the dashboard, and expires the public pages at once when we know the slug: updateTag drops the
 * cached API answer (tagged in lib/public.ts) so the next guest gets fresh data instead of a stale copy.
 */
function refresh(slug?: string | null) {
  revalidatePath('/dashboard', 'layout');
  if (slug && isValidSlug(slug)) {
    updateTag(publicTag(slug));
    revalidatePath(`/${slug}`, 'layout');
  }
}

function validId(...ids: string[]): boolean {
  return ids.every((id) => OBJECT_ID.test(id));
}

// --- celebrations ---------------------------------------------------------------------------------

export async function checkSlug(slug: string): Promise<ActionResult<{ available: boolean; suggestion?: string }>> {
  const problem = slugProblem(slug);
  if (problem) return { ok: true, data: { available: false } };
  const res = await actionFetch<{ available: boolean; suggestion?: string }>(
    `/celebrations/slug-available?slug=${encodeURIComponent(slug)}`,
    { timeoutMs: 20_000 },
  );
  if (!res.ok) return fail(res, 'celebration');
  return { ok: true, data: res.data };
}

export interface CreateCelebrationInput {
  title: string;
  partnerNames: { a: string; b: string };
  slug?: string;
  timeZone?: string;
  story?: string | null;
}

export async function createCelebration(input: CreateCelebrationInput): Promise<ActionResult> {
  const slug = input.slug?.trim().toLowerCase() || undefined;
  if (slug) {
    const problem = slugProblem(slug);
    if (problem) return badInput(SLUG_PROBLEM_TEXT[problem]);
  }
  const body: Record<string, unknown> = {
    title: input.title.trim(),
    partnerNames: { a: input.partnerNames.a.trim(), b: input.partnerNames.b.trim() },
  };
  if (slug) body.slug = slug;
  if (input.timeZone) body.timeZone = canonicalTimeZone(input.timeZone);
  if (input.story?.trim()) body.story = input.story.trim();

  const res = await actionFetch<{ celebration: Celebration }>('/celebrations', { method: 'POST', body });
  if (!res.ok) return fail(res, 'celebration');
  refresh();
  redirect(`/dashboard/${res.data.celebration.id}?created=1`);
}

/** Any of the PATCH fields; partnerNames, presence and gifts merge on the server. */
export interface UpdateCelebrationInput {
  title?: string;
  partnerNames?: { a?: string; b?: string };
  slug?: string;
  story?: string | null;
  personalLinks?: boolean;
  presence?: { enabled?: boolean; message?: string | null };
  gifts?: { money?: boolean; physical?: boolean };
  timeZone?: string;
  expectedVersion?: number;
}

export async function updateCelebration(id: string, input: UpdateCelebrationInput): Promise<ActionResult<Celebration>> {
  if (!validId(id)) return badInput('That celebration doesn’t exist.');
  // Only the fields this form edits: the API rejects unknown fields.
  const keys = ['title', 'partnerNames', 'slug', 'story', 'personalLinks', 'presence', 'gifts', 'timeZone', 'expectedVersion'] as const;
  const body: Record<string, unknown> = {};
  for (const key of keys) if (input[key] !== undefined) body[key] = input[key];
  if (typeof body.timeZone === 'string') body.timeZone = canonicalTimeZone(body.timeZone);
  if (typeof body.slug === 'string') {
    body.slug = body.slug.trim().toLowerCase();
    const problem = slugProblem(body.slug as string);
    if (problem) return badInput(SLUG_PROBLEM_TEXT[problem]);
  }
  const res = await actionFetch<{ celebration: Celebration }>(`/celebrations/${id}`, { method: 'PATCH', body });
  if (!res.ok) return fail(res, 'celebration');
  refresh(res.data.celebration.slug);
  return { ok: true, data: res.data.celebration };
}

/** Dashboard → Design: the template and its settings (replaced whole), always with expectedVersion. */
export interface UpdateDesignInput {
  templateId: string;
  templateSettings: Record<string, unknown>;
  expectedVersion: number;
}

export async function updateDesign(id: string, input: UpdateDesignInput): Promise<ActionResult<Celebration>> {
  if (!validId(id)) return badInput('That celebration doesn’t exist.');
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) return badInput(DESIGN_INVALID_TEXT);
  if (designProblem(input.templateId, input.templateSettings)) return badInput(DESIGN_INVALID_TEXT);
  const res = await actionFetch<{ celebration: Celebration }>(`/celebrations/${id}`, {
    method: 'PATCH',
    body: { templateId: input.templateId, templateSettings: input.templateSettings, expectedVersion: input.expectedVersion },
  });
  if (!res.ok) return fail(res, 'design');
  refresh(res.data.celebration.slug);
  return { ok: true, data: res.data.celebration };
}

export async function setPublished(id: string, publish: boolean): Promise<ActionResult<Celebration>> {
  if (!validId(id)) return badInput('That celebration doesn’t exist.');
  const res = await actionFetch<{ celebration: Celebration }>(`/celebrations/${id}/${publish ? 'publish' : 'unpublish'}`, {
    method: 'POST',
  });
  if (!res.ok) return fail(res, 'publish');
  refresh(res.data.celebration.slug);
  return { ok: true, data: res.data.celebration };
}

export async function deleteCelebration(id: string, slug: string, confirmation: string): Promise<ActionResult> {
  if (!validId(id)) return badInput('That celebration doesn’t exist.');
  if (confirmation.trim().toLowerCase() !== slug.toLowerCase()) {
    return badInput('Type the web address exactly to confirm.');
  }
  const res = await actionFetch<undefined>(`/celebrations/${id}`, { method: 'DELETE' });
  if (!res.ok) return fail(res, 'delete');
  refresh(slug);
  redirect('/dashboard?deleted=1');
}

// --- events ---------------------------------------------------------------------------------------

export interface EventInput {
  kind: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  description: string | null;
  venue: { name: string | null; address: string | null; mapUrl: string | null };
  schedule: Array<{ time: string; title: string; note: string | null }>;
  dressCode: string | null;
  rsvpOpen: boolean;
  rsvpDeadline: string | null;
  expectedVersion?: number;
}

export async function createEvent(id: string, slug: string, input: EventInput): Promise<ActionResult> {
  if (!validId(id)) return badInput('That celebration doesn’t exist.');
  const body: Record<string, unknown> = { ...input };
  delete body.expectedVersion;
  const res = await actionFetch<{ event: CelebrationEvent }>(`/celebrations/${id}/events`, { method: 'POST', body });
  if (!res.ok) return fail(res, 'event');
  refresh(slug);
  redirect(`/dashboard/${id}?saved=event#events`);
}

export async function updateEvent(id: string, eventId: string, slug: string, input: EventInput): Promise<ActionResult> {
  if (!validId(id, eventId)) return badInput('That event doesn’t exist.');
  const res = await actionFetch<{ event: CelebrationEvent }>(`/celebrations/${id}/events/${eventId}`, {
    method: 'PATCH',
    body: input,
  });
  if (!res.ok) return fail(res, 'event');
  refresh(slug);
  redirect(`/dashboard/${id}?saved=event#events`);
}

export async function deleteEvent(id: string, eventId: string, slug: string): Promise<ActionResult> {
  if (!validId(id, eventId)) return badInput('That event doesn’t exist.');
  const res = await actionFetch<undefined>(`/celebrations/${id}/events/${eventId}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) return fail(res, 'event');
  refresh(slug);
  return { ok: true, data: undefined };
}

export async function reorderEvents(id: string, slug: string, ids: string[]): Promise<ActionResult<CelebrationEvent[]>> {
  if (!validId(id, ...ids)) return badInput('Those events don’t exist.');
  const res = await actionFetch<{ events: CelebrationEvent[] }>(`/celebrations/${id}/events/order`, {
    method: 'PUT',
    body: { ids },
  });
  if (!res.ok) return fail(res, 'event');
  refresh(slug);
  return { ok: true, data: res.data.events };
}

// --- partner invites (stage 2) ----------------------------------------------------------------------

/** Makes a new invite link (the API revokes any older open one). This is the only time the code is shown. */
export async function createPartnerInvite(): Promise<ActionResult<CreatedInvitation>> {
  const res = await actionFetch<{ invitation: CreatedInvitation }>('/invitations', { method: 'POST', body: {} });
  if (!res.ok) {
    if (res.error.code === 'already_paired') {
      revalidatePath('/dashboard', 'layout');
      return { ok: false, code: res.error.code, message: 'You’re already paired with a partner. Reload the page to see them.' };
    }
    if (res.error.code === 'rate_limited') {
      return { ok: false, code: res.error.code, message: 'You’ve made a lot of invite links. Please wait an hour and try again.' };
    }
    return fail(res, 'general');
  }
  revalidatePath('/dashboard', 'layout');
  return { ok: true, data: res.data.invitation };
}

export async function cancelPartnerInvite(id: string): Promise<ActionResult> {
  if (!validId(id)) return badInput('That invite doesn’t exist.');
  const res = await actionFetch<undefined>(`/invitations/${id}`, { method: 'DELETE' });
  // Already gone counts as cancelled.
  if (!res.ok && res.status !== 404) return fail(res, 'general');
  revalidatePath('/dashboard', 'layout');
  return { ok: true, data: undefined };
}
