import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { giftsPath } from '@/lib/gifts';
import { buildInvitationView } from '@/lib/invitation';
import { getPublicCelebration } from '@/lib/public';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { Invitation } from '@/templates';

// ISR, like the site page: the shell (names, colours, headings) is cached; the couple's UPI details and goals load
// live in the browser through /api/gifts/goals, because progress changes and the QR link is short-lived.
export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data || !data.celebration.gifts?.money) return { title: 'Invitation not available', robots: { index: false } };
  const { celebration } = data;
  const couple = coupleNames(celebration.partnerNames);
  const title = `Send a gift · ${couple}`;
  const description = `Send ${couple} a gift by UPI, straight to their own account.`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: giftsPath(celebration.slug) },
    robots: { index: false, follow: false },
    openGraph: { type: 'website', url: giftsPath(celebration.slug), title, description, siteName: 'Risaina' },
  };
}

/** /{slug}/gifts: money gifts by UPI (stages 7–8), in the celebration's own template. */
export default async function GiftsPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  // Off, unpublished or never there: the same "not available" page as the site itself.
  if (!data || !data.celebration.gifts?.money) notFound();
  const view = buildInvitationView({ ...data, siteUrl: siteUrl(), mode: 'gifts' });
  return <Invitation view={view} />;
}
