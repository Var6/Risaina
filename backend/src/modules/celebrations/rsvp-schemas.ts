import { z } from 'zod';
import { GIFT_INTENTS, RSVP_STATUSES } from '../../db/types.js';
import { IdString, IsoDateTime } from '../shared/schemas.js';

/**
 * Stage 5: guests and RSVP (docs/specs/2026-12-07-stage5-contract.md). Kept free of imports from
 * guest-schemas.ts, which imports the RSVP shapes from here for the personal page and the export.
 */

/** The most people one answer can bring (the guest's partySizeMax is 1–20 as well). */
export const MAX_RSVP_PARTY_SIZE = 20;
/** A public RSVP (no personal link) brings at most this many people per event. */
export const MAX_PUBLIC_PARTY_SIZE = 10;
export const MAX_RSVP_MESSAGE = 500;
export const MAX_RSVP_DIETARY = 200;
/** Answers per submission: one per event at most (a celebration has at most 30 events). */
export const MAX_RESPONSES_PER_SUBMIT = 30;
export const RSVP_PAGE_DEFAULT = 100;
export const RSVP_PAGE_MAX = 200;
/** Rows per POST /celebrations/:id/guests/import. */
export const MAX_IMPORT_ROWS = 500;
/** Response tokens of public RSVPs: 24 random bytes in base64url (32 characters), stored as SHA-256. */
export const RESPONSE_TOKEN_BYTES = 24;
export const RESPONSE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export const RsvpStatus = z.enum(RSVP_STATUSES).meta({ description: 'attending | declined | maybe' });
export const GiftIntent = z
  .enum(GIFT_INTENTS)
  .meta({ description: "none | physical | money | undecided (default 'undecided')" });

const OptionalNote = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .meta({ description: `≤ ${max}; blank is stored as null` });

const answerFields = (maxPartySize: number) => ({
  status: RsvpStatus,
  partySize: z
    .number()
    .int()
    .min(0)
    .max(maxPartySize)
    .meta({
      description:
        `People coming, 0–${maxPartySize}. 0 only when declined (a declined answer is stored with 0). ` +
        'On a personal link at most the guest’s partySizeMax.',
    }),
  giftIntent: GiftIntent.optional(),
  message: OptionalNote(MAX_RSVP_MESSAGE),
  dietary: OptionalNote(MAX_RSVP_DIETARY),
});

const EventSlugField = z
  .string()
  .min(1)
  .max(200)
  .meta({ description: 'The event’s slug', example: 'wedding' });

const responseItem = (maxPartySize: number) =>
  z.object({ eventSlug: EventSlugField, ...answerFields(maxPartySize) }).strict();

const responsesList = (maxPartySize: number) =>
  z
    .array(responseItem(maxPartySize))
    .min(1)
    .max(MAX_RESPONSES_PER_SUBMIT)
    .meta({ description: 'One answer per event (each eventSlug at most once)' });

const Honeypot = z.string().max(2000).optional().meta({
  description: 'Honeypot: leave empty. When filled, the server answers as usual and stores nothing',
});

export const PersonalRsvpBody = z
  .object({
    token: z.string().min(1).max(200).meta({ description: 'The personal link token (from /i/{token})' }),
    responses: responsesList(MAX_RSVP_PARTY_SIZE),
    website: Honeypot,
  })
  .strict();

const PublicName = z.string().trim().min(1).max(120);
const PublicPhone = z.string().trim().max(30).nullable().optional();
const PublicEmail = z
  .string()
  .trim()
  .max(254)
  .refine((s) => s === '' || z.email().safeParse(s).success, 'must be a valid email address')
  .nullable()
  .optional();

export const PublicRsvpBody = z
  .object({
    slug: z.string().min(1).max(200).meta({ description: 'The site’s slug' }),
    name: PublicName,
    phone: PublicPhone.meta({ description: '≤ 30. Phone or email is required' }),
    email: PublicEmail.meta({ description: '≤ 254, a valid address. Phone or email is required' }),
    responses: responsesList(MAX_PUBLIC_PARTY_SIZE),
    responseToken: z.string().max(200).optional().meta({
      description:
        'The token a previous reply returned: updates that guest’s answers. An unknown one starts a new reply',
    }),
    website: Honeypot,
  })
  .strict()
  .superRefine((body, ctx) => {
    const hasPhone = typeof body.phone === 'string' && body.phone.trim() !== '';
    const hasEmail = typeof body.email === 'string' && body.email.trim() !== '';
    if (!hasPhone && !hasEmail) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'phone or email is required' });
    }
  });

export const MyRsvpQuery = z.object({
  slug: z.string().min(1).max(200),
  token: z.string().min(1).max(200).meta({ description: 'The response token of POST /public/rsvp' }),
});

export type PersonalRsvpInput = z.infer<typeof PersonalRsvpBody>;
export type PublicRsvpInput = z.infer<typeof PublicRsvpBody>;
export type RsvpAnswerInput = z.infer<ReturnType<typeof responseItem>>;

/** What a guest may see of their own answer: no ids, no other guests. */
export const PublicRsvp = z
  .object({
    eventSlug: z.string(),
    status: z.string().meta({ description: 'attending | declined | maybe (tolerate unknown values)' }),
    partySize: z.number().int(),
    giftIntent: z.string().meta({ description: 'none | physical | money | undecided' }),
    message: z.string().nullable(),
    dietary: z.string().nullable(),
    respondedAt: IsoDateTime.meta({ description: 'The first answer' }),
    updatedAt: IsoDateTime.meta({ description: 'The latest change' }),
  })
  .meta({ id: 'PublicRsvp' });

