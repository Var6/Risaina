import { z } from 'zod';
import { IdString, IsoDateTime, IsoDateTimeNullable } from '../shared/schemas.js';
import { PublicSiteMediaFields } from './media-schemas.js';
import { PublicRsvp, Rsvp } from './rsvp-schemas.js';
import { CelebrationExport, MAX_EVENTS_PER_CELEBRATION, PublicCelebration, PublicEvent } from './schemas.js';

/** Guests per celebration (POST beyond it: 409 limit_reached). */
export const MAX_GUESTS_PER_CELEBRATION = 2000;
export const MAX_PARTY_SIZE = 20;
export const GUEST_PAGE_DEFAULT = 100;
export const GUEST_PAGE_MAX = 200;
/** Personal link tokens: 24 random bytes in base64url. */
export const INVITE_TOKEN_BYTES = 24;
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

const Name = z.string().trim().min(1).max(120);
/** Optional text: blank is stored as null; null clears it. */
const OptionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .meta({ description: `≤ ${max}; blank is stored as null` });

const GuestEmail = z
  .string()
  .trim()
  .max(254)
  .refine((s) => s === '' || z.email().safeParse(s).success, 'must be a valid email address')
  .nullable()
  .meta({ description: '≤ 254, a valid address; blank is stored as null' });

const PartySizeMax = z
  .number()
  .int()
  .min(1)
  .max(MAX_PARTY_SIZE)
  .meta({ description: `1 = one person, more = a family (1–${MAX_PARTY_SIZE})` });

const EventIds = z
  .array(IdString)
  .max(MAX_EVENTS_PER_CELEBRATION)
  .meta({ description: 'Events of this celebration the guest is invited to; [] = all events' });

const ExpectedVersion = z
  .number()
  .int()
  .min(1)
  .meta({ description: 'When given and not the current version: 409 version_conflict' });

export const CreateGuestBody = z
  .object({
    name: Name,
    phone: OptionalText(30).optional(),
    email: GuestEmail.optional(),
    household: OptionalText(120).optional().meta({ description: '≤ 120, e.g. "The Sharma family"' }),
    partySizeMax: PartySizeMax.optional().meta({ description: 'Default 1' }),
    eventIds: EventIds.optional().meta({ description: 'Default [] (all events)' }),
    notes: OptionalText(1000).optional(),
  })
  .strict();

export const PatchGuestBody = z
  .object({
    name: Name.optional(),
    phone: OptionalText(30).optional(),
    email: GuestEmail.optional(),
    household: OptionalText(120).optional(),
    partySizeMax: PartySizeMax.optional(),
    eventIds: EventIds.optional().meta({ description: 'Replaces the whole list; [] = all events' }),
    notes: OptionalText(1000).optional(),
    expectedVersion: ExpectedVersion.optional(),
  })
  .strict();

export const GuestListQuery = z.object({
  cursor: z.string().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(GUEST_PAGE_MAX).default(GUEST_PAGE_DEFAULT),
  q: z
    .string()
    .trim()
    .max(120)
    .optional()
    .meta({ description: 'Only guests whose name or household contains this text (any case)' }),
});

export const GuestParams = z.object({ id: IdString, guestId: IdString });
export const PersonalLinkParams = z.object({ token: z.string().min(1).max(200) });

export type CreateGuestInput = z.infer<typeof CreateGuestBody>;
export type PatchGuestInput = z.infer<typeof PatchGuestBody>;

/** The couple's view of a guest. Never the token or its hash: `hasLink` says whether a link exists. */
export const Guest = z
  .object({
    id: IdString,
    celebrationId: IdString,
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    household: z.string().nullable(),
    partySizeMax: z.number().int(),
    eventIds: z.array(IdString).meta({ description: '[] = all events' }),
    hasLink: z.boolean().meta({ description: 'A personal link exists (it works while personalLinks is on)' }),
    linkCreatedAt: IsoDateTimeNullable.meta({ description: 'When the current personal link was made' }),
    openedAt: IsoDateTimeNullable.meta({ description: 'First open of a personal link' }),
    lastOpenedAt: IsoDateTimeNullable,
    openCount: z.number().int(),
    source: z
      .string()
      .meta({ description: "'manual' | 'import' | 'public_rsvp' (stage 5; tolerate unknown values)" }),
    notes: z.string().nullable(),
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'Guest' });

export type GuestDto = z.infer<typeof Guest>;

/** One owned celebration in GET /me/export: its events and its guest list (by name). */
export const CelebrationExportWithGuests = CelebrationExport.extend({
  guests: z.array(Guest).meta({ description: 'The guest list, by name (no link tokens)' }),
  rsvps: z.array(Rsvp).meta({ description: 'Every answer (stage 5), oldest first' }),
});

export const GuestResponse = z.object({ guest: Guest });
export const GuestListResponse = z.object({
  items: z.array(Guest),
  nextCursor: z
    .string()
    .nullable()
    .meta({ description: 'Pass as ?cursor= for the next page; null at the end' }),
});
export const PersonalLinkResponse = z.object({
  url: z.string().meta({ description: 'PUBLIC_SITE_URL + /i/ + token', example: 'https://risaina.app/i/…' }),
  token: z
    .string()
    .meta({ description: '32 characters of base64url. Shown only here; store it nowhere else' }),
});

/** What the personal page may show about the guest: no contact details, notes or other guests. */
export const PublicGuest = z
  .object({
    name: z.string(),
    household: z.string().nullable(),
    partySizeMax: z.number().int(),
  })
  .meta({ id: 'PublicGuest' });

export const PersonalInvitationResponse = z.object({
  celebration: PublicCelebration,
  events: z
    .array(PublicEvent)
    .meta({ description: "Only the guest's events (all of them when eventIds is [])" }),
  guest: PublicGuest,
  responses: z
    .array(PublicRsvp)
    .meta({ description: "The guest's own answers for these events, in the site's order (stage 5)" }),
  ...PublicSiteMediaFields,
});
