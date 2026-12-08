import { z } from 'zod';
import { REGISTRY_ITEM_STATUSES } from '../../db/types.js';
import { IdString, IsoDateTime } from '../shared/schemas.js';
import { CelebrationExportWithGuests } from './guest-schemas.js';

/**
 * Stage 6: the physical gift registry with transactional reservations
 * (docs/specs/2026-12-08-stage6-contract.md).
 */

/** Items per celebration (POST beyond it: 409 limit_reached). */
export const MAX_REGISTRY_ITEMS = 300;
export const MAX_ITEM_QUANTITY = 100;
/** ₹10,00,000 (10,00,00,000 paise). */
export const MAX_PRICE_PAISE = 100_000_000;
/** Units of one item one guest may hold across their active reservations. */
export const MAX_PER_GUEST_PER_ITEM = 5;
export const MAX_RESERVATION_NOTE = 300;
export const RESERVATION_PAGE_DEFAULT = 100;
export const RESERVATION_PAGE_MAX = 200;
/** Manage tokens: 24 random bytes in base64url (32 characters), stored as SHA-256 only. */
export const MANAGE_TOKEN_BYTES = 24;
export const MANAGE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
/** Manage tokens one GET /public/registry/mine may name. */
export const MAX_MANAGE_TOKENS_PER_QUERY = 50;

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

/** Optional https link: blank or null is stored as null. */
const OptionalHttpsUrl = z
  .union([z.literal(''), HttpsUrl])
  .nullable()
  .meta({ description: 'https:// only, ≤ 2000; blank or null clears it' });

const ItemName = z.string().trim().min(1).max(120);
const ItemDescription = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .meta({ description: '≤ 1000; blank is stored as null' });
const PricePaise = z
  .number()
  .int()
  .min(0)
  .max(MAX_PRICE_PAISE)
  .nullable()
  .meta({ description: 'Whole paise, 0 to 10,00,00,000 (₹10,00,000); null = no price shown' });
const QuantityRequired = z
  .number()
  .int()
  .min(1)
  .max(MAX_ITEM_QUANTITY)
  .meta({ description: `How many the couple would like, 1–${MAX_ITEM_QUANTITY}` });
const ItemStatusInput = z
  .enum(REGISTRY_ITEM_STATUSES)
  .meta({ description: 'available | hidden (hidden items are left out of the public list)' });

export const CreateItemBody = z
  .object({
    name: ItemName,
    description: ItemDescription.optional(),
    imageUrl: OptionalHttpsUrl.optional().meta({
      description: 'An external https:// image link; never downloaded by the server',
    }),
    productUrl: OptionalHttpsUrl.optional().meta({ description: 'Where to buy it (https://)' }),
    pricePaise: PricePaise.optional(),
    quantityRequired: QuantityRequired.optional().meta({ description: 'Default 1' }),
    status: ItemStatusInput.optional().meta({ description: "Default 'available'" }),
  })
  .strict();

export const PatchItemBody = z
  .object({
    name: ItemName.optional(),
    description: ItemDescription.optional(),
    imageUrl: OptionalHttpsUrl.optional(),
    productUrl: OptionalHttpsUrl.optional(),
    pricePaise: PricePaise.optional(),
    quantityRequired: QuantityRequired.optional().meta({
      description: 'Never below quantityReserved: 409 below_reserved',
    }),
    status: ItemStatusInput.optional(),
    expectedVersion: z
      .number()
      .int()
      .min(1)
      .optional()
      .meta({ description: 'When given and not the current version: 409 version_conflict' }),
  })
  .strict();

export const ReorderItemsBody = z
  .object({
    itemIds: z
      .array(IdString)
      .max(MAX_REGISTRY_ITEMS)
      .meta({ description: 'Every item id of the registry exactly once, in the new order' }),
  })
  .strict();

export const ItemParams = z.object({ id: IdString, itemId: IdString });
export const ReservationParams = z.object({ id: IdString, reservationId: IdString });
export const DeleteItemQuery = z.object({
  force: z
    .enum(['true', 'false'])
    .optional()
    .meta({ description: 'true: cancel and remove its active reservations too' }),
});

export type CreateItemInput = z.infer<typeof CreateItemBody>;
export type PatchItemInput = z.infer<typeof PatchItemBody>;

