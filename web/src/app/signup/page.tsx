import type { Metadata } from 'next';
import { Brand } from '@/components/Brand';
import { AuthForm } from '@/components/auth/AuthForm';
import styles from '@/components/auth/auth.module.css';
import { SiteFooter } from '@/components/SiteFooter';
import { safeNextPath } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Create your wedding website',
  description: 'Create a free Risaina account and make one beautiful link for every celebration.',
  alternates: { canonical: '/signup' },
};

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : null, '/dashboard/new');
  return (
    <div className={styles.page}>
      <header className={`wrap ${styles.top}`}>
        <Brand />
      </header>
      <main className={styles.main} id="main">
        <div className={styles.panel}>
          <h1>
            Let&apos;s make it <em>yours.</em>
          </h1>
          <p className={styles.intro}>Create a free account to build your wedding website. Your partner can join you later.</p>
          <div className="card">
            <AuthForm mode="signup" next={next} />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
