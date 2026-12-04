'use client';

import { useId, useState } from 'react';
import { updateCelebration } from '@/app/dashboard/actions';
import { LIMITS } from '@/lib/events';
import type { Celebration } from '@/lib/types';
import { patchFrom, rebase, type SettingsValues, valuesOf } from './settings-diff';
import { SlugField } from './SlugField';
import { TimeZoneSelect, type ZoneOption } from './TimeZoneSelect';
import { SLOW_TEXT, usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

export function SettingsForm({ celebration, host, zones }: { celebration: Celebration; host: string; zones: ZoneOption[] }) {
  const id = useId();
  const [base, setBase] = useState<Celebration>(celebration);
  const [draft, setDraft] = useState<SettingsValues>(() => valuesOf(celebration));
  const [seenProp, setSeenProp] = useState(celebration);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const { pending, slow, run } = usePendingAction();

  // Newer data from the server (after publishing, or a refresh): adopt it without losing edits.
  if (celebration !== seenProp) {
    setSeenProp(celebration);
    if (celebration.version >= base.version && celebration.updatedAt !== base.updatedAt) {
      setDraft(rebase(draft, valuesOf(base), valuesOf(celebration)));
      setBase(celebration);
    }
  }

  const baseValues = valuesOf(base);
  const patch = patchFrom(draft, baseValues);
  const dirty = Object.keys(patch).length > 0;
  const locked = base.status === 'published';

  function set<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setSaved(false);
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    if (!draft.title.trim() || !draft.a.trim() || !draft.b.trim()) {
      setError({ code: 'validation_failed', message: 'The title and both names are needed.' });
      return;
    }
    if (!dirty) {
      setSaved(true);
      return;
    }
    const body = { ...patch, expectedVersion: base.version };
    if (locked) delete body.slug;
    run(async () => {
      const res = await updateCelebration(base.id, body);
      if (res.ok) {
        setBase(res.data);
        setDraft(valuesOf(res.data));
        setSaved(true);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) {
        const latest = res.latest as Celebration;
        setDraft(rebase(draft, baseValues, valuesOf(latest)));
        setBase(latest);
      }
      setError({ code: res.code, message: res.message });
    });
  }

  function discard() {
    setDraft(valuesOf(base));
    setError(null);
    setSaved(false);
  }

  return (
    <section className="card" aria-labelledby="settings-title">
      <h2 id="settings-title" className="card-title">
        Settings
      </h2>
      <p className="hint" style={{ marginBottom: 20 }}>
        Your names, address and the little details guests will see.
      </p>

      <form className="form" onSubmit={onSubmit} noValidate aria-busy={pending}>
        <div className="field">
          <label className="label" htmlFor={`${id}-title`}>
            Site title
          </label>
          <input
            id={`${id}-title`}
            className="input"
            value={draft.title}
            maxLength={LIMITS.title}
            onChange={(e) => set('title', e.target.value)}
          />
        </div>

        <div className="field-row">
          <div className="field">
            <label className="label" htmlFor={`${id}-a`}>
              First partner
            </label>
            <input id={`${id}-a`} className="input" value={draft.a} maxLength={LIMITS.name} onChange={(e) => set('a', e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-b`}>
              Second partner
            </label>
            <input id={`${id}-b`} className="input" value={draft.b} maxLength={LIMITS.name} onChange={(e) => set('b', e.target.value)} />
          </div>
        </div>

        <SlugField
          id={`${id}-slug`}
          value={draft.slug}
          onChange={(s) => set('slug', s)}
          host={host}
          current={base.slug}
          locked={locked}
          externalError={error?.code === 'slug_taken' || error?.code === 'slug_locked' ? error.message : null}
        />

        <div className="field">
          <label className="label" htmlFor={`${id}-story`}>
            Your story <span className="optional">(optional)</span>
          </label>
          <textarea
            id={`${id}-story`}
            className="textarea"
            value={draft.story}
            maxLength={LIMITS.story}
            onChange={(e) => set('story', e.target.value)}
          />
        </div>

        <TimeZoneSelect
          id={`${id}-tz`}
          value={draft.timeZone}
          onChange={(tz) => set('timeZone', tz)}
          zones={zones}
          hint="Every event's time is shown in this zone. Changing it keeps each event at the same moment, so the clock time guests see changes; check your events after."
        />

        <fieldset className="fieldset">
          <legend>Blessings from afar</legend>
          <label className="check">
            <input type="checkbox" checked={draft.presenceEnabled} onChange={(e) => set('presenceEnabled', e.target.checked)} />
            <span className="check-text">
              <strong>Show a section for guests who can&apos;t be there</strong>
              <span className="hint">A warm note for family and friends joining in spirit.</span>
            </span>
          </label>
          {draft.presenceEnabled ? (
            <div className="field">
              <label className="label" htmlFor={`${id}-presence`}>
                Message <span className="optional">(optional)</span>
              </label>
              <textarea
                id={`${id}-presence`}
                className="textarea"
                style={{ minHeight: 88 }}
                value={draft.presenceMessage}
                maxLength={LIMITS.presenceMessage}
                onChange={(e) => set('presenceMessage', e.target.value)}
                placeholder="Can't make it? Your blessings mean the world to us."
              />
            </div>
          ) : null}
        </fieldset>

        <fieldset className="fieldset">
          <legend>Gifts</legend>
          <p className="hint">
            Saved now; the gift registry and money gifts are coming soon in this dashboard. Nothing shows to guests
            until then.
          </p>
          <label className="check">
            <input type="checkbox" checked={draft.giftsMoney} onChange={(e) => set('giftsMoney', e.target.checked)} />
            <span className="check-text">
              <strong>Money gifts</strong>
              <span className="hint">Guests pay you directly by UPI. Risaina never handles money.</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.giftsPhysical} onChange={(e) => set('giftsPhysical', e.target.checked)} />
            <span className="check-text">
              <strong>Gift registry</strong>
              <span className="hint">A list of gifts guests can reserve, so nothing arrives twice.</span>
            </span>
          </label>
        </fieldset>

        <fieldset className="fieldset">
          <legend>Guests</legend>
          <label className="check">
            <input type="checkbox" checked={draft.personalLinks} onChange={(e) => set('personalLinks', e.target.checked)} />
            <span className="check-text">
              <strong>Personal invitation links</strong>
              <span className="hint">
                A private link for each guest or family, with their name filled in. Your public link always works
                too. Guest lists arrive in a later update.
              </span>
            </span>
          </label>
        </fieldset>

        {error && error.code !== 'slug_taken' && error.code !== 'slug_locked' ? (
          <div className={`alert ${error.code === 'version_conflict' ? 'alert-warning' : 'alert-error'}`} role="alert">
            <p>{error.message}</p>
            {error.code === 'version_conflict' ? (
              <p>
                <button type="button" className="btn btn-secondary btn-small" onClick={discard}>
                  Discard my edits
                </button>
              </p>
            ) : null}
          </div>
        ) : null}
        {saved ? (
          <div className="alert alert-success" role="status">
            {dirty ? 'Saved.' : 'All changes saved.'}
          </div>
        ) : null}

        <div className={`${styles.formActions} ${styles.sticky}`}>
          <button className="btn btn-primary" type="submit" disabled={pending || !dirty}>
            {pending ? <span className="spinner" aria-hidden="true" /> : null}
            {pending ? 'Saving…' : 'Save changes'}
          </button>
          {dirty && !pending ? (
            <button type="button" className="btn btn-ghost" onClick={discard}>
              Discard
            </button>
          ) : null}
          {slow ? (
            <span className="hint" role="status">
              {SLOW_TEXT}
            </span>
          ) : null}
        </div>
      </form>
    </section>
  );
}
