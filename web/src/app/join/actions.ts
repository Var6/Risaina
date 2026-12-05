'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { type AcceptProblem, acceptProblem, acceptProblemMessage, isJoinCode, joinPath, normaliseJoinCode } from '@/lib/join';
import { actionFetch } from '@/lib/server/api';

export type AcceptResult = { ok: false; problem: AcceptProblem; message: string };

/**
 * Accepts a partner invite as the signed-in person (POST /invitations/accept). Next.js checks the Origin of
 * every server action (CSRF). On success the person lands on the dashboard, which says who they paired with.
 */
export async function acceptPartnerInvite(rawCode: string, inviterName: string | null): Promise<AcceptResult> {
  const code = normaliseJoinCode(rawCode);
  if (!isJoinCode(code)) return { ok: false, problem: 'expired', message: acceptProblemMessage('expired') };

  const res = await actionFetch<{ partner: { displayName: string } }>('/invitations/accept', {
    method: 'POST',
    body: { code },
  });
  if (!res.ok) {
    const problem = acceptProblem(res.error, res.status);
    if (problem === 'signed_out') redirect(`/signin?expired=1&next=${encodeURIComponent(joinPath(code))}`);
    return { ok: false, problem, message: acceptProblemMessage(problem, inviterName) };
  }
  revalidatePath('/dashboard', 'layout');
  redirect('/dashboard?paired=1');
}
