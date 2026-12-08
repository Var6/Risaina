import Link from 'next/link';
import styles from '@/app/dashboard/dashboard.module.css';

/** Overview | Guests | RSVPs | Design, under a celebration's title. Plain links, so they work before JavaScript loads. */
export function CelebrationTabs({ id, active }: { id: string; active: 'overview' | 'guests' | 'rsvps' | 'design' }) {
  const tabs = [
    { key: 'overview', label: 'Overview', href: `/dashboard/${id}` },
    { key: 'guests', label: 'Guests', href: `/dashboard/${id}/guests` },
    { key: 'rsvps', label: 'RSVPs', href: `/dashboard/${id}/rsvps` },
    { key: 'design', label: 'Design', href: `/dashboard/${id}/design` },
  ] as const;
  return (
    <nav className={styles.tabs} aria-label="Celebration sections">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          className={`${styles.tab} ${tab.key === active ? styles.tabActive : ''}`}
          aria-current={tab.key === active ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
