'use client';

import { useNow } from '@/components/useNow';
import { timeAgo } from '@/lib/countdown';
import { type RecentItem, recentLabel } from '@/lib/overview';
import styles from '@/app/dashboard/dashboard.module.css';

/**
 * The newest replies, reservations and money gifts guests recorded (stage 9). Only the couple sees this: the API
 * returns it to the owner and partner only. Times say "5 minutes ago" once the page has loaded in the browser.
 */
export function RecentActivity({ items }: { items: RecentItem[] }) {
  const now = useNow();
  return (
    <section className="card stack-sm" aria-labelledby="recent-title">
      <div>
        <h2 id="recent-title" className="card-title">
          Recent activity
        </h2>
        <p className="hint">Only the two of you can see this.</p>
      </div>
      {items.length === 0 ? (
        <p className="hint">Nothing yet. Replies, reserved gifts and money gifts that guests record will show here.</p>
      ) : (
        <ul className={styles.activity}>
          {items.map((item, index) => {
            const label = recentLabel(item);
            return (
              <li key={`${item.at}-${index}`} className={styles.activityItem}>
                <span className={styles.activityIcon} role="img" aria-label={label.kind}>
                  {label.icon}
                </span>
                <span className={styles.activityText}>
                  <strong className={styles.activityWho}>{label.who}</strong>
                  <span className="visually-hidden">, </span>
                  {label.text}
                </span>
                <time dateTime={item.at} className={styles.activityTime}>
                  {now === null ? '' : timeAgo(item.at, now)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
