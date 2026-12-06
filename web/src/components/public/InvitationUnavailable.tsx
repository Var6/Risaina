import Link from 'next/link';
import styles from './public.module.css';

/**
 * The gentle page for an invitation that can't be shown: unpublished, deleted, archived, a personal link that
 * was replaced or turned off, or a typo. It never says which, so links can't be probed.
 */
export function InvitationUnavailable({ personal = false }: { personal?: boolean }) {
  return (
    <div className={styles.page}>
      <main className={styles.unavailable} id="main">
        <div>
          <p className={styles.over}>Risaina</p>
          <h1>This invitation isn’t available</h1>
          <p>
            {personal
              ? 'This personal link may have been replaced or switched off, or the celebration isn’t published right now. Please ask the couple for a fresh link.'
              : 'It may not be published yet, or the link may have a small typo. If someone shared it with you, please check it with them.'}
          </p>
          <p>
            <Link className="btn btn-secondary" href="/">
              Visit Risaina
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
