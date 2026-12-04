import Link from 'next/link';
import { CONTACT_EMAIL } from '@/lib/site';
import { LegalLink } from './LegalLink';
import styles from './SiteFooter.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={`wrap ${styles.row}`}>
        <span>© 2026 Risaina</span>
        <nav aria-label="Legal">
          <LegalLink href="/privacy">Privacy</LegalLink>
          <LegalLink href="/terms">Terms</LegalLink>
          <LegalLink href="/delete-account">Delete your account</LegalLink>
          <Link href="/signin">Sign in</Link>
          <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
        </nav>
      </div>
    </footer>
  );
}
