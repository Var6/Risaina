import { PLAY_URL } from '@/lib/site';
import styles from './PlayBadge.module.css';

export function PlayBadge() {
  return (
    <a className={styles.play} href={PLAY_URL} aria-label="Get it on Google Play">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3.6 1.8c-.3.3-.5.8-.5 1.4v17.6c0 .6.2 1.1.5 1.4l.1.1 9.9-9.9v-.2L3.7 1.7z" fill="#33C481" />
        <path d="m17 15.7-3.3-3.3v-.2L17 8.9l.1.1 3.9 2.2c1.1.6 1.1 1.7 0 2.3L17.1 15.7z" fill="#FFC107" />
        <path d="M17.1 15.6 13.7 12.3 3.6 22.3c.4.4 1 .4 1.7.1l11.8-6.8" fill="#F44336" />
        <path d="M17.1 9 5.3 2.2c-.7-.4-1.3-.4-1.7.1l10.1 10z" fill="#2196F3" />
      </svg>
      <span>
        <small>Get it on</small>Google Play
      </span>
    </a>
  );
}
