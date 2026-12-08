import Link from 'next/link';
import { type Step, stepsProgress } from '@/lib/overview';
import styles from '@/app/dashboard/dashboard.module.css';

function StepList({ steps }: { steps: Step[] }) {
  return (
    <ol className={styles.steps}>
      {steps.map((step) => (
        <li key={step.key} className={`${styles.step} ${step.done ? styles.stepDone : ''}`}>
          <span className={styles.stepMark} aria-hidden="true">
            {step.done ? '✓' : ''}
          </span>
          <div className={styles.stepBody}>
            <Link href={step.href} className={styles.stepLink}>
              <span className="visually-hidden">{step.done ? 'Done: ' : step.optional ? 'Optional: ' : 'To do: '}</span>
              {step.label}
            </Link>
            {step.optional && !step.done ? <span className={styles.stepOptional}> (optional)</span> : null}
            <p className="hint">{step.hint}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The "Next steps" checklist (stage 9). Each step ticks itself from real data; once all are done it folds away. */
export function NextSteps({ steps }: { steps: Step[] }) {
  const progress = stepsProgress(steps);
  if (progress.allDone) {
    return (
      <details className={`card ${styles.stepsDone}`}>
        <summary className={styles.stepsSummary}>
          <span>
            <span aria-hidden="true">🎉 </span>Every step is done. Your site is ready for guests.
          </span>
        </summary>
        <StepList steps={steps} />
      </details>
    );
  }
  return (
    <section className="card stack-sm" aria-labelledby="steps-title">
      <div className="row-between">
        <h2 id="steps-title" className="card-title">
          Next steps
        </h2>
        <span className="hint">
          {progress.done} of {progress.total} done
        </span>
      </div>
      <StepList steps={steps} />
    </section>
  );
}
