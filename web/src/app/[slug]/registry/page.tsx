import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buildInvitationView } from '@/lib/invitation';
import { getPublicCelebration } from '@/lib/public';
import { registryPath } from '@/lib/registry';
import { coupleNames } from '@/lib/share';
import { siteUrl } from '@/lib/site';
import { Invitation } from '@/templates';

// ISR, like the site page: the shell (names, colours, headings) is cached; the items load live in the browser
// through /api/registry/items, because availability changes with every reservation (stage 6 contract).
export const revalidate = 300;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  if (!data || !data.celebration.gifts?.physical) return { title: 'Invitation not available', robots: { index: false } };
  const { celebration } = data;
  const couple = coupleNames(celebration.partnerNames);
  const title = `Gift registry · ${couple}`;
  const description = `Gifts ${couple} would love. Reserve one so nothing arrives twice.`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: registryPath(celebration.slug) },
    robots: { index: false, follow: false },
    openGraph: { type: 'website', url: registryPath(celebration.slug), title, description, siteName: 'Risaina' },
  };
}

/** /{slug}/registry: the public gift registry (stage 6), in the celebration's own template. */
export default async function RegistryPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPublicCelebration(slug);
  // Off, unpublished or never there: the same "not available" page as the site itself.
  if (!data || !data.celebration.gifts?.physical) notFound();
  const view = buildInvitationView({ ...data, siteUrl: siteUrl(), mode: 'registry' });
  return <Invitation view={view} />;
}
