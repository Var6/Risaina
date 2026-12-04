import Link from 'next/link';
import { timeZoneLabel } from '@/lib/time';
import type { PublicCelebration } from '@/lib/types';
import styles from './public.module.css';

/**
 * The placeholder ("classic") layout around a public celebration page. Deliberately simple: the real
 * invitation template replaces it in a later stage without changing the data (D3).
 */
export function PublicShell({
  celebration,
  children,
  compact = false,
}: {
  celebration: PublicCelebration;
  children: React.ReactNode;
  compact?: boolean;
}) {
  const { a, b } = celebration.partnerNames;
  const names = `${a} & ${b}`;
  return (
    <div className={styles.page}>
      <header className={`${styles.hero} ${compact ? styles.heroCompact : ''}`}>
        <p className={styles.over}>{compact ? <Link href={`/${celebration.slug}`}>All celebrations</Link> : 'You’re invited'}</p>
        <p className={styles.names}>
          {a} <span className={styles.amp}>&amp;</span> {b}
        </p>
        {celebration.title.trim() && celebration.title.trim() !== names ? (
          <p className={styles.title}>{celebration.title}</p>
        ) : null}
      </header>
      <main className={styles.main} id="main">
        {children}
        <p className={styles.tz}>All times are in {timeZoneLabel(celebration.timeZone)}.</p>
      </main>
      <footer className={styles.footer}>
        <p>
          Made with <Link href="/">Risaina</Link> · A full invitation design is on its way.
        </p>
      </footer>
    </div>
  );
}
