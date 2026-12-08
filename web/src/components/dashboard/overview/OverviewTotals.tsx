import Link from 'next/link';
import type { TotalCard } from '@/lib/overview';
import styles from '@/app/dashboard/dashboard.module.css';

/** The totals cards on the Overview (stage 9). Each card is one link to its tab. */
export function OverviewTotals({ cards }: { cards: TotalCard[] }) {
  return (
    <section aria-labelledby="totals-title">
      <h2 id="totals-title" className="visually-hidden">
        At a glance
      </h2>
      <ul className={styles.totals}>
        {cards.map((card) => (
          <li key={card.key}>
            <Link href={card.href} className={styles.total}>
              <span className={styles.totalTitle}>{card.title}</span>
              <span className={styles.totalValue}>
                {card.value} <span className={styles.totalUnit}>{card.unit}</span>
              </span>
              {card.details.map((line) => (
                <span key={line} className={styles.totalDetail}>
                  {line}
                </span>
              ))}
              <span className={styles.totalMore}>
                {card.linkLabel} <span aria-hidden="true">→</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
