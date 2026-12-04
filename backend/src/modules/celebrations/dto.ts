import type { CelebrationDoc, CelebrationEventDoc } from '../../db/types.js';
import { isoOrNull } from '../../lib/time.js';
import type { CelebrationRole } from './access.js';
import type { CelebrationDto, CelebrationEventDto, PublicCelebrationDto, PublicEventDto } from './schemas.js';

export function toCelebrationDto(c: CelebrationDoc, role: CelebrationRole): CelebrationDto {
  return {
    id: c._id.toHexString(),
    ownerUserId: c.ownerUserId.toHexString(),
    role,
    slug: c.slug,
    title: c.title,
    partnerNames: { a: c.partnerNames.a, b: c.partnerNames.b },
    story: c.story ?? null,
    status: c.status,
    templateId: c.templateId,
    templateSettings: c.templateSettings ?? {},
    personalLinks: c.personalLinks ?? false,
    presence: { enabled: c.presence?.enabled ?? false, message: c.presence?.message ?? null },
    gifts: { money: c.gifts?.money ?? false, physical: c.gifts?.physical ?? false },
    timeZone: c.timeZone,
    publishedAt: isoOrNull(c.publishedAt),
    version: c.version,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function toCelebrationEventDto(e: CelebrationEventDoc): CelebrationEventDto {
  return {
    id: e._id.toHexString(),
    celebrationId: e.celebrationId.toHexString(),
    ...publicEventFields(e),
    order: e.order,
    version: e.version,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** Guest-safe fields only, built field by field so nothing private can slip through. */
export function toPublicCelebrationDto(c: CelebrationDoc): PublicCelebrationDto {
  const full = toCelebrationDto(c, 'owner');
  return {
    slug: full.slug,
    title: full.title,
    partnerNames: full.partnerNames,
    story: full.story,
    templateId: full.templateId,
    templateSettings: full.templateSettings,
    presence: full.presence,
    gifts: full.gifts,
    timeZone: full.timeZone,
    publishedAt: full.publishedAt,
  };
}

export function toPublicEventDto(e: CelebrationEventDoc): PublicEventDto {
  return publicEventFields(e);
}

function publicEventFields(e: CelebrationEventDoc): PublicEventDto {
  return {
    slug: e.slug,
    kind: e.kind,
    title: e.title,
    description: e.description ?? null,
    startsAt: e.startsAt.toISOString(),
    endsAt: isoOrNull(e.endsAt),
    venue: {
      name: e.venue?.name ?? null,
      address: e.venue?.address ?? null,
      mapUrl: e.venue?.mapUrl ?? null,
    },
    schedule: (e.schedule ?? []).map((s) => ({ time: s.time, title: s.title, note: s.note ?? null })),
    dressCode: e.dressCode ?? null,
    rsvpOpen: e.rsvpOpen ?? false,
    rsvpDeadline: isoOrNull(e.rsvpDeadline),
  };
}
