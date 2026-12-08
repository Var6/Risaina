import { z } from 'zod';
import { HHmm, IdString, IsoDateTime, IsoDateTimeNullable, ProfileTimeZone } from '../shared/schemas.js';
import { PublicInvitation, PublicSiteMediaFields } from './media-schemas.js';
import { isValidSlug } from './slugs.js';
import { isKnownTemplate, TEMPLATE_IDS } from './templates.js';

/** Celebrations per owner (POST beyond it: 409 limit_reached). */
export const MAX_CELEBRATIONS_PER_OWNER = 20;
/** Events per celebration (POST beyond it: 409 limit_reached). */
export const MAX_EVENTS_PER_CELEBRATION = 30;
export const MAX_SCHEDULE_ITEMS = 30;
/** templateSettings: serialized size, nesting depth and array length bounds. */
export const MAX_TEMPLATE_SETTINGS_CHARS = 10_000;
const MAX_TEMPLATE_SETTINGS_DEPTH = 6;
const MAX_TEMPLATE_SETTINGS_ARRAY = 100;
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
export const DEFAULT_TEMPLATE_ID = 'classic';
/**
 * Decision D6: contributors are anonymous to other guests (no names, no amounts, no lists), enforced by
 * the server. The only value there is; a new one needs a deliberate decision and a code change here.
 */
export const CONTRIBUTOR_VISIBILITY = 'anonymous';

// --- fields -------------------------------------------------------------------------------------

export const Slug = z
  .string()
  .refine(
    isValidSlug,
    'must be 3–50 characters: a–z, 0–9 and single dashes, not starting or ending with a dash',
  )
  .meta({ example: 'aanya-kabir' });

const Title = z.string().trim().min(1).max(120);
const PartnerName = z.string().trim().min(1).max(60);
const LongText = z.string().max(4000).nullable().meta({ description: '≤ 4000; blank is stored as null' });
const ShortText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .meta({ description: `≤ ${max}; blank is stored as null` });
const ExpectedVersion = z
  .number()
  .int()
  .min(1)
  .meta({ description: 'When given and not the current version: 409 version_conflict' });

/** ISO-8601 date-time with a `Z` or an offset (`2026-12-20T18:30:00+05:30`); answered in UTC. */
const DateTimeInput = z.iso.datetime({ offset: true }).meta({
  description: 'ISO-8601 with Z or an offset; returned as UTC',
  example: '2026-12-20T13:00:00.000Z',
});

const TemplateId = z
  .string()
  .refine(isKnownTemplate, `must be one of the available templates (${TEMPLATE_IDS.join(', ')})`)
  .meta({
    description:
      `A free template: ${TEMPLATE_IDS.join(', ')}. A premium ("Coming soon") one: 409 ` +
      'template_coming_soon; an unknown id: 400 validation_failed',
  });

const SETTINGS_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/** Free-form per template, but bounded: plain JSON, keys of [A-Za-z0-9_-], depth ≤ 6, ≤ 10,000 chars. */
function settingsIssue(value: unknown, depth: number, path: string): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : `${path} must be a finite number`;
  if (depth >= MAX_TEMPLATE_SETTINGS_DEPTH) return `${path} is nested too deeply`;
  if (Array.isArray(value)) {
    if (value.length > MAX_TEMPLATE_SETTINGS_ARRAY) return `${path} has too many items`;
    for (let i = 0; i < value.length; i++) {
      const issue = settingsIssue(value[i], depth + 1, `${path}/${i}`);
      if (issue) return issue;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (!SETTINGS_KEY.test(k)) return `${path}: keys must be 1–64 characters of A–Z, a–z, 0–9, _ and -`;
      const issue = settingsIssue(v, depth + 1, `${path}/${k}`);
      if (issue) return issue;
    }
    return null;
  }
  return `${path} must be JSON`;
}

const TemplateSettings = z
  .record(z.string(), z.unknown())
  .superRefine((value, ctx) => {
    const issue = settingsIssue(value, 0, 'templateSettings');
    if (issue) ctx.addIssue({ code: 'custom', message: issue });
    else if (JSON.stringify(value).length > MAX_TEMPLATE_SETTINGS_CHARS) {
      ctx.addIssue({
        code: 'custom',
        message: `templateSettings is over ${MAX_TEMPLATE_SETTINGS_CHARS} characters`,
      });
    }
  })
  .meta({
    description:
      'Per template: plain JSON, depth ≤ 6, ≤ 10,000 characters. classic knows accent ' +
      '(rose | marigold | emerald | royal | plum | slate), headingStyle (serif | sans), showCountdown and ' +
      'showSchedule (booleans); all optional, unknown keys kept.',
  });

