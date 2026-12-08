import Link from 'next/link';
import { LINK_STATUS_TEXT, type LinkCheckRow, linkFixHref, WHERE_LABELS } from '@/lib/media-admin';
import styles from '@/components/dashboard/photos/photos.module.css';

/**
 * "Links to fix" (stage 10), only when some of the site's external links failed their last check: each with where it
 * is used and a link to fix it there. A broken picture is hidden from guests; a broken page link still shows to them.
 */
export function LinksToFix({ id, rows }: { id: string; rows: LinkCheckRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="card stack-sm" aria-labelledby="links-to-fix-title">
      <div className="row-between">
        <h2 id="links-to-fix-title" className="card-title">
          Links to fix
        </h2>
        <span className="hint">{rows.length === 1 ? '1 link' : `${rows.length} links`}</span>
      </div>
      <p className="hint">
        We check the links your site uses every day. These didn’t work last time: guests don’t see a broken picture, and a
        broken page link leads nowhere.
      </p>
      <ul className={styles.linksList}>
        {rows.map((row, index) => (
          <li key={`${row.where}-${row.url}-${index}`} className={styles.linkRow}>
            <div className={styles.linkRowHead}>
              <strong>{row.label}</strong>
              <span className={styles.badge} data-tone="bad">
                {LINK_STATUS_TEXT[row.status]}
              </span>
            </div>
            <p className={styles.linkUrl}>
              {WHERE_LABELS[row.where]} ·{' '}
              <a href={row.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
                {row.url.replace(/^https:\/\//, '').slice(0, 80)}
                {row.url.length > 88 ? '…' : ''}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            </p>
            <p style={{ margin: 0 }}>
              <Link href={linkFixHref(row, id)} className="btn btn-ghost btn-small">
                Fix it<span className="visually-hidden">: {row.label}</span>
              </Link>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
