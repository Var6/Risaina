import Image from 'next/image';
import Link from 'next/link';
import styles from './Brand.module.css';

export function Brand({ tone = 'auto', href = '/' }: { tone?: 'auto' | 'light'; href?: string }) {
  return (
    <Link className={`${styles.brand} ${tone === 'light' ? styles.light : ''}`} href={href}>
      <Image src="/assets/mark.png" alt="" width={36} height={36} priority />
      Risaina
    </Link>
  );
}
