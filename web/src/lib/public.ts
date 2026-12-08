import 'server-only';
import { cache } from 'react';
import { backendFetch, type RequestContext } from './session/backend';
import { publicTag } from './public-tag';
import { isValidSlug } from './slug';
import type { PersonalInvitation, PublicCelebration, PublicEvent, PublicMediaFields } from './types';

/** A published site: its celebration and events, and (stage 10) its cover, gallery and album links. */
export type PublicSite = { celebration: PublicCelebration; events: PublicEvent[] } & PublicMediaFields;

/** Public pages are cached by Vercel (ISR) for this long, so guests rarely wait for a sleeping API. */
export const PUBLIC_REVALIDATE_SECONDS = 300;

/**
 * A published celebration, or null when there is none (unpublished, deleted, never existed, or a reserved
 * path). Other failures throw, so an already cached page keeps being served instead of a 404.
 */
export const getPublicCelebration = cache(
  async (slug: string): Promise<PublicSite | null> => {
    if (!isValidSlug(slug)) return null;
    const res = await backendFetch<PublicSite>(
      `/public/c/${encodeURIComponent(slug)}`,
      { next: { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [publicTag(slug)] } },
    );
    if (res.ok) return res.data;
    if (res.status === 404) return null;
    throw new Error(`Public celebration ${slug}: ${res.status} ${res.error.code}`);
  },
);

/** Personal link tokens: 24 random bytes in base64url (stage 3 contract). */
export const PERSONAL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export type PersonalInvitationResult =
  | { kind: 'ok'; data: PersonalInvitation }
  | { kind: 'missing' }
  | { kind: 'unavailable'; code: string };

/**
 * A personal invitation (GET /public/i/:token). Never cached (no `next` options, so `no-store`). Each call
 * records an open, so the page calls it once per request (not from generateMetadata) and only for real
 * visitors, not link-preview bots. The token is never logged or put in an error message.
 */
export async function getPersonalInvitation(token: string, context: RequestContext): Promise<PersonalInvitationResult> {
  if (!PERSONAL_TOKEN_PATTERN.test(token)) return { kind: 'missing' };
  const res = await backendFetch<PersonalInvitation>(`/public/i/${token}`, { ...context, timeoutMs: 60_000 });
  if (res.ok) return { kind: 'ok', data: res.data };
  if (res.status === 404) return { kind: 'missing' };
  return { kind: 'unavailable', code: res.error.code };
}

/**
 * Link-preview fetchers (WhatsApp, iMessage, Telegram, Slack…) and search crawlers. When a couple pastes a
 * personal link into a chat, the app fetches it for a preview; that must not count as the guest opening it,
 * and the preview must not show the guest's name.
 */
const PREVIEW_BOT =
  /whatsapp\/|facebookexternalhit|facebot|meta-externalagent|twitterbot|telegrambot|slackbot|slack-imgproxy|discordbot|linkedinbot|skypeuripreview|embedly|pinterestbot|redditbot|applebot|googlebot|google-inspectiontool|bingbot|duckduckbot|yandexbot|baiduspider|petalbot/i;

export function isPreviewBot(userAgent: string | null | undefined): boolean {
  return !!userAgent && PREVIEW_BOT.test(userAgent);
}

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
