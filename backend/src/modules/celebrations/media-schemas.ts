import { z } from 'zod';
import { IdString, IsoDateTime, IsoDateTimeNullable } from '../shared/schemas.js';

// --- limits (stage 10 contract §2) ------------------------------------------------------------------

const MiB = 1024 * 1024;
/** Gallery items per site, uploads and external images together (more: 409 media_limit). */
export const MAX_GALLERY_ITEMS = 60;
/** Album links per site ("Full album on Google Photos"). */
export const MAX_ALBUM_LINKS = 10;
/** Items of one event's own invitation. */
export const MAX_INVITATION_ITEMS = 6;
/** Bytes of uploads per celebration: ready uploads plus thumbs, and pending ones while pending. */
export const MAX_CELEBRATION_MEDIA_BYTES = 150 * MiB;
/** Images (the browser shrinks them first: long edge ≤ 2560 px). Vercel caps a request body at 4.5 MB. */
export const MEDIA_IMAGE_MAX_BYTES = 3 * MiB;
/** PDFs, invitation album only. */
export const MEDIA_PDF_MAX_BYTES = 4 * MiB;
/** Browser-made thumbnails (long edge ≤ 640 px). */
export const MEDIA_THUMB_MAX_BYTES = 300 * 1024;
export const MAX_MEDIA_CAPTION = 300;
export const MAX_MEDIA_DIMENSION = 20_000;
/** Signed GET URLs on public pages and in the owner DTO: 7 days (the longest an R2 presigned URL may live). */
export const MEDIA_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
/** POST …/media/:mediaId/check: at most one per item per minute. */
export const MANUAL_CHECK_INTERVAL_MS = 60_000;

export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PDF_CONTENT_TYPE = 'application/pdf';
export const MEDIA_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** Albums the stage 10 media routes manage. The UPI QR ('upi_qr') keeps its own routes. */
export const MEDIA_ALBUMS = ['cover', 'gallery', 'invitation', 'album_link', 'registry', 'goal'] as const;
export type MediaAlbum = (typeof MEDIA_ALBUMS)[number];
/** Albums that take uploads (album links are external pages only). */
export const UPLOAD_ALBUMS = ['cover', 'gallery', 'invitation', 'registry', 'goal'] as const;
/**
 * Albums that take external links. Registry and goal pictures by URL stay the item's own imageUrl
 * (stage 6–7), so a gift's picture is an upload or a URL, never both.
 */
export const EXTERNAL_ALBUMS = ['cover', 'gallery', 'invitation', 'album_link'] as const;
/** Albums whose order the couple sets (PUT …/media/order). */
export const ORDERED_ALBUMS = ['gallery', 'invitation', 'album_link'] as const;

// --- fields -----------------------------------------------------------------------------------------

const Album = z.enum(MEDIA_ALBUMS).meta({
  description: 'cover | gallery | invitation | album_link | registry | goal (the UPI QR has its own routes)',
});
const Caption = z
  .string()
  .trim()
  .max(MAX_MEDIA_CAPTION)
  .nullable()
  .meta({ description: `≤ ${MAX_MEDIA_CAPTION}; blank or null clears it` });
const Dimension = z.number().int().min(1).max(MAX_MEDIA_DIMENSION);
const Size = z.number().int().min(1).meta({ description: 'Bytes' });

/** https on port 443 (or none), no user name or password, ≤ 2000. */
export const ExternalUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => {
    if (!s.startsWith('https://')) return false;
    try {
      const u = new URL(s);
      return (
        u.protocol === 'https:' &&
        u.username === '' &&
        u.password === '' &&
        (u.port === '' || u.port === '443')
      );
    } catch {
      return false;
    }
  }, 'must be an https:// link without a user name, password or port')
  .meta({
    description: 'https:// only (port 443), no user name or password, ≤ 2000. Stored, never downloaded',
  });

// --- requests ---------------------------------------------------------------------------------------

