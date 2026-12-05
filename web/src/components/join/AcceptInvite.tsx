'use client';

import Link from 'next/link';
import { useState } from 'react';
import { acceptPartnerInvite } from '@/app/join/actions';
import type { AcceptProblem } from '@/lib/join';
import { SLOW_TEXT, usePendingAction } from '../dashboard/usePendingAction';

/** The "Accept" button on /join/{code} for a signed-in, unpaired person. Success redirects to the dashboard. */
export function AcceptInvite({ code, inviterName }: { code: string; inviterName: string }) {
  const { pending, slow, run } = usePendingAction();
  const [problem, setProblem] = useState<{ kind: AcceptProblem; message: string } | null>(null);

  function accept() {
    setProblem(null);
    run(async () => {
      const res = await acceptPartnerInvite(code, inviterName);
      // On success the action redirects, so only failures come back here.
      if (res && !res.ok) setProblem({ kind: res.problem, message: res.message });
    });
  }

  // Situations where trying again can't help: no button, just the way forward.
  const final = problem && ['own_invite', 'already_paired', 'inviter_paired', 'expired', 'used'].includes(problem.kind);

  return (
    <div className="stack-sm">
      {problem ? (
        <div className={`alert ${final ? 'alert-warning' : 'alert-error'}`} role="alert">
          {problem.message}
        </div>
      ) : null}
      {final ? (
        <Link className="btn btn-secondary btn-block" href="/dashboard">
          Go to your dashboard
        </Link>
      ) : (
        <button type="button" className="btn btn-primary btn-block" onClick={accept} disabled={pending}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {pending ? 'Accepting…' : problem ? 'Try again' : 'Accept'}
        </button>
      )}
      {slow ? (
        <p className="hint center" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </div>
  );
}
