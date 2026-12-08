'use client';

import Link from 'next/link';
import { useState } from 'react';
import { setPublished } from '@/app/dashboard/actions';
import type { Celebration } from '@/lib/types';
import { CopyButton } from './CopyButton';
import { StatusBadge } from './StatusBadge';
import { SLOW_TEXT, usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

export function StatusCard({ celebration, siteUrl, eventCount }: { celebration: Celebration; siteUrl: string; eventCount: number }) {
  const { pending, slow, run } = usePendingAction();
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const published = celebration.status === 'published';
  const url = `${siteUrl}/${celebration.slug}`;
  const shown = url.replace(/^https?:\/\//, '');

  function toggle() {
    setError(null);
    setDone(null);
    run(async () => {
      const res = await setPublished(celebration.id, !published);
      if (res.ok) setDone(published ? 'Your site is a draft again. The link no longer works for guests.' : 'Published! Share your link.');
      else setError({ code: res.code, message: res.message });
    });
  }

  return (
    <section className="card stack-sm" aria-labelledby="status-title">
      <div className="row-between">
        <h2 id="status-title" className="card-title">
          Your site
        </h2>
        <StatusBadge status={celebration.status} />
      </div>

      <div className={styles.linkBox}>
        <span className={styles.linkText}>{shown}</span>
        <CopyButton text={url} />
        {published ? (
          <a className="btn btn-ghost btn-small" href={url} target="_blank" rel="noopener noreferrer">
            Open<span className="visually-hidden"> your site in a new tab</span> ↗
          </a>
        ) : null}
      </div>

      <p className="hint">
        {published
          ? 'Anyone with the link can see your site. Changes appear within a few minutes.'
          : 'This is a private draft. The link starts working for guests when you publish.'}
      </p>

      {error ? (
        <div className={`alert ${error.code === 'no_events' ? 'alert-warning' : 'alert-error'}`} role="alert">
          <p>{error.message}</p>
          {error.code === 'no_events' ? (
            <p>
              <a href="#events">Add your first event</a>, then publish again.
            </p>
          ) : null}
        </div>
      ) : null}
      {done ? (
        <div className="alert alert-success" role="status">
          {done}
        </div>
      ) : null}

      <div className="row">
        <button
          type="button"
          className={published ? 'btn btn-secondary' : 'btn btn-primary'}
          onClick={toggle}
          disabled={pending}
        >
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          {published ? (pending ? 'Unpublishing…' : 'Unpublish') : pending ? 'Publishing…' : 'Publish'}
        </button>
        <Link className="btn btn-ghost" href={`/dashboard/${celebration.id}/preview`} target="_blank" prefetch={false}>
          Preview<span className="visually-hidden"> your site as guests will see it (opens in a new tab)</span> ↗
        </Link>
        {!published && eventCount === 0 ? <span className="hint">Add at least one event first.</span> : null}
      </div>
      {slow ? (
        <p className="hint" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </section>
  );
}
