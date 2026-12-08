import { progressView } from '@/lib/gifts';
import type { GoalProgress } from '@/lib/types';
import styles from './gifts.module.css';

/**
 * A goal's progress as guests see it: confirmed money only, in the form the couple chose (amount, percent or
 * nothing). It is given the progress object alone, so pending pledges, counts and names can't reach it (D6).
 */
export function GoalProgressBar({ progress }: { progress: GoalProgress }) {
  const view = progressView(progress);
  if (!view) return null;
  return (
    <div className={styles.progress}>
      <p className={styles.progressText}>{view.text}</p>
      {view.percent !== null ? (
        <span className={styles.track} aria-hidden="true">
          <span className={styles.fill} style={{ width: `${view.percent}%` }} />
        </span>
      ) : null}
    </div>
  );
}
