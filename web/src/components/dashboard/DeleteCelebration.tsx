'use client';

import { useId, useState } from 'react';
import { deleteCelebration } from '@/app/dashboard/actions';
import { usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

/** Owner only. Asks for the web address to be typed before deleting for good. */
export function DeleteCelebration({ id, slug, title }: { id: string; slug: string; title: string }) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { pending, run } = usePendingAction();
  const matches = typed.trim().toLowerCase() === slug;

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!matches) return;
    setError(null);
    run(async () => {
      const res = await deleteCelebration(id, slug, typed);
      // Success redirects to the dashboard.
      if (res && !res.ok) setError(res.message);
    });
  }

  return (
    <section className={`card stack-sm ${styles.danger}`} aria-labelledby="delete-title">
      <h2 id="delete-title" className="card-title">
        Delete celebration
      </h2>
      <p className="hint">
        Deletes &ldquo;{title}&rdquo; and all its events for good. The link stops working. This can&apos;t be undone.
      </p>
      {!open ? (
        <div>
          <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
            Delete…
          </button>
        </div>
      ) : (
        <form className="form" onSubmit={onSubmit}>
          <div className="field">
            <label className="label" htmlFor={fieldId}>
              Type <strong>{slug}</strong> to confirm
            </label>
            <input
              id={fieldId}
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
          {error ? (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          ) : null}
          <div className="row">
            <button type="submit" className="btn btn-danger" disabled={!matches || pending}>
              {pending ? <span className="spinner" aria-hidden="true" /> : null}
              {pending ? 'Deleting…' : 'Delete for good'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setOpen(false);
                setTyped('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
