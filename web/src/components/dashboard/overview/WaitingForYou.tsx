import Link from 'next/link';
import { WAITING_REMINDER } from '@/lib/overview';
import styles from '@/app/dashboard/dashboard.module.css';

/** "3 gifts waiting for you to confirm" (stage 9), with the reminder to check the UPI app first. */
export function WaitingForYou({ id, line }: { id: string; line: string }) {
  return (
    <section className={`alert alert-warning ${styles.waiting}`} aria-labelledby="waiting-title">
      <h2 id="waiting-title" className={styles.waitingTitle}>
        Waiting for you
      </h2>
      <p className={styles.waitingLine}>{line}</p>
      <p>{WAITING_REMINDER}</p>
      <p>
        <Link className="btn btn-primary btn-small" href={`/dashboard/${id}/gifts`}>
          Go to Money gifts
        </Link>
      </p>
    </section>
  );
}