export const MediaUploadBody = z
  .object({
    album: z.enum(UPLOAD_ALBUMS).meta({ description: 'cover | gallery | invitation | registry | goal' }),
    contentType: z.string().min(1).max(100).meta({
      description:
        'image/jpeg | image/png | image/webp (≤ 3 MiB); application/pdf (≤ 4 MiB, invitation only). Others: 415',
    }),
    size: Size,
    width: Dimension.optional().meta({ description: 'From the browser, for layout' }),
    height: Dimension.optional(),
    eventId: IdString.optional().meta({ description: 'Required for invitation, refused otherwise' }),
    ownerRef: IdString.optional().meta({
      description:
        'The registry item (album registry) or gift goal (album goal); required there, refused otherwise',
    }),
    caption: Caption.optional(),
    thumb: z
      .object({
        contentType: z.string().min(1).max(100).meta({ description: 'image/jpeg | image/png | image/webp' }),
        size: Size.meta({ description: `Bytes, ≤ ${MEDIA_THUMB_MAX_BYTES} (300 KiB)` }),
      })
      .strict()
      .optional()
      .meta({ description: 'The browser-made thumbnail (long edge ≤ 640 px), uploaded with the image' }),
  })
  .strict();

export const MediaExternalBody = z
  .object({
    album: z.enum(EXTERNAL_ALBUMS).meta({
      description:
        'cover | gallery (type image) | invitation (image or link) | album_link (link). Registry and goal pictures by URL are the item’s imageUrl',
    }),
    url: ExternalUrl,
    type: z.enum(['image', 'link']).meta({ description: 'image: a picture to show; link: a page to open' }),
    caption: Caption.optional(),
    eventId: IdString.optional().meta({ description: 'Required for invitation, refused otherwise' }),
    width: Dimension.optional(),
    height: Dimension.optional(),
  })
  .strict();

export const MediaListQuery = z.object({
  album: Album.optional(),
  eventId: IdString.optional(),
});

export const MediaPatchBody = z.object({ caption: Caption.optional() }).strict();

export const MediaOrderBody = z
  .object({
    album: z.enum(ORDERED_ALBUMS).meta({ description: 'gallery | invitation | album_link' }),
    eventId: IdString.optional().meta({ description: 'Required for invitation' }),
    ids: z
      .array(IdString)
      .max(MAX_GALLERY_ITEMS)
      .meta({ description: "Exactly that album's ready items (that event's, for invitation), each once" }),
  })
  .strict();

export const MediaParams = z.object({ id: IdString, mediaId: IdString });

export type MediaUploadInput = z.infer<typeof MediaUploadBody>;
export type MediaExternalInput = z.infer<typeof MediaExternalBody>;

// --- responses --------------------------------------------------------------------------------------

export const LinkCheckStatusText =
  "'ok' | 'broken' (4xx, 5xx, DNS failure or timeout) | 'not_image' (a picture whose content-type is not image/*) | " +
  "'blocked' (failed the address rules) | 'unchecked' (tolerate unknown values)";

