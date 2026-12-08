import Link from 'next/link';
import { PartnerSection } from '@/components/dashboard/PartnerSection';
import { StatusBadge } from '@/components/dashboard/StatusBadge';
import { friendlyError } from '@/lib/errors';
import { getMe, listCelebrations } from '@/lib/server/data';
import { siteHost } from '@/lib/site';
import styles from '@/app/dashboard/dashboard.module.css';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [res, me, params] = await Promise.all([listCelebrations(), getMe(), searchParams]);
  const host = siteHost();
  const partnerName = me.ok ? (me.data.partner?.displayName ?? null) : null;

  return (
    <div className="stack">
      <div className={styles.pageHead}>
        <div>
          <p className="overline">Dashboard</p>
          <h1>
            Your <em>celebrations</em>
          </h1>
        </div>
        {res.ok && res.data.items.length > 0 ? (
          <Link className="btn btn-primary" href="/dashboard/new">
            New celebration
          </Link>
        ) : null}
      </div>

      {params.deleted ? (
        <div className="alert alert-success" role="status">
          The celebration was deleted.
        </div>
      ) : null}
      {params.paired && partnerName ? (
        <div className="alert alert-success" role="status">
          You’re now paired with {partnerName}. You can manage each other’s wedding sites, here and in the Risaina app.
        </div>
      ) : null}

      {!res.ok ? (
        <div className="alert alert-error" role="alert">
          <p>{friendlyError(res.error, res.status)}</p>
          <p>
            <Link href="/dashboard">Try again</Link>
          </p>
        </div>
      ) : res.data.items.length === 0 ? (
        <div className={`card ${styles.empty}`}>
          <span className={styles.emptyArt} aria-hidden="true">
            💌
          </span>
          <h2>Create your wedding website</h2>
          <p>
            Start with your names, then add your events: Haldi, Sangeet, Wedding, Reception or anything else. You can
            publish when you&apos;re ready and share one link with everyone.
          </p>
          <Link className="btn btn-primary" href="/dashboard/new">
            Create your website
          </Link>
        </div>
      ) : (
        <ul className={styles.list}>
          {res.data.items.map((c) => (
            <li key={c.id} className={`card ${styles.itemCard} ${styles.item}`}>
              <div className="row-between">
                <StatusBadge status={c.status} />
                {c.role === 'partner' ? <span className="small">Shared by {partnerName ?? 'your partner'}</span> : null}
              </div>
              <h2 className={styles.itemTitle}>
                <Link href={`/dashboard/${c.id}`}>{c.title}</Link>
              </h2>
              <p className={styles.itemMeta}>
                {c.partnerNames.a} &amp; {c.partnerNames.b}
              </p>
              <p className={styles.itemMeta}>
                {host}/{c.slug}
              </p>
            </li>
          ))}
        </ul>
      )}

      <div className={styles.partnerSlot}>
        <PartnerSection />
      </div>
    </div>
  );
}
