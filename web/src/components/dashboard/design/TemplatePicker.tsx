import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { TemplateManifest } from '@/templates/types';
import styles from './design.module.css';

/**
 * Dashboard → Design's template cards. The free templates are a radio group; the premium ones (stage 11) sit beside
 * them as locked "Coming soon" cards: a disabled radio that can't be picked and a "Preview" link to their sample
 * page. Picking calls `onPick` with a selectable id only, so nothing is ever saved for a premium design.
 */
export function TemplatePicker({
  name,
  value,
  selectable,
  comingSoon,
  onPick,
}: {
  name: string;
  value: string;
  selectable: readonly TemplateManifest[];
  comingSoon: readonly TemplateManifest[];
  onPick: (templateId: string) => void;
}) {
  const allowed = new Set(selectable.map((t) => t.id));
  return (
    <fieldset className="fieldset">
      <legend>Template</legend>
      <div className={styles.templates}>
        {selectable.map((t) => (
          <label key={t.id} className={styles.templateCard}>
            <input
              type="radio"
              name={name}
              value={t.id}
              checked={value === t.id}
              onChange={() => {
                if (allowed.has(t.id)) onPick(t.id);
              }}
            />
            <span>
              <Thumbnail template={t} />
              <strong>{t.name}</strong>
              <span className="hint">{t.description}</span>
              <span className={styles.badge}>Free</span>
            </span>
          </label>
        ))}
        {comingSoon.map((t) => (
          <div key={t.id} className={`${styles.templateCard} ${styles.locked}`} data-template={t.id}>
            <label>
              {/* Disabled and without a change handler: a premium design can never be picked. */}
              <input type="radio" name={name} value={t.id} disabled aria-describedby={`${name}-${t.id}-soon`} />
              <span>
                <Thumbnail template={t} />
                <strong>
                  <LockIcon /> {t.name}
                </strong>
                <span className="hint">{t.description}</span>
                <span id={`${name}-${t.id}-soon`} className={`${styles.badge} ${styles.soon}`}>
                  Coming soon
                </span>
              </span>
            </label>
            <Link
              className={`btn btn-secondary btn-small ${styles.previewLink}`}
              href={`/templates/${t.id}`}
              target="_blank"
              prefetch={false}
            >
              Preview<span className="visually-hidden"> the {t.name} design (opens in a new tab)</span>
            </Link>
          </div>
        ))}
      </div>
      {comingSoon.length > 0 ? <p className="hint">More designs are coming soon.</p> : null}
    </fieldset>
  );
}

/** A tiny card in the template's own colours, drawn in CSS. */
function Thumbnail({ template }: { template: TemplateManifest }) {
  const { background, ink, accent } = template.thumbnail;
  return (
    <span
      className={styles.thumb}
      data-thumb={template.id}
      style={{ '--thumb-bg': background, '--thumb-ink': ink, '--thumb-accent': accent } as CSSProperties}
      aria-hidden="true"
    >
      <span />
      <span />
      <span />
    </span>
  );
}

function LockIcon() {
  return (
    <svg className={styles.lock} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
