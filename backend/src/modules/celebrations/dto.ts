import type { CelebrationDoc, CelebrationEventDoc, GuestDoc, RsvpDoc } from '../../db/types.js';
import { isoOrNull } from '../../lib/time.js';
import type { CelebrationRole } from './access.js';
import type { GuestDto } from './guest-schemas.js';
import type { PublicRsvpDto, RsvpDto } from './rsvp-schemas.js';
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

/** The couple's view of a guest: never the token or its hash, only whether a link exists. */
export function toGuestDto(g: GuestDoc): GuestDto {
  return {
    id: g._id.toHexString(),
    celebrationId: g.celebrationId.toHexString(),
    name: g.name,
    phone: g.phone ?? null,
    email: g.email ?? null,
    household: g.household ?? null,
    partySizeMax: g.partySizeMax,
    eventIds: (g.eventIds ?? []).map((id) => id.toHexString()),
    hasLink: typeof g.inviteTokenHash === 'string',
    linkCreatedAt: typeof g.inviteTokenHash === 'string' ? isoOrNull(g.inviteTokenCreatedAt ?? null) : null,
    openedAt: isoOrNull(g.openedAt ?? null),
    lastOpenedAt: isoOrNull(g.lastOpenedAt ?? null),
    openCount: g.openCount ?? 0,
    source: g.source,
    notes: g.notes ?? null,
    version: g.version,
    createdAt: g.createdAt.toISOString(),
    updatedAt: g.updatedAt.toISOString(),
  };
}

/** What a guest's personal page shows about them: built field by field, nothing else. */
export function toPublicGuestDto(g: GuestDoc): {
  name: string;
  household: string | null;
  partySizeMax: number;
} {
  return { name: g.name, household: g.household ?? null, partySizeMax: g.partySizeMax };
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

/** The couple's view of one answer. */
export function toRsvpDto(r: RsvpDoc): RsvpDto {
  return {
    id: r._id.toHexString(),
    celebrationId: r.celebrationId.toHexString(),
    eventId: r.eventId.toHexString(),
    guestId: r.guestId.toHexString(),
    status: r.status,
    partySize: r.partySize,
    giftIntent: r.giftIntent,
    message: r.message ?? null,
    dietary: r.dietary ?? null,
    via: r.via,
    respondedAt: r.respondedAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  };
}

/** A guest's own answer as their page shows it: the event by slug, no ids. */
export function toPublicRsvpDto(r: RsvpDoc, eventSlug: string): PublicRsvpDto {
  return {
    eventSlug,
    status: r.status,
    partySize: r.partySize,
    giftIntent: r.giftIntent,
    message: r.message ?? null,
    dietary: r.dietary ?? null,
    respondedAt: r.respondedAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