const MapUrl = z
  .string()
  .max(2000)
  .refine((s) => {
    if (!s.startsWith('https://')) return false;
    try {
      return new URL(s).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an https:// URL')
  .nullable();

const VenueInput = z
  .object({
    name: ShortText(300).optional(),
    address: ShortText(300).optional(),
    mapUrl: MapUrl.optional().meta({ description: 'https://, ≤ 2000' }),
  })
  .strict()
  .meta({ description: 'Fields left out keep their value (on create: null)' });

const ScheduleItemInput = z
  .object({
    time: HHmm,
    title: Title,
    note: ShortText(500).optional(),
  })
  .strict();

const Schedule = z.array(ScheduleItemInput).max(MAX_SCHEDULE_ITEMS);

const EventKind = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, 'must be lowercase letters, digits and _ (1–32), starting with a letter')
  .meta({
    description:
      'Open set: engagement | haldi | mehendi | sangeet | wedding | reception | anniversary | honeymoon | custom | …',
    example: 'haldi',
  });

/** Stage 7: the couple's own UPI ID (where money gifts go). Exactly the contract's pattern. */
export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$/;
export const MAX_PAYEE_NAME = 80;

const UpiInput = z
  .object({
    upiId: z
      .string()
      .trim()
      .max(330)
      .refine((s) => s === '' || UPI_ID_PATTERN.test(s), 'must be a UPI ID like name@bank')
      .nullable()
      .optional()
      .meta({
        description:
          'The couple’s own UPI ID, ^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$; blank or null clears it',
        example: 'mira.arjun@okaxis',
      }),
    payeeName: z
      .string()
      .trim()
      .max(MAX_PAYEE_NAME)
      .nullable()
      .optional()
      .meta({ description: `The name UPI apps show, ≤ ${MAX_PAYEE_NAME}; blank or null clears it` }),
  })
  .strict()
  .meta({
    description:
      'Fields left out keep their value. The QR is set only through POST …/upi-qr/complete and removed ' +
      'through DELETE …/upi-qr. Clearing the UPI ID while money gifts are on and there is no QR: 409 upi_missing',
  });

// --- request bodies -------------------------------------------------------------------------------

export const CreateCelebrationBody = z
  .object({
    title: Title,
    partnerNames: z.object({ a: PartnerName, b: PartnerName }).strict(),
    slug: Slug.optional().meta({
      description: 'Default: derived from the partner names (aanya-kabir, aanya-kabir-2, …)',
    }),
    timeZone: ProfileTimeZone.optional().meta({ description: `IANA; default ${DEFAULT_TIME_ZONE}` }),
    story: LongText.optional(),
    templateId: TemplateId.optional().meta({
      description:
        `Stage 11; default ${DEFAULT_TEMPLATE_ID}. A premium ("Coming soon") template: 409 ` +
        'template_coming_soon; an unknown id: 400 validation_failed',
    }),
  })
  .strict();

export const PatchCelebrationBody = z
  .object({
    title: Title.optional(),
    partnerNames: z
      .object({ a: PartnerName.optional(), b: PartnerName.optional() })
      .strict()
      .optional()
      .meta({ description: 'Names left out keep their value' }),
    slug: Slug.optional().meta({ description: 'Only while not published (409 slug_locked otherwise)' }),
    story: LongText.optional(),
    personalLinks: z.boolean().optional(),
    presence: z
      .object({ enabled: z.boolean().optional(), message: ShortText(500).optional() })
      .strict()
      .optional()
      .meta({ description: 'Fields left out keep their value' }),
    gifts: z
      .object({ money: z.boolean().optional(), physical: z.boolean().optional() })
      .strict()
      .optional()
      .meta({
        description:
          'Fields left out keep their value. money: true needs a UPI ID or QR (after this change): 409 upi_missing',
      }),
    upi: UpiInput.optional(),
    contributorVisibility: z
      .literal(CONTRIBUTOR_VISIBILITY, { error: "must be 'anonymous'" })
      .optional()
      .meta({
        description:
          "Only 'anonymous' (decision D6: other guests never see who gave or how much). Any other value: 400 validation_failed",
      }),
    timeZone: ProfileTimeZone.optional(),
    templateId: TemplateId.optional(),
    templateSettings: TemplateSettings.optional().meta({ description: 'Replaces the stored settings' }),
    cover: z
      .null()
      .optional()
      .meta({
        description:
          "Stage 10: null goes back to the template's own artwork and deletes the cover item. A cover is set by " +
          'completing or adding a cover item (the media routes), never here',
      }),
    expectedVersion: ExpectedVersion.optional(),
  })
  .strict();

export const CreateEventBody = z
  .object({
    kind: EventKind,
    title: Title,
    startsAt: DateTimeInput,
    description: LongText.optional(),
    endsAt: DateTimeInput.nullable().optional().meta({ description: 'On or after startsAt' }),
    venue: VenueInput.optional(),
    schedule: Schedule.optional().meta({ description: `At most ${MAX_SCHEDULE_ITEMS}; default []` }),
    dressCode: ShortText(300).optional(),
    slug: Slug.optional().meta({ description: 'Default: from the kind (haldi, wedding-2, …)' }),
    rsvpOpen: z.boolean().optional().meta({ description: 'Default false' }),
    rsvpDeadline: DateTimeInput.nullable().optional(),
  })
  .strict();

export const PatchEventBody = z
  .object({
    kind: EventKind.optional(),
    title: Title.optional(),
    startsAt: DateTimeInput.optional(),
    description: LongText.optional(),
    endsAt: DateTimeInput.nullable().optional(),
    venue: VenueInput.optional(),
    schedule: Schedule.optional().meta({ description: 'Replaces the whole schedule' }),
    dressCode: ShortText(300).optional(),
    slug: Slug.optional(),
    rsvpOpen: z.boolean().optional(),
    rsvpDeadline: DateTimeInput.nullable().optional(),
    invitation: z
      .object({
        mode: z.enum(['template', 'media']).meta({
          description:
            "template: the design's own invitation; media: the couple's uploads and links (needs at least one " +
            'ready item: 409 invitation_empty)',
        }),
      })
      .strict()
      .optional()
      .meta({
        description: 'Stage 10. Items are added through the media routes (album invitation, this eventId)',
      }),
    expectedVersion: ExpectedVersion.optional(),
  })
  .strict();

export const ReorderEventsBody = z
  .object({
    ids: z
      .array(IdString)
      .max(MAX_EVENTS_PER_CELEBRATION)
      .meta({ description: 'Every event id of the celebration exactly once, in the new order' }),
  })
  .strict();

export const SlugAvailableQuery = z.object({ slug: Slug });
export const CelebrationParams = z.object({ id: IdString });
export const EventParams = z.object({ id: IdString, eventId: IdString });
export const PublicCelebrationParams = z.object({ slug: z.string().min(1).max(200) });
export const PublicEventParams = z.object({
  slug: z.string().min(1).max(200),
  eventSlug: z.string().min(1).max(200),
});

export type CreateCelebrationInput = z.infer<typeof CreateCelebrationBody>;
export type PatchCelebrationInput = z.infer<typeof PatchCelebrationBody>;
export type CreateEventInput = z.infer<typeof CreateEventBody>;
export type PatchEventInput = z.infer<typeof PatchEventBody>;

// --- responses -------------------------------------------------------------------------------------

const PartnerNames = z.object({ a: z.string(), b: z.string() });
const Presence = z.object({ enabled: z.boolean(), message: z.string().nullable() });
const Gifts = z.object({ money: z.boolean(), physical: z.boolean() });
const Upi = z
  .object({
    upiId: z.string().nullable(),
    payeeName: z.string().nullable(),
    qrMediaId: IdString.nullable().meta({
      description: 'The uploaded QR (GET …/upi-qr gives a signed URL to show it); null when none',
    }),
  })
  .meta({ description: 'Stage 7: the couple’s own UPI, where money gifts go' });
const Venue = z.object({
  name: z.string().nullable(),
  address: z.string().nullable(),
  mapUrl: z.string().nullable(),
});
const ScheduleItem = z.object({ time: z.string(), title: z.string(), note: z.string().nullable() });
const SettingsOut = z.record(z.string(), z.unknown());

export const Celebration = z
  .object({
    id: IdString,
    ownerUserId: IdString,
    role: z.enum(['owner', 'partner']).meta({ description: "The caller's role" }),
    slug: z.string(),
    title: z.string(),
    partnerNames: PartnerNames,
    story: z.string().nullable(),
    status: z.string().meta({ description: "'draft' | 'published' | 'archived' (tolerate unknown values)" }),
    templateId: z.string(),
    templateSettings: SettingsOut,
    personalLinks: z.boolean(),
    presence: Presence,
    gifts: Gifts,
    upi: Upi,
    contributorVisibility: z.string().meta({
      description:
        "Stage 9: always 'anonymous' (decision D6; tolerate unknown values). Older sites without it read as 'anonymous'",
    }),
    cover: z.object({ mediaId: IdString }).nullable().meta({
      description: "Stage 10: the cover item (GET media?album=cover shows it); null: the template's artwork",
    }),
    timeZone: z.string(),
    publishedAt: IsoDateTimeNullable,
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'Celebration' });

export const CelebrationEvent = z
  .object({
    id: IdString,
    celebrationId: IdString,
    slug: z.string(),
    kind: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    startsAt: IsoDateTime,
    endsAt: IsoDateTimeNullable,
    venue: Venue,
    schedule: z.array(ScheduleItem),
    dressCode: z.string().nullable(),
    rsvpOpen: z.boolean(),
    rsvpDeadline: IsoDateTimeNullable,
    invitation: z
      .object({
        mode: z.string().meta({ description: "'template' | 'media' (tolerate unknown values)" }),
        mediaIds: z.array(IdString).meta({ description: 'The ready invitation items, in album order' }),
      })
      .meta({ description: "Stage 10. Older events read as { mode: 'template', mediaIds: [] }" }),
    order: z.number().int(),
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'CelebrationEvent' });

/** Guest-safe: no ids, owner or version. */
export const PublicCelebration = z
  .object({
    slug: z.string(),
    title: z.string(),
    partnerNames: PartnerNames,
    story: z.string().nullable(),
    templateId: z.string(),
    templateSettings: SettingsOut,
    presence: Presence,
    gifts: Gifts,
    timeZone: z.string(),
    publishedAt: IsoDateTimeNullable,
  })
  .meta({ id: 'PublicCelebration' });

export const PublicEvent = z
  .object({
    slug: z.string(),
    kind: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    startsAt: IsoDateTime,
    endsAt: IsoDateTimeNullable,
    venue: Venue,
    schedule: z.array(ScheduleItem),
    dressCode: z.string().nullable(),
    rsvpOpen: z.boolean(),
    rsvpDeadline: IsoDateTimeNullable,
    invitation: PublicInvitation,
  })
  .meta({ id: 'PublicEvent' });

export type CelebrationDto = z.infer<typeof Celebration>;
export type CelebrationEventDto = z.infer<typeof CelebrationEvent>;
export type PublicCelebrationDto = z.infer<typeof PublicCelebration>;
export type PublicEventDto = z.infer<typeof PublicEvent>;

export const CelebrationListResponse = z.object({ items: z.array(Celebration) });
export const CelebrationResponse = z.object({ celebration: Celebration });
export const CelebrationDetailResponse = z.object({
  celebration: Celebration,
  events: z.array(CelebrationEvent),
});
export const EventResponse = z.object({ event: CelebrationEvent });
export const EventListResponse = z.object({ events: z.array(CelebrationEvent) });
export const SlugAvailableResponse = z.object({
  available: z.boolean(),
  suggestion: Slug.optional().meta({
    description: 'A free address close to the one asked for (when not available)',
  }),
});
export const PublicCelebrationResponse = z.object({
  celebration: PublicCelebration,
  events: z.array(PublicEvent),
  ...PublicSiteMediaFields,
});
export const PublicEventResponse = z.object({
  celebration: PublicCelebration,
  event: PublicEvent,
  ...PublicSiteMediaFields,
});
export const TemplateListResponse = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        tier: z.string().meta({ description: "'free' | 'premium' (tolerate unknown values)" }),
        selectable: z
          .boolean()
          .meta({ description: 'Accepted as templateId on create and PATCH (free templates only)' }),
        comingSoon: z.boolean().meta({
          description: 'Stage 11: a premium preview that cannot be selected yet (409 template_coming_soon)',
        }),
      }),
    ),
  })
  .meta({ id: 'TemplateList' });

/** One owned celebration with its events, as in GET /me/export. */
export const CelebrationExport = z.object({ celebration: Celebration, events: z.array(CelebrationEvent) });
