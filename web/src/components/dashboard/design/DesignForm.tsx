'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { updateDesign } from '@/app/dashboard/actions';
import {
  type DesignValues,
  designOf,
  isDesignDirty,
  rebaseDesign,
  setSetting,
  setTemplate,
  shownSettings,
} from '@/lib/design';
import type { InvitationView } from '@/lib/invitation';
import { withDesign } from '@/lib/preview';
import type { Celebration } from '@/lib/types';
import { Invitation } from '@/templates';
import { getManifest, resolveSettings, selectableTemplates } from '@/templates/registry';
import type { DesignControl } from '@/templates/types';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import styles from './design.module.css';
import dash from '@/app/dashboard/dashboard.module.css';

/**
 * Dashboard → Design (stage 4): pick the template and its settings, see them live on the real invitation, save
 * with expectedVersion. The live preview renders the same template component the public pages use.
 */
export function DesignForm({ celebration, view }: { celebration: Celebration; view: InvitationView }) {
  const id = useId();
  const [base, setBase] = useState<Celebration>(celebration);
  const [draft, setDraft] = useState<DesignValues>(() => designOf(celebration));
  const [seenProp, setSeenProp] = useState(celebration);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const { pending, slow, run } = usePendingAction();

  // Newer data from the server (a refresh after saving elsewhere): adopt it without losing edits.
  if (celebration !== seenProp) {
    setSeenProp(celebration);
    if (celebration.version >= base.version && celebration.updatedAt !== base.updatedAt) {
      setDraft(rebaseDesign(draft, designOf(base), designOf(celebration)));
      setBase(celebration);
    }
  }

  const baseValues = designOf(base);
  const dirty = isDesignDirty(draft, baseValues);
  const shown = shownSettings(draft);
  const manifest = getManifest(draft.templateId);
  const templates = selectableTemplates();
  const previewView = useMemo(
    () => withDesign(view, draft.templateId, draft.settings, resolveSettings),
    [view, draft.templateId, draft.settings],
  );

  function change(next: DesignValues) {
    setDraft(next);
    setSaved(false);
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    if (!dirty) {
      setSaved(true);
      return;
    }
    run(async () => {
      const res = await updateDesign(base.id, {
        templateId: draft.templateId,
        templateSettings: draft.settings,
        expectedVersion: base.version,
      });
      if (res.ok) {
        setBase(res.data);
        setDraft(designOf(res.data));
        setSaved(true);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) {
        const latest = res.latest as Celebration;
        setDraft(rebaseDesign(draft, baseValues, designOf(latest)));
        setBase(latest);
      }
      setError({ code: res.code, message: res.message });
    });
  }

  function discard() {
    setDraft(designOf(base));
    setError(null);
    setSaved(false);
  }

  return (
    <div className={styles.layout}>
      <section className="card" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className="card-title">
          Design
        </h2>
        <p className="hint" style={{ marginBottom: 20 }}>
          Choose how your invitation looks. Changes show in the preview straight away; guests see them once you save.
        </p>

        <form className="form" onSubmit={onSubmit} noValidate aria-busy={pending}>
          <fieldset className="fieldset">
            <legend>Template</legend>
            <div className={styles.templates}>
              {templates.map((t) => (
                <label key={t.id} className={styles.templateCard}>
                  <input
                    type="radio"
                    name={`${id}-template`}
                    value={t.id}
                    checked={draft.templateId === t.id}
                    onChange={() => change(setTemplate(draft, t.id))}
                  />
                  <span>
                    <strong>{t.name}</strong>
                    <span className="hint">{t.description}</span>
                    {t.tier === 'free' ? <span className={styles.badge}>Free</span> : null}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {manifest.controls.map((control) => (
            <Control
              key={`${manifest.id}-${control.key}`}
              id={`${id}-${control.key}`}
              control={control}
              value={shown[control.key]}
              onChange={(value) => change(setSetting(draft, control.key, value))}
            />
          ))}

          {error ? (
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
              {base.status === 'published' ? 'Design saved. Guests see it now.' : 'Design saved. Guests will see it once you publish.'}
            </div>
          ) : null}

          <div className={`${dash.formActions} ${dash.sticky}`}>
            <button className="btn btn-primary" type="submit" disabled={pending || !dirty}>
              {pending ? <span className="spinner" aria-hidden="true" /> : null}
              {pending ? 'Saving…' : 'Save design'}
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

      <section className={styles.previewCol} aria-labelledby={`${id}-preview`}>
        <div className={styles.previewHead}>
          <h2 id={`${id}-preview`} className="card-title">
            Live preview
          </h2>
          <Link className="btn btn-secondary btn-small" href={`/dashboard/${base.id}/preview`} target="_blank" prefetch={false}>
            Open full preview<span className="visually-hidden"> (opens in a new tab)</span> ↗
          </Link>
        </div>
        {dirty ? <p className="hint">Showing your unsaved changes.</p> : null}
        {/* Scrollable with the keyboard; the invitation inside is a picture of the page, not a second page to use. */}
        <div className={styles.frame} tabIndex={0} role="region" aria-label="Live preview of your invitation">
          <div inert>
            <Invitation view={previewView} embedded />
          </div>
        </div>
      </section>
    </div>
  );
}

function Control({
  id,
  control,
  value,
  onChange,
}: {
  id: string;
  control: DesignControl;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const hint = control.hint ? <p className="hint">{control.hint}</p> : null;
  if (control.kind === 'switch') {
    return (
      <label className={styles.switch}>
        <span className="check-text">
          <strong>{control.label}</strong>
          {control.hint ? <span className="hint">{control.hint}</span> : null}
        </span>
        <input type="checkbox" role="switch" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
      </label>
    );
  }
  if (control.kind === 'swatches') {
    return (
      <fieldset className="fieldset">
        <legend>{control.label}</legend>
        {hint}
        <div className={styles.swatches}>
          {control.options.map((option) => (
            <label key={option.value} className={styles.swatch}>
              <input
                type="radio"
                name={id}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(option.value)}
              />
              <span className={styles.swatchDot} style={{ background: option.color }} aria-hidden="true">
                {value === option.value ? '✓' : ''}
              </span>
              <span className={styles.swatchName}>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <fieldset className="fieldset">
      <legend>{control.label}</legend>
      {hint}
      <div className={styles.choices}>
        {control.options.map((option) => (
          <label key={option.value} className={styles.choice}>
            <input type="radio" name={id} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span>
              <span className={option.value === 'sans' ? styles.choiceSans : option.value === 'serif' ? styles.choiceSerif : undefined}>
                {option.label}
              </span>
              {option.hint ? <span className="hint">{option.hint}</span> : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
