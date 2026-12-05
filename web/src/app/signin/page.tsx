import type { Metadata } from 'next';
import { Brand } from '@/components/Brand';
import { AuthForm } from '@/components/auth/AuthForm';
import styles from '@/components/auth/auth.module.css';
import { SiteFooter } from '@/components/SiteFooter';
import { safeNextPath } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to Risaina to manage your wedding website.',
  alternates: { canonical: '/signin' },
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : null);
  const notice =
    params.handoff === 'expired'
      ? 'That sign-in link from the app has expired or was already used. Please sign in, or open the dashboard from the app again.'
      : params.handoff === 'unavailable'
        ? 'We couldn’t sign you in from the app just now; the server may be waking up. Please sign in, or try again from the app in a minute.'
        : params.expired
          ? 'Your session ended. Please sign in again.'
          : null;
  return (
    <div className={styles.page}>
      <header className={`wrap ${styles.top}`}>
        <Brand />
      </header>
      <main className={styles.main} id="main">
        <div className={styles.panel}>
          <h1>
            Welcome <em>back.</em>
          </h1>
          <p className={styles.intro}>Sign in to manage your wedding website.</p>
          <div className="card">
            <AuthForm mode="signin" next={next} notice={notice} />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