/** The couple's view of an item. remaining and fullyReserved are derived, never stored. */
export const RegistryItem = z
  .object({
    id: IdString,
    celebrationId: IdString,
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    imageMediaId: IdString.nullable().meta({
      description:
        'Stage 10: an uploaded picture (GET media?album=registry, ownerRef = this item). Never set together ' +
        'with imageUrl: setting one clears the other',
    }),
    productUrl: z.string().nullable(),
    pricePaise: z.number().int().nullable(),
    quantityRequired: z.number().int(),
    quantityReserved: z
      .number()
      .int()
      .meta({ description: 'Units held by active and delivered reservations' }),
    quantityDelivered: z.number().int().meta({ description: 'Units the couple marked delivered' }),
    remaining: z.number().int().meta({ description: 'quantityRequired − quantityReserved, never below 0' }),
    fullyReserved: z.boolean().meta({ description: 'remaining === 0 (derived)' }),
    status: z.string().meta({ description: 'available | hidden (tolerate unknown values)' }),
    order: z.number().int(),
    version: z.number().int(),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'RegistryItem' });

export type RegistryItemDto = z.infer<typeof RegistryItem>;

export const ItemResponse = z.object({ item: RegistryItem });
export const ItemListResponse = z.object({
  items: z.array(RegistryItem).meta({ description: 'Every item, hidden ones included, in order' }),
});

