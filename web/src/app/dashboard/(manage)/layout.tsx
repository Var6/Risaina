import type { Metadata } from 'next';
import { Brand } from '@/components/Brand';
import { SiteFooter } from '@/components/SiteFooter';
import { getMe } from '@/lib/server/data';
import styles from '@/app/dashboard/dashboard.module.css';

export const metadata: Metadata = {
  title: { default: 'Your celebrations', template: '%s · Risaina' },
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  const name = me.ok ? me.data.user.displayName.split(/\s+/)[0] : null;
  return (
    <div className={styles.shell}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className={styles.header}>
        <div className={`wrap ${styles.headerRow}`}>
          <Brand href="/dashboard" />
          <div className={styles.user}>
            {name ? <span className={styles.hello}>Hi, {name}</span> : null}
            <form action="/api/session/signout" method="post">
              <button className="btn btn-ghost btn-small" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main id="main" className={`wrap ${styles.main}`}>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
