import type { Metadata } from 'next';
import Link from 'next/link';
import { NewCelebrationForm } from '@/components/dashboard/NewCelebrationForm';
import { siteHost } from '@/lib/site';
import { zoneOptions } from '@/lib/zones';
import styles from '@/app/dashboard/dashboard.module.css';

export const metadata: Metadata = { title: 'New celebration' };

export default function NewCelebrationPage() {
  return (
    <div className="narrow stack">
      <div>
        <Link className={styles.back} href="/dashboard">
          ← Your celebrations
        </Link>
        <p className="overline">New celebration</p>
        <h1 style={{ fontSize: 'clamp(2rem, 5vw, 2.8rem)' }}>
          Let&apos;s begin with <em>your names.</em>
        </h1>
        <p className="muted">You can change all of this later. Events come next.</p>
      </div>
      <NewCelebrationForm host={siteHost()} zones={zoneOptions()} />
    </div>
  );
}
