import 'server-only';
import { cache } from 'react';
import { backendFetch } from './session/backend';
import { publicTag } from './public-tag';
import { isValidSlug } from './slug';
import type { PublicCelebration, PublicEvent } from './types';

/** Public pages are cached by Vercel (ISR) for this long, so guests rarely wait for a sleeping API. */
export const PUBLIC_REVALIDATE_SECONDS = 300;

/**
 * A published celebration, or null when there is none (unpublished, deleted, never existed, or a reserved
 * path). Other failures throw, so an already cached page keeps being served instead of a 404.
 */
export const getPublicCelebration = cache(
  async (slug: string): Promise<{ celebration: PublicCelebration; events: PublicEvent[] } | null> => {
    if (!isValidSlug(slug)) return null;
    const res = await backendFetch<{ celebration: PublicCelebration; events: PublicEvent[] }>(
      `/public/c/${encodeURIComponent(slug)}`,
      { next: { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [publicTag(slug)] } },
    );
    if (res.ok) return res.data;
    if (res.status === 404) return null;
    throw new Error(`Public celebration ${slug}: ${res.status} ${res.error.code}`);
  },
);

export const getPublicEvent = cache(
  async (slug: string, eventSlug: string): Promise<{ celebration: PublicCelebration; event: PublicEvent } | null> => {
    if (!isValidSlug(slug) || !isValidSlug(eventSlug, { reserved: false })) return null;
    const res = await backendFetch<{ celebration: PublicCelebration; event: PublicEvent }>(
      `/public/c/${encodeURIComponent(slug)}/${encodeURIComponent(eventSlug)}`,
      { next: { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [publicTag(slug)] } },
    );
    if (res.ok) return res.data;
    if (res.status === 404) return null;
    throw new Error(`Public event ${slug}/${eventSlug}: ${res.status} ${res.error.code}`);
  },
);
