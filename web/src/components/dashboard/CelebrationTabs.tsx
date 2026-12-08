import Link from 'next/link';
import styles from '@/app/dashboard/dashboard.module.css';

export type CelebrationTab = 'overview' | 'guests' | 'rsvps' | 'registry' | 'gifts' | 'photos' | 'design';

/**
 * Overview | Guests | RSVPs | Registry | Money gifts | Photos | Design, under a celebration's title. Photos (stage 10)
 * sits next to Design: both are about how the site looks. Plain links, so they work before JavaScript loads.
 */
export function CelebrationTabs({ id, active }: { id: string; active: CelebrationTab }) {
  const tabs = [
    { key: 'overview', label: 'Overview', href: `/dashboard/${id}` },
    { key: 'guests', label: 'Guests', href: `/dashboard/${id}/guests` },
    { key: 'rsvps', label: 'RSVPs', href: `/dashboard/${id}/rsvps` },
    { key: 'registry', label: 'Registry', href: `/dashboard/${id}/registry` },
    { key: 'gifts', label: 'Money gifts', href: `/dashboard/${id}/gifts` },
    { key: 'photos', label: 'Photos', href: `/dashboard/${id}/photos` },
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