export type PublicRsvpDto = z.infer<typeof PublicRsvp>;

const PublicResponses = z
  .array(PublicRsvp)
  .meta({ description: 'The guest’s answers, in the site’s event order (events not answered are absent)' });

export const PersonalRsvpResponse = z.object({ responses: PublicResponses });
export const PublicRsvpResponse = z.object({
  responseToken: z
    .string()
    .meta({ description: '32 characters. Keep it (localStorage) to show or change this reply later' }),
  responses: PublicResponses,
});
export const MyRsvpResponse = z.object({
  guest: z.object({ name: z.string() }),
  responses: PublicResponses,
});

// --- owner side ------------------------------------------------------------------------------------

/** The couple's view of one answer. */
export const Rsvp = z
  .object({
    id: IdString,
    celebrationId: IdString,
    eventId: IdString,
    guestId: IdString,
    status: z.string().meta({ description: 'attending | declined | maybe (tolerate unknown values)' }),
    partySize: z.number().int(),
    giftIntent: z.string().meta({ description: 'none | physical | money | undecided' }),
    message: z.string().nullable(),
    dietary: z.string().nullable(),
    via: z.string().meta({ description: "'personal' (personal link or recorded by the couple) | 'public'" }),
    respondedAt: IsoDateTime.meta({ description: 'The first answer' }),
    updatedAt: IsoDateTime.meta({ description: 'The latest change' }),
    version: z.number().int(),
  })
  .meta({ id: 'Rsvp' });

export type RsvpDto = z.infer<typeof Rsvp>;

export const RsvpGuest = z
  .object({
    id: IdString,
    name: z.string(),
    household: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    source: z.string().meta({ description: 'manual | import | public_rsvp (tolerate unknown values)' }),
    possibleDuplicateOf: IdString.nullable().meta({
      description:
        'A public reply that looks like this existing guest (same name and phone or email); never merged',
    }),
    possibleDuplicateOfName: z
      .string()
      .nullable()
      .meta({ description: 'The name of that guest, for "Possible duplicate of {name}"' }),
  })
  .meta({ id: 'RsvpGuest' });

export const RsvpListQuery = z.object({
  eventId: IdString.optional(),
  status: RsvpStatus.optional(),
  cursor: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(RSVP_PAGE_MAX).default(RSVP_PAGE_DEFAULT),
});

export const RsvpListResponse = z.object({
  items: z.array(z.object({ rsvp: Rsvp, guest: RsvpGuest })),
  nextCursor: z
    .string()
    .nullable()
    .meta({ description: 'Pass as ?cursor= for the next page; null at the end' }),
});

export const RsvpEventStats = z
  .object({
    eventId: IdString,
    invitedGuests: z
      .number()
      .int()
      .meta({ description: 'Guests whose eventIds include the event ([] = all)' }),
    invitedPeople: z.number().int().meta({ description: 'Sum of those guests’ partySizeMax' }),
    responded: z.number().int().meta({ description: 'Answers for the event (attending + declined + maybe)' }),
    attending: z.number().int(),
    attendingPeople: z.number().int().meta({ description: 'Sum of partySize over attending answers' }),
    declined: z.number().int(),
    maybe: z.number().int(),
    noReply: z.number().int().meta({ description: 'Invited guests with no answer for the event' }),
  })
  .meta({ id: 'RsvpEventStats' });

export const RsvpStatsResponse = z.object({
  events: z.array(RsvpEventStats).meta({ description: 'One per event, in the site’s order' }),
});

export const OwnerRsvpParams = z.object({ id: IdString, guestId: IdString, eventId: IdString });
export const RsvpIdParams = z.object({ id: IdString, rsvpId: IdString });

export const OwnerRsvpBody = z.object(answerFields(MAX_RSVP_PARTY_SIZE)).strict().meta({
  description: 'An answer the couple got another way (phone, in person); stored with via: personal',
});

export type OwnerRsvpInput = z.infer<typeof OwnerRsvpBody>;

export const RsvpResponse = z.object({ rsvp: Rsvp });

// --- import ------------------------------------------------------------------------------------------

export const ImportBody = z
  .object({
    rows: z
      .array(z.record(z.string(), z.unknown()))
      .min(1)
      .max(MAX_IMPORT_ROWS)
      .meta({
        description:
          `1–${MAX_IMPORT_ROWS} rows: { name, phone?, email?, household?, partySizeMax?, events?: string[] ` +
          '(event slugs or titles, any case), notes? }. Each row is checked on its own: a bad row is skipped ' +
          'with a reason, the others still count. Phone and partySizeMax may be numbers or text.',
      }),
    dryRun: z.boolean().meta({ description: 'true: report what would happen and write nothing' }),
  })
  .strict();

export const ImportResponse = z.object({
  dryRun: z.boolean(),
  created: z.number().int().meta({ description: 'Guests created (or that would be, on a dry run)' }),
  skipped: z
    .array(z.object({ row: z.number().int(), reason: z.string() }))
    .meta({ description: 'Rows not imported; row is the 0-based index in rows' }),
  duplicates: z
    .array(
      z.object({
        row: z.number().int(),
        guestId: IdString.nullable().meta({ description: 'The existing guest it matches' }),
        duplicateOfRow: z
          .number()
          .int()
          .nullable()
          .meta({ description: 'Or the earlier row of this batch it matches (guestId is then null)' }),
      }),
    )
    .meta({ description: 'Rows skipped because they match a guest (same name and phone or email)' }),
});

export type ImportResult = z.infer<typeof ImportResponse>;
