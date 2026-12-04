import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

/** Only the site's own pages. Couples' celebration pages are private to the people they share them with. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ['/', '/privacy', '/terms', '/delete-account', '/signup'].map((path) => ({
    url: `${base}${path === '/' ? '/' : path}`,
  }));
}
