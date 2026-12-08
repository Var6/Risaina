import { z } from 'zod';
import { GIFT_GOAL_STATUSES, PROGRESS_DISPLAYS } from '../../db/types.js';
import { IdString, IsoDateTime } from '../shared/schemas.js';
import { CelebrationExportFull, MANAGE_TOKEN_BYTES, MANAGE_TOKEN_PATTERN } from './registry-schemas.js';
import { Celebration } from './schemas.js';

/**
 * Stages 7–8: money gifts by UPI, pledges and the couple's confirmation
 * (docs/specs/2026-12-08-stage7-8-contract.md).
 *
 * Risaina never processes, holds or moves money. A guest pays the couple's own UPI directly and
 * records a pledge, which starts 'pending'. Only the couple marks it 'received' or 'rejected'.
 */

/** Goals per celebration (POST beyond it: 409 limit_reached). */
export const MAX_GIFT_GOALS = 50;
/** Pledges per celebration: a bound on storage, far above any wedding (409 limit_reached). */
export const MAX_PLEDGES_PER_CELEBRATION = 5_000;
/** ₹1 to ₹10,00,000 per pledge. */
export const MIN_PLEDGE_PAISE = 100;
export const MAX_PLEDGE_PAISE = 100_000_000;
/** A goal's target: at least ₹1, at most ₹10,00,00,000 (a sanity bound). */
export const MIN_TARGET_PAISE = 100;
export const MAX_TARGET_PAISE = 10_000_000_000;
export const MAX_PLEDGE_MESSAGE = 500;
export const MAX_GUEST_REFERENCE = 40;
export const PLEDGE_PAGE_DEFAULT = 100;
export const PLEDGE_PAGE_MAX = 200;
/** Manage tokens, as the registry's: 24 random bytes in base64url (32 characters), stored as SHA-256. */
export const PLEDGE_MANAGE_TOKEN_BYTES = MANAGE_TOKEN_BYTES;
export const PLEDGE_MANAGE_TOKEN_PATTERN = MANAGE_TOKEN_PATTERN;
export const MAX_PLEDGE_MANAGE_TOKENS_PER_QUERY = 50;

/** The UPI QR: these image types, at most 2 MB (checked again on complete). */
export const UPI_QR_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const UPI_QR_MAX_BYTES = 2 * 1024 * 1024;
/** Signed GET URLs of the QR on public pages: 7 days (the longest an R2/S3 presigned URL may live). */
export const UPI_QR_URL_TTL_SECONDS = 7 * 24 * 60 * 60;

const HttpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => {
    if (!s.startsWith('https://')) return false;
    try {
      return new URL(s).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an https:// URL');

const OptionalHttpsUrl = z
  .union([z.literal(''), HttpsUrl])
  .nullable()
  .meta({
    description: 'An external https:// image link (never downloaded), ≤ 2000; blank or null clears it',
  });

const GoalTitle = z.string().trim().min(1).max(120);
const GoalDescription = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .meta({ description: '≤ 1000; blank is stored as null' });
const TargetPaise = z
  .number()
  .int()
  .min(MIN_TARGET_PAISE)
  .max(MAX_TARGET_PAISE)
  .nullable()
  .meta({ description: 'Whole paise, at least 100 (₹1); null = no target' });
const GoalStatusInput = z.enum(GIFT_GOAL_STATUSES).meta({
  description:
    'active | closed (shown with closed: true, takes no new pledges: 409 goal_closed) | hidden (left out of the public page)',
});
const ProgressDisplayInput = z.enum(PROGRESS_DISPLAYS).meta({
  description:
    'What guests see: amount ({ confirmedPaise, targetPaise }), percent ({ percent }, needs a target) or none (null)',
});

export const CreateGoalBody = z
  .object({
    title: GoalTitle,
    description: GoalDescription.optional(),
    imageUrl: OptionalHttpsUrl.optional(),
    targetPaise: TargetPaise.optional(),
    status: GoalStatusInput.optional().meta({ description: "Default 'active'" }),
    progressDisplay: ProgressDisplayInput.optional().meta({ description: "Default 'amount'" }),
  })
  .strict();

export const PatchGoalBody = z
  .object({
    title: GoalTitle.optional(),
    description: GoalDescription.optional(),
    imageUrl: OptionalHttpsUrl.optional(),
    targetPaise: TargetPaise.optional(),
    status: GoalStatusInput.optional(),
    progressDisplay: ProgressDisplayInput.optional(),
    expectedVersion: z
      .number()
      .int()
      .min(1)
      .optional()
      .meta({ description: 'When given and not the current version: 409 version_conflict' }),
  })
  .strict();

export const ReorderGoalsBody = z
  .object({
    goalIds: z
      .array(IdString)
      .max(MAX_GIFT_GOALS)
      .meta({ description: 'Every goal id of the celebration exactly once, in the new order' }),
  })
  .strict();

export const GoalParams = z.object({ id: IdString, goalId: IdString });
export const PledgeParams = z.object({ id: IdString, pledgeId: IdString });

export type CreateGoalInput = z.infer<typeof CreateGoalBody>;
export type PatchGoalInput = z.infer<typeof PatchGoalBody>;

/** The couple's view of a goal. */
export const GiftGoal = z
  .object({
    id: IdString,
    celebrationId: IdString,
    title: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    imageMediaId: IdString.nullable().meta({
      description:
        'Stage 10: an uploaded picture (GET media?album=goal, ownerRef = this goal). Never set together with ' +
        'imageUrl: setting one clears the other',
    }),
    targetPaise: z.number().int().nullable(),
    confirmedPaise: z
      .number()
      .int()
      .meta({ description: 'Sum of the goal’s RECEIVED pledges (only the couple’s confirmation moves it)' }),
    status: z.string().meta({ description: 'active | closed | hidden (tolerate unknown values)' }),
    progressDisplay: z.string().meta({ description: 'amount | percent | none (tolerate unknown values)' }),
    order: z.number().int(),
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'GiftGoal' });

export type GiftGoalDto = z.infer<typeof GiftGoal>;

export const GoalResponse = z.object({ goal: GiftGoal });
export const GoalListResponse = z.object({
  goals: z.array(GiftGoal).meta({ description: 'Every goal, hidden ones included, in order' }),
});

/** The couple's view of a pledge: never the manage token, its hash or the idempotency key. */
export const Pledge = z
  .object({
    id: IdString,
    celebrationId: IdString,
    goalId: IdString.nullable().meta({ description: 'null = General gift' }),
    guestId: IdString.nullable().meta({ description: 'null once the couple deleted the guest' }),
    amountPaise: z.number().int(),
    message: z.string().nullable().meta({ description: 'The guest’s message to the couple' }),
    guestReference: z.string().nullable().meta({
      description: 'What the guest typed to help match the payment (e.g. the last UPI reference digits)',
    }),
    method: z.string().meta({ description: "'upi_direct' (tolerate unknown values)" }),
    status: z
      .string()
      .meta({ description: 'pending | received | rejected | withdrawn (tolerate unknown values)' }),
    via: z.string().meta({ description: 'personal | public' }),
    decidedBy: IdString.nullable().meta({ description: 'The couple member who last changed the status' }),
    decidedAt: IsoDateTime.nullable(),
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'Pledge' });

export type PledgeDto = z.infer<typeof Pledge>;

export const PledgeListQuery = z.object({
  status: z.enum(['pending', 'received', 'rejected', 'withdrawn']).optional(),
  goalId: z
    .union([IdString, z.literal('general')])
    .optional()
    .meta({ description: "A goal id, or 'general' for General gifts (no goal)" }),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(PLEDGE_PAGE_MAX).default(PLEDGE_PAGE_DEFAULT),
});

export const PledgeGuest = z
  .object({
    id: IdString,
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    household: z.string().nullable(),
  })
  .meta({ id: 'PledgeGuest' });

export const PledgeListResponse = z.object({
  items: z.array(
    z.object({
      pledge: Pledge,
      goal: z
        .object({ id: IdString, title: z.string() })
        .nullable()
        .meta({ description: 'null = General gift' }),
      guest: PledgeGuest.nullable().meta({
        description: 'null when the couple has deleted the guest since (the pledge stays, without a name)',
      }),
    }),
  ),
  nextCursor: z
    .string()
    .nullable()
    .meta({ description: 'Pass as ?cursor= for the next page; null at the end' }),
});

export const PatchPledgeBody = z
  .object({
    status: z.enum(['received', 'rejected', 'pending']).meta({
      description:
        'received: the money reached the couple (adds to the goal’s confirmedPaise). rejected: it did not. ' +
        'pending: back to waiting. Check the UPI app or bank statement before confirming.',
    }),
    expectedVersion: z
      .number()
      .int()
      .min(1)
      .optional()
      .meta({ description: 'When given and not the pledge’s current version: 409 version_conflict' }),
  })
  .strict();

export const PledgeResponse = z.object({ pledge: Pledge });

const SummaryCounts = {
  confirmedPaise: z.number().int().meta({ description: 'Sum of RECEIVED pledges' }),
  pendingCount: z.number().int(),
  pendingPaise: z.number().int().meta({ description: 'Sum of pending pledges (never shown to guests)' }),
  receivedCount: z.number().int(),
  rejectedCount: z.number().int(),
  withdrawnCount: z.number().int(),
};

export const GiftSummaryResponse = z.object({
  ...SummaryCounts,
  perGoal: z
    .array(
      z.object({
        goalId: IdString.nullable().meta({ description: 'null = General gift (always last)' }),
        title: z.string().nullable().meta({ description: 'null for General gift' }),
        status: z.string().nullable().meta({ description: 'The goal’s status; null for General gift' }),
        targetPaise: z.number().int().nullable(),
        ...SummaryCounts,
      }),
    )
    .meta({ description: 'Every goal in order (hidden ones included), then General gift' }),
});

export type GiftSummaryDto = z.infer<typeof GiftSummaryResponse>;

// --- UPI QR ----------------------------------------------------------------------------------------

export const UpiQrUploadBody = z
  .object({
    contentType: z
      .string()
      .min(1)
      .max(100)
      .meta({ description: 'image/png | image/jpeg | image/webp (others: 415 unsupported_media)' }),
    size: z
      .number()
      .int()
      .min(1)
      .meta({ description: `Bytes, at most ${UPI_QR_MAX_BYTES} (2 MB; more: 413 payload_too_large)` }),
  })
  .strict();

export const UpiQrUploadResponse = z.object({
  uploadUrl: z.string().meta({ description: 'PUT the file here, with exactly these headers' }),
  mediaId: IdString,
  headers: z.record(z.string(), z.string()),
  expiresAt: IsoDateTime.meta({ description: 'The upload URL stops working then' }),
});

export const UpiQrCompleteBody = z.object({ mediaId: IdString }).strict();

export const UpiQr = z
  .object({
    mediaId: IdString,
    url: z.string().meta({ description: 'A signed GET URL of the image' }),
    expiresAt: IsoDateTime,
  })
  .meta({ id: 'UpiQr' });

export const UpiQrResponse = z.object({
  celebration: Celebration,
  qr: UpiQr.nullable().meta({ description: 'The current QR; null after DELETE' }),
});

export const UpiQrGetResponse = z.object({
  qr: UpiQr.nullable().meta({ description: 'null when no QR is uploaded' }),
});

// --- public ----------------------------------------------------------------------------------------

/** A goal as any visitor sees it: never pledge counts, names, amounts or pending sums. */
export const PublicGiftGoal = z
  .object({
    id: IdString,
    title: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    targetPaise: z.number().int().nullable().meta({
      description: 'null in percent mode, where target × percent would reveal the confirmed amount',
    }),
    closed: z.boolean().meta({ description: 'true: the couple closed it; it takes no new pledges' }),
    progress: z
      .union([
        z.object({ confirmedPaise: z.number().int(), targetPaise: z.number().int().nullable() }),
        z.object({ percent: z.number().int().meta({ description: '0–100, rounded down' }) }),
      ])
      .nullable()
      .meta({
        description:
          'Per progressDisplay: amount → { confirmedPaise, targetPaise }; percent → { percent } (null without ' +
          'a target); none → null. Counts only pledges the couple marked received.',
      }),
  })
  .meta({ id: 'PublicGiftGoal' });

export type PublicGiftGoalDto = z.infer<typeof PublicGiftGoal>;

export const PublicUpi = z
  .object({
    upiId: z.string().nullable(),
    payeeName: z.string().nullable(),
    qrUrl: z
      .string()
      .nullable()
      .meta({ description: 'A 7-day signed GET URL of the couple’s QR; null when none is uploaded' }),
  })
  .meta({ id: 'PublicUpi' });

export const PublicGiftsResponse = z.object({
  upi: PublicUpi,
  goals: z
    .array(PublicGiftGoal)
    .meta({ description: 'Active and closed goals in the couple’s order (hidden ones left out)' }),
});

/** A guest's own pledge. */
export const PublicPledge = z
  .object({
    id: IdString,
    goalId: IdString.nullable().meta({ description: 'null = General gift' }),
    goalTitle: z.string().nullable().meta({ description: 'null = General gift' }),
    amountPaise: z.number().int(),
    status: z.string().meta({
      description:
        'pending (waiting for the couple to confirm) | received | rejected | withdrawn (tolerate unknown values)',
    }),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'PublicPledge' });

export type PublicPledgeDto = z.infer<typeof PublicPledge>;

const Honeypot = z.string().max(2000).optional().meta({
  description: 'Honeypot: leave empty. When filled, the server answers as usual and stores nothing',
});

const PublicEmail = z
  .string()
  .trim()
  .max(254)
  .refine((s) => s === '' || z.email().safeParse(s).success, 'must be a valid email address')
  .nullable()
  .optional();

export const PledgeBody = z
  .object({
    slug: z.string().min(1).max(200).meta({ description: 'The site’s slug' }),
    goalId: IdString.nullable().optional().meta({ description: 'Left out or null: General gift' }),
    amountPaise: z
      .number()
      .int()
      .min(MIN_PLEDGE_PAISE)
      .max(MAX_PLEDGE_PAISE)
      .meta({ description: 'Whole paise, 100 to 10,00,00,000 (₹1 to ₹10,00,000)' }),
    message: z
      .string()
      .trim()
      .max(MAX_PLEDGE_MESSAGE)
      .nullable()
      .optional()
      .meta({ description: `To the couple, ≤ ${MAX_PLEDGE_MESSAGE}; blank is stored as null` }),
    guestReference: z
      .string()
      .trim()
      .max(MAX_GUEST_REFERENCE)
      .nullable()
      .optional()
      .meta({
        description: `≤ ${MAX_GUEST_REFERENCE}, e.g. the last 4–6 digits of the UPI reference; blank is stored as null`,
      }),
    idempotencyKey: z.uuid().meta({
      description:
        'A uuid the browser makes once per "I’ve sent it" and resends on a retry: a repeat returns the first ' +
        'pledge (200, tokens null) instead of recording twice',
    }),
    token: z.string().min(1).max(200).optional().meta({
      description: 'A personal link token: the pledge is that guest’s (name and contact are ignored)',
    }),
    name: z.string().trim().max(120).optional().meta({
      description: 'Public: 1–120, required unless responseToken names a guest of this site',
    }),
    phone: z.string().trim().max(30).nullable().optional().meta({
      description: 'Public: ≤ 30. Phone or email is required unless responseToken names a guest',
    }),
    email: PublicEmail.meta({ description: 'Public: a valid address. Phone or email (as phone)' }),
    responseToken: z.string().max(200).optional().meta({
      description: 'The response token of this browser (RSVP, registry): reuse that guest',
    }),
    website: Honeypot,
  })
  .strict();

export type PledgeInput = z.infer<typeof PledgeBody>;

export const PledgeCreatedResponse = z.object({
  pledge: PublicPledge,
  manageToken: z.string().nullable().meta({
    description:
      '32 characters; keep it (localStorage, per site) to see the status and withdraw. Only in the 201; null on a repeat',
  }),
  responseToken: z
    .string()
    .nullable()
    .meta({
      description:
        'Public pledges: the browser’s response token (the one sent, or a new one for a new guest); keep it as ' +
        'RSVP does. null on personal links and on a repeat',
    }),
});

export const MyPledgesQuery = z.object({
  slug: z.string().min(1).max(200),
  manageTokens: z
    .string()
    .max(2000)
    .optional()
    .meta({ description: `Comma-separated manage tokens (at most ${MAX_PLEDGE_MANAGE_TOKENS_PER_QUERY})` }),
  token: z.string().max(200).optional().meta({ description: 'A personal link token' }),
  responseToken: z.string().max(200).optional().meta({ description: 'The browser’s response token' }),
});

export const MyPledgesResponse = z.object({
  pledges: z
    .array(PublicPledge)
    .meta({ description: 'The visitor’s own pledges, every status, oldest first' }),
});

export const WithdrawBody = z.object({ manageToken: z.string().min(1).max(200) }).strict();

export const PublicPledgeResponse = z.object({ pledge: PublicPledge });

// --- export ----------------------------------------------------------------------------------------

export const CelebrationExportWithGifts = CelebrationExportFull.extend({
  giftGoals: z.array(GiftGoal).meta({ description: 'Money gift goals (stage 7), in order' }),
  pledges: z.array(Pledge).meta({
    description: 'Every pledge (stage 7), oldest first; no manage tokens, hashes or idempotency keys',
  }),
});