/** The couple's view of a reservation: never the manage token, its hash or the idempotency key. */
export const Reservation = z
  .object({
    id: IdString,
    celebrationId: IdString,
    itemId: IdString,
    guestId: IdString,
    quantity: z.number().int(),
    status: z.string().meta({ description: 'active | cancelled | delivered (tolerate unknown values)' }),
    via: z.string().meta({ description: 'personal | public' }),
    note: z.string().nullable().meta({ description: 'The guest’s note to the couple' }),
    cancelledBy: z.string().nullable().meta({ description: 'guest | couple, when cancelled' }),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .meta({ id: 'Reservation' });

export type ReservationDto = z.infer<typeof Reservation>;

export const ReservationListQuery = z.object({
  itemId: IdString.optional(),
  status: z.enum(['active', 'cancelled', 'delivered']).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(RESERVATION_PAGE_MAX).default(RESERVATION_PAGE_DEFAULT),
});

export const ReservationGuest = z
  .object({
    id: IdString,
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    household: z.string().nullable(),
  })
  .meta({ id: 'ReservationGuest' });

export const ReservationListResponse = z.object({
  items: z.array(
    z.object({
      reservation: Reservation,
      item: z.object({ id: IdString, name: z.string() }),
      guest: ReservationGuest.nullable().meta({
        description: 'null when the couple has deleted the guest since (their reservations were cancelled)',
      }),
    }),
  ),
  nextCursor: z
    .string()
    .nullable()
    .meta({ description: 'Pass as ?cursor= for the next page; null at the end' }),
});

export const PatchReservationBody = z
  .object({
    status: z.enum(['delivered', 'cancelled']).meta({
      description: 'delivered: the couple got it (reserved stays). cancelled: the units are freed',
    }),
  })
  .strict();

export const ReservationResponse = z.object({ reservation: Reservation });

export const RegistrySummaryResponse = z.object({
  items: z.number().int().meta({ description: 'Items in the registry, hidden ones included' }),
  totalRequired: z.number().int().meta({ description: 'Sum of quantityRequired' }),
  totalReserved: z.number().int().meta({ description: 'Sum of quantityReserved' }),
  totalDelivered: z.number().int().meta({ description: 'Sum of quantityDelivered' }),
  fullyReserved: z.number().int().meta({ description: 'Items with nothing left to reserve' }),
});

export type RegistrySummaryDto = z.infer<typeof RegistrySummaryResponse>;

// --- public ----------------------------------------------------------------------------------------

/** What any visitor may see of an item: availability only, never who reserved or how many each. */
export const PublicRegistryItem = z
  .object({
    id: IdString,
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    productUrl: z.string().nullable(),
    pricePaise: z.number().int().nullable(),
    quantityRequired: z.number().int(),
    remaining: z.number().int().meta({ description: 'Units still needed (0 when fully reserved)' }),
    status: z.string().meta({ description: "'available' | 'fully_reserved' (tolerate unknown values)" }),
  })
  .meta({ id: 'PublicRegistryItem' });

export type PublicRegistryItemDto = z.infer<typeof PublicRegistryItem>;

export const PublicRegistryResponse = z.object({
  items: z.array(PublicRegistryItem).meta({ description: 'Visible items in the couple’s order' }),
});

/** A guest's own reservation. */
export const PublicReservation = z
  .object({
    id: IdString,
    itemId: IdString,
    itemName: z.string(),
    quantity: z.number().int(),
    status: z.string().meta({ description: 'active | cancelled | delivered (tolerate unknown values)' }),
  })
  .meta({ id: 'PublicReservation' });

export type PublicReservationDto = z.infer<typeof PublicReservation>;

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

export const ReserveBody = z
  .object({
    slug: z.string().min(1).max(200).meta({ description: 'The site’s slug' }),
    itemId: IdString,
    quantity: z
      .number()
      .int()
      .min(1)
      .max(MAX_PER_GUEST_PER_ITEM)
      .meta({ description: `1–${MAX_PER_GUEST_PER_ITEM}` }),
    idempotencyKey: z.uuid().meta({
      description:
        'A uuid the browser makes once per "I’ll get this" and resends on a retry: a repeat returns the ' +
        'first reservation (200, manageToken null) instead of holding twice',
    }),
    note: z
      .string()
      .trim()
      .max(MAX_RESERVATION_NOTE)
      .nullable()
      .optional()
      .meta({ description: `To the couple, ≤ ${MAX_RESERVATION_NOTE}; blank is stored as null` }),
    token: z.string().min(1).max(200).optional().meta({
      description: 'A personal link token: the reservation is that guest’s (name and contact are ignored)',
    }),
    name: z.string().trim().max(120).optional().meta({
      description: 'Public: 1–120, required unless responseToken names a guest of this site',
    }),
    phone: z.string().trim().max(30).nullable().optional().meta({
      description: 'Public: ≤ 30. Phone or email is required unless responseToken names a guest',
    }),
    email: PublicEmail.meta({ description: 'Public: a valid address. Phone or email (as phone)' }),
    responseToken: z.string().max(200).optional().meta({
      description: 'The RSVP response token of this browser (stage 5): reuse that guest',
    }),
    website: Honeypot,
  })
  .strict();

export type ReserveInput = z.infer<typeof ReserveBody>;

export const ReserveResponse = z.object({
  reservation: PublicReservation,
  manageToken: z.string().nullable().meta({
    description:
      '32 characters; keep it (localStorage, per site) to cancel. Shown only in the 201; null on a repeat',
  }),
  responseToken: z
    .string()
    .nullable()
    .meta({
      description:
        'Public reservations: the browser’s response token (the one sent, or a new one for a new guest); ' +
        'keep it as RSVP does. null on personal links and on a repeat',
    }),
});

export const MyReservationsQuery = z.object({
  slug: z.string().min(1).max(200),
  manageTokens: z
    .string()
    .max(2000)
    .optional()
    .meta({
      description: `Comma-separated manage tokens (at most ${MAX_MANAGE_TOKENS_PER_QUERY})`,
    }),
  token: z.string().max(200).optional().meta({ description: 'A personal link token' }),
  responseToken: z.string().max(200).optional().meta({ description: 'The RSVP response token' }),
});

export const MyReservationsResponse = z.object({
  reservations: z
    .array(PublicReservation)
    .meta({ description: 'The visitor’s own active reservations, oldest first' }),
});

export const CancelBody = z
  .object({
    manageToken: z.string().min(1).max(200),
  })
  .strict();

export const PublicReservationResponse = z.object({ reservation: PublicReservation });

// --- export ----------------------------------------------------------------------------------------

export const CelebrationExportFull = CelebrationExportWithGuests.extend({
  registryItems: z.array(RegistryItem).meta({ description: 'The gift registry (stage 6), in order' }),
  reservations: z
    .array(Reservation)
    .meta({ description: 'Every reservation (stage 6), oldest first; no manage tokens or hashes' }),
});
