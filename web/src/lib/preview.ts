import { buildInvitationView, type InvitationView } from './invitation';
import { NO_PUBLIC_MEDIA, type PublicMedia } from './media';
import type { ApiResult, Celebration, CelebrationEvent, PublicCelebration, PublicEvent } from './types';

/**
 * The owner's preview of a site (Dashboard → Design and /dashboard/[id]/preview). It reads the owner routes
 * (GET /celebrations/:id), so it works for drafts, and maps them into the same InvitationView the public
 * pages use, through the guest-safe shapes: whatever a guest can't see, the preview doesn't show either.
 */

/** Only the fields GET /public/c/:slug returns (backend PublicCelebration). */
export function toPublicCelebration(c: Celebration): PublicCelebration {
  return {
    slug: c.slug,
    title: c.title,
    partnerNames: c.partnerNames,
    story: c.story,
    templateId: c.templateId,
    templateSettings: c.templateSettings,
    presence: c.presence,
    gifts: c.gifts,
    timeZone: c.timeZone,
    publishedAt: c.publishedAt,
  };
}

/** Only the fields of a backend PublicEvent. */
export function toPublicEvent(e: CelebrationEvent): PublicEvent {
  return {
    slug: e.slug,
    kind: e.kind,
    title: e.title,
    description: e.description,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    venue: e.venue,
    schedule: e.schedule,
    dressCode: e.dressCode,
    rsvpOpen: e.rsvpOpen,
    rsvpDeadline: e.rsvpDeadline,
  };
}

/**
 * The whole site as guests will see it once published. Events keep the owner route's order. `media` (stage 10) adds
 * the cover, gallery and album links from the owner's lists; events show the design's invitation in the preview.
 */
export function buildPreviewView(celebration: Celebration, events: CelebrationEvent[], siteUrl: string, media?: PublicMedia): InvitationView {
  return buildInvitationView({
    celebration: toPublicCelebration(celebration),
    events: events.map(toPublicEvent),
    siteUrl,
    mode: 'site',
    preview: true,
    media: media ?? NO_PUBLIC_MEDIA,
  });
}

/** The view with unsaved Design choices applied (the live preview). */
export function withDesign(
  view: InvitationView,
  templateId: string,
  templateSettings: Record<string, unknown>,
  resolve: (templateId: string, raw: unknown) => Record<string, unknown>,
): InvitationView {
  return { ...view, templateId, templateSettings, settings: resolve(templateId, templateSettings) };
}

export type PreviewAccess = 'ok' | 'not_found' | 'error';

/**
 * Who may see a preview: the API answers the owner and the owner's active partner; anyone else (and a bad id)
 * gets 404 (or 400/403), and the preview shows the not-found page. Other failures are worth a retry.
 */
export function previewAccess(res: ApiResult<unknown>): PreviewAccess {
  if (res.ok) return 'ok';
  if (res.status === 404 || res.status === 400 || res.status === 403) return 'not_found';
  return 'error';
}
