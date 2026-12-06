'use client';

import { countdownText } from '@/lib/countdown';
import { useNow } from '../useNow';
import styles from './public.module.css';

/**
 * "38 days to go" for the main event. The server (and the cached page) renders an empty line of the same
 * height; the browser fills it in after hydration, so the text is always right for the guest's clock and
 * never mismatches the HTML.
 */
export function Countdown({ target, label }: { target: string; label: string }) {
  const now = useNow();
  const text = now === null ? null : countdownText(target, now);
  if (now !== null && !text) return null;
  return (
    <p className={styles.countdown}>
      <span className={styles.countdownValue}>{text ?? ' '}</span>
      <span className={styles.countdownLabel}>{label}</span>
    </p>
  );
}
