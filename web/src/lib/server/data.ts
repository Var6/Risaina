import 'server-only';
import { cache } from 'react';
import type { ApiResult, Celebration, CelebrationEvent, CurrentInvitation, MeResponse } from '../types';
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

/** The open partner invite, without its code (the API shows a code only once, when it is made). */
export const getCurrentInvitation = cache(
  (): Promise<ApiResult<{ invitation: CurrentInvitation | null }>> =>
    apiFetch<{ invitation: CurrentInvitation | null }>('/invitations/current'),
);
