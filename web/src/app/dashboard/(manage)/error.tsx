'use client';

import Link from 'next/link';
import { WAKING_UP } from '@/lib/errors';

export default function DashboardError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card stack-sm" role="alert">
      <h1 className="card-title">Something went wrong</h1>
      <p className="muted">{WAKING_UP}</p>
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
        <Link className="btn btn-ghost" href="/dashboard">
          Your celebrations
        </Link>
      </div>
    </div>
  );
}
