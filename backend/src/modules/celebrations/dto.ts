import type {
  CelebrationDoc,
  CelebrationEventDoc,
  ContributionDoc,
  GiftGoalDoc,
  GuestDoc,
  RegistryItemDoc,
  ReservationDoc,
  RsvpDoc,
} from '../../db/types.js';
import { isoOrNull } from '../../lib/time.js';
import type { CelebrationRole } from './access.js';
import type { GiftGoalDto, PledgeDto, PublicGiftGoalDto, PublicPledgeDto } from './gift-schemas.js';
import type { GuestDto } from './guest-schemas.js';
import type { PublicInvitationDto } from './media-schemas.js';
import type {
  PublicRegistryItemDto,
  PublicReservationDto,
  RegistryItemDto,
  ReservationDto,
} from './registry-schemas.js';
import type { PublicRsvpDto, RsvpDto } from './rsvp-schemas.js';
import {
  type CelebrationDto,
  type CelebrationEventDto,
  CONTRIBUTOR_VISIBILITY,
  type PublicCelebrationDto,
  type PublicEventDto,
} from './schemas.js';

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
    upi: {
      upiId: c.upi?.upiId ?? null,
      payeeName: c.upi?.payeeName ?? null,
      qrMediaId: c.upi?.qrMediaId?.toHexString() ?? null,
    },
    contributorVisibility: c.contributorVisibility ?? CONTRIBUTOR_VISIBILITY,
    cover: c.cover?.mediaId ? { mediaId: c.cover.mediaId.toHexString() } : null,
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
    invitation: {
      mode: e.invitation?.mode ?? 'template',
      mediaIds: (e.invitation?.mediaIds ?? []).map((m) => m.toHexString()),
    },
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

/** A public event with its invitation (stage 10: loadPublicSiteMedia builds it, signed URLs included). */
export function toPublicEventDto(e: CelebrationEventDoc, invitation: PublicInvitationDto): PublicEventDto {
  return { ...publicEventFields(e), invitation };
}

function publicEventFields(e: CelebrationEventDoc): Omit<PublicEventDto, 'invitation'> {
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

// --- gift registry (stage 6) -----------------------------------------------------------------------

/** Units still to reserve: derived from the counters, never stored. */
export function remainingOf(i: Pick<RegistryItemDoc, 'quantityRequired' | 'quantityReserved'>): number {
  return Math.max(0, i.quantityRequired - i.quantityReserved);
}

export function toRegistryItemDto(i: RegistryItemDoc): RegistryItemDto {
  const remaining = remainingOf(i);
  return {
    id: i._id.toHexString(),
    celebrationId: i.celebrationId.toHexString(),
    name: i.name,
    description: i.description ?? null,
    imageUrl: i.imageUrl ?? null,
    imageMediaId: i.imageMediaId?.toHexString() ?? null,
    productUrl: i.productUrl ?? null,
    pricePaise: i.pricePaise ?? null,
    quantityRequired: i.quantityRequired,
    quantityReserved: i.quantityReserved,
    quantityDelivered: i.quantityDelivered,
    remaining,
    fullyReserved: remaining === 0,
    status: i.status,
    order: i.order,
    version: i.version,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

/** What any visitor sees: availability only. Built field by field so no count per person slips in. */
export function toPublicRegistryItemDto(i: RegistryItemDoc): PublicRegistryItemDto {
  const remaining = remainingOf(i);
  return {
    id: i._id.toHexString(),
    name: i.name,
    description: i.description ?? null,
    imageUrl: i.imageUrl ?? null,
    productUrl: i.productUrl ?? null,
    pricePaise: i.pricePaise ?? null,
    quantityRequired: i.quantityRequired,
    remaining,
    status: remaining === 0 ? 'fully_reserved' : 'available',
  };
}

/** The couple's view: never the manage token's hash or the idempotency key. */
export function toReservationDto(r: ReservationDoc): ReservationDto {
  return {
    id: r._id.toHexString(),
    celebrationId: r.celebrationId.toHexString(),
    itemId: r.itemId.toHexString(),
    guestId: r.guestId.toHexString(),
    quantity: r.quantity,
    status: r.status,
    via: r.via,
    note: r.note ?? null,
    cancelledBy: r.cancelledBy ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** A guest's own reservation. */
export function toPublicReservationDto(r: ReservationDoc, itemName: string): PublicReservationDto {
  return {
    id: r._id.toHexString(),
    itemId: r.itemId.toHexString(),
    itemName,
    quantity: r.quantity,
    status: r.status,
  };
}

// --- money gifts (stages 7–8) ----------------------------------------------------------------------

export function toGiftGoalDto(g: GiftGoalDoc): GiftGoalDto {
  return {
    id: g._id.toHexString(),
    celebrationId: g.celebrationId.toHexString(),
    title: g.title,
    description: g.description ?? null,
    imageUrl: g.imageUrl ?? null,
    imageMediaId: g.imageMediaId?.toHexString() ?? null,
    targetPaise: g.targetPaise ?? null,
    confirmedPaise: g.confirmedPaise,
    status: g.status,
    progressDisplay: g.progressDisplay,
    order: g.order,
    version: g.version,
    createdAt: g.createdAt.toISOString(),
    updatedAt: g.updatedAt.toISOString(),
  };
}

/**
 * What any visitor sees of a goal (decision D6): built field by field, so no pledge count, name,
 * amount or pending sum can slip in. Progress counts only RECEIVED pledges (confirmedPaise) and
 * follows the couple's progressDisplay; percent is an integer 0–100 rounded down, null without a target.
 */
export function toPublicGiftGoalDto(g: GiftGoalDoc): PublicGiftGoalDto {
  const target = g.targetPaise ?? null;
  let progress: PublicGiftGoalDto['progress'] = null;
  if (g.progressDisplay === 'amount') {
    progress = { confirmedPaise: g.confirmedPaise, targetPaise: target };
  } else if (g.progressDisplay === 'percent' && target !== null && target > 0) {
    progress = { percent: Math.min(100, Math.max(0, Math.floor((g.confirmedPaise * 100) / target))) };
  }
  return {
    id: g._id.toHexString(),
    title: g.title,
    description: g.description ?? null,
    imageUrl: g.imageUrl ?? null,
    // In percent mode the target stays private: target × percent would reveal the confirmed amount.
    targetPaise: g.progressDisplay === 'percent' ? null : target,
    closed: g.status === 'closed',
    progress,
  };
}

/** The couple's view: never the manage token's hash or the idempotency key. */
export function toPledgeDto(p: ContributionDoc): PledgeDto {
  return {
    id: p._id.toHexString(),
    celebrationId: p.celebrationId.toHexString(),
    goalId: p.goalId?.toHexString() ?? null,
    guestId: p.guestId?.toHexString() ?? null,
    amountPaise: p.amountPaise,
    message: p.message ?? null,
    guestReference: p.guestReference ?? null,
    method: p.method,
    status: p.status,
    via: p.via,
    decidedBy: p.decidedBy?.toHexString() ?? null,
    decidedAt: isoOrNull(p.decidedAt ?? null),
    version: p.version,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** A guest's own pledge (goalTitle null = General gift). */
export function toPublicPledgeDto(p: ContributionDoc, goalTitle: string | null): PublicPledgeDto {
  return {
    id: p._id.toHexString(),
    goalId: p.goalId?.toHexString() ?? null,
    goalTitle,
    amountPaise: p.amountPaise,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
  };
}
