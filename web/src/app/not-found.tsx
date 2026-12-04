import type { Metadata } from 'next';
import Link from 'next/link';
import { Brand } from '@/components/Brand';
import styles from './not-found.module.css';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <div className={styles.page}>
      <nav className="wrap" aria-label="Main" style={{ paddingTop: 14 }}>
        <Brand tone="light" />
      </nav>
      <main className={`wrap ${styles.body}`}>
        <h1>
          This page is <em>far away.</em>
        </h1>
        <p className={styles.lede}>We couldn&apos;t find what you were looking for. If someone shared a wedding link with you, check it with them; it may not be published yet.</p>
        <Link className={styles.cta} href="/">
          Back to Risaina
        </Link>
      </main>
    </div>
  );
}