export const MediaItem = z
  .object({
    id: IdString,
    album: z.string(),
    kind: z.string().meta({ description: "'upload' | 'external'" }),
    type: z.string().meta({ description: "'image' | 'pdf' | 'link'" }),
    url: z.string().meta({ description: 'Uploads: a 7-day signed GET URL. External: the link itself' }),
    thumbUrl: z
      .string()
      .nullable()
      .meta({ description: 'A signed GET URL of the thumbnail; null without one' }),
    caption: z.string().nullable(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    eventId: IdString.nullable(),
    ownerRef: IdString.nullable(),
    order: z.number().int(),
    sizeBytes: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Uploads: the object plus its thumb; external: null' }),
    linkCheck: z
      .object({
        status: z.string().meta({ description: LinkCheckStatusText }),
        httpStatus: z.number().int().nullable(),
        checkedAt: IsoDateTimeNullable,
      })
      .nullable()
      .meta({ description: 'External items only; null for uploads' }),
    createdAt: IsoDateTime,
  })
  .meta({ id: 'CelebrationMediaItem' });

export type MediaItemDto = z.infer<typeof MediaItem>;

export const MediaListResponse = z.object({
  items: z.array(MediaItem),
  storage: z
    .object({ usedBytes: z.number().int(), limitBytes: z.number().int() })
    .meta({ description: 'Uploaded bytes of the whole site (ready uploads, thumbs and pending uploads)' }),
});
export const MediaOrderResponse = z.object({ items: z.array(MediaItem) });

export const MediaUploadResponse = z.object({
  mediaId: IdString,
  uploadUrl: z.string().meta({ description: 'PUT the file here, with exactly `headers`' }),
  headers: z.record(z.string(), z.string()),
  thumbUploadUrl: z.string().optional().meta({ description: 'When a thumb was declared: PUT it here' }),
  thumbHeaders: z.record(z.string(), z.string()).optional(),
  expiresAt: IsoDateTime.meta({ description: 'The upload URLs stop working then' }),
});

export const LinkCheckItem = z
  .object({
    url: z.string(),
    where: z.string().meta({
      description: "'cover' | 'gallery' | 'invitation' | 'album_link' | 'registry' | 'goal' | 'venue'",
    }),
    field: z.string().meta({ description: "'image' | 'link' | 'product' | 'map': what the URL is used as" }),
    label: z
      .string()
      .meta({ description: 'What to show the couple: a caption, gift name, goal or event title' }),
    status: z.string().meta({ description: LinkCheckStatusText }),
    httpStatus: z.number().int().nullable(),
    checkedAt: IsoDateTimeNullable,
    mediaId: IdString.nullable().meta({
      description: 'The media item (cover, gallery, invitation, album_link)',
    }),
    eventId: IdString.nullable().meta({ description: 'The event (invitation, venue)' }),
    ownerRef: IdString.nullable().meta({ description: 'The registry item or gift goal' }),
  })
  .meta({ id: 'LinkCheckItem' });

export type LinkCheckItemDto = z.infer<typeof LinkCheckItem>;
export const LinkCheckListResponse = z.object({ items: z.array(LinkCheckItem) });

// --- public shapes ----------------------------------------------------------------------------------

export const PublicCover = z
  .object({
    url: z.string(),
    thumbUrl: z.string().nullable(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  })
  .meta({ id: 'PublicCover' });

export const PublicGalleryItem = z
  .object({
    id: IdString,
    url: z.string(),
    thumbUrl: z.string().nullable().meta({ description: 'null: show url' }),
    caption: z.string().nullable(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  })
  .meta({ id: 'PublicGalleryItem' });

export const PublicAlbumLink = z
  .object({ title: z.string().nullable().meta({ description: 'The caption' }), url: z.string() })
  .meta({ id: 'PublicAlbumLink' });

export const PublicInvitation = z
  .object({
    mode: z.string().meta({ description: "'template' | 'media'; 'template' has items: []" }),
    items: z.array(
      z.object({
        type: z.string().meta({ description: "'image' | 'pdf' | 'link'" }),
        url: z.string(),
        thumbUrl: z.string().nullable(),
        caption: z.string().nullable(),
        width: z.number().int().nullable(),
        height: z.number().int().nullable(),
      }),
    ),
  })
  .meta({ id: 'PublicInvitation' });

/** Fields the site, event and personal pages gain (stage 10). */
export const PublicSiteMediaFields = {
  cover: PublicCover.nullable().meta({
    description:
      'The cover photo; null: the template’s own artwork (also when an external cover’s link is broken)',
  }),
  gallery: z.array(PublicGalleryItem).meta({ description: 'In the couple’s order' }),
  albumLinks: z.array(PublicAlbumLink).meta({ description: 'In the couple’s order' }),
};

export type PublicCoverDto = z.infer<typeof PublicCover>;
export type PublicGalleryItemDto = z.infer<typeof PublicGalleryItem>;
export type PublicAlbumLinkDto = z.infer<typeof PublicAlbumLink>;
export type PublicInvitationDto = z.infer<typeof PublicInvitation>;
