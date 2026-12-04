import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EventDetails } from '@/components/public/EventDetails';
import { PublicShell } from '@/components/public/PublicShell';
import styles from '@/components/public/public.module.css';
import { getPublicCelebration } from '@/lib/public';
import { formatLongDate } from '@/lib/time';

// ISR: rendered on the first visit, then served from the cache and refreshed at most every 5 minutes
// (and right away when the couple saves, via revalidatePath in the dashboard actions).
export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data) return { title: 'Not found', robots: { index: false } };
  const { celebration, events } = data;
  const first = events[0];
  const description = first
    ? `${first.title} · ${formatLongDate(first.startsAt, celebration.timeZone)}${events.length > 1 ? ` and ${events.length - 1} more` : ''}`
    : `${celebration.partnerNames.a} & ${celebration.partnerNames.b}`;
  return {
    title: { absolute: celebration.title },
    description,
    alternates: { canonical: `/${celebration.slug}` },
    // Couples share these links privately; keep them out of search engines.
    robots: { index: false, follow: false },
    openGraph: {
      type: 'website',
      url: `/${celebration.slug}`,
      title: celebration.title,
      description,
      siteName: 'Risaina',
      images: [{ url: '/assets/og-image.jpg', width: 1024, height: 500, alt: celebration.title }],
    },
    twitter: { card: 'summary_large_image', title: celebration.title, description },
  };
}

export default async function CelebrationPublicPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data) notFound();
  const { celebration, events } = data;

  return (
    <PublicShell celebration={celebration}>
      {celebration.story ? (
        <>
          <p className={styles.story}>{celebration.story}</p>
          <hr className={styles.divider} />
        </>
      ) : null}

      <ol className={styles.events} aria-label="Celebrations">
        {events.map((event) => (
          <li key={event.slug}>
            <EventDetails event={event} timeZone={celebration.timeZone} href={`/${celebration.slug}/${event.slug}`} />
          </li>
        ))}
      </ol>

      {celebration.presence.enabled ? (
        <section className={styles.presence} aria-labelledby="presence">
          <h2 id="presence">With you in spirit</h2>
          <p>{celebration.presence.message || 'Can’t be there in person? Your love and blessings mean the world to us.'}</p>
        </section>
      ) : null}
    </PublicShell>
  );
}
