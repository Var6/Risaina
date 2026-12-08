import type { ObjectId } from 'mongodb';
import type { Collections } from '../../db/collections.js';
import type { CelebrationDoc, CelebrationEventDoc, CelebrationMediaDoc } from '../../db/types.js';
import { HIDDEN_IMAGE_STATUSES } from '../../lib/link-check.js';
import type { StorageService } from '../../services/storage/types.js';
import type {
  PublicAlbumLinkDto,
  PublicCoverDto,
  PublicGalleryItemDto,
  PublicInvitationDto,
} from './media-schemas.js';
import { signedMediaUrl } from './media-store.js';

/**
 * The guest-facing media of a published site (stage 10 contract §6), built field by field so nothing
 * private (r2Key, uploadedBy, sizeBytes, linkCheck, …) can slip through. Uploads get 7-day signed GET
 * URLs; an external picture whose link check says broken, not_image or blocked is left out (a cover
 * falls back to the template's artwork). Links (album links, invitation pages) always show.
 */

export interface PublicSiteMedia {
  cover: PublicCoverDto | null;
  gallery: PublicGalleryItemDto[];
  albumLinks: PublicAlbumLinkDto[];
  invitationFor(event: CelebrationEventDoc): PublicInvitationDto;
}

interface Deps {
  db: Collections;
  storage: Pick<StorageService, 'presignDownload'>;
}

/** Whether a guest may see this item: uploads always; external pictures unless their link is bad. */
function visible(m: CelebrationMediaDoc): boolean {
  if (m.kind === 'upload') return typeof m.r2Key === 'string';
  if (m.kind !== 'external' || !m.url) return false;
  return !(m.type === 'image' && HIDDEN_IMAGE_STATUSES.has(m.linkCheck?.status ?? ''));
}

async function urls(deps: Deps, m: CelebrationMediaDoc): Promise<{ url: string; thumbUrl: string | null }> {
  if (m.kind === 'upload') {
    return {
      url: await signedMediaUrl(deps.storage, m.r2Key!),
      thumbUrl: m.thumbR2Key ? await signedMediaUrl(deps.storage, m.thumbR2Key) : null,
    };
  }
  return { url: m.url!, thumbUrl: null };
}

export async function loadPublicSiteMedia(deps: Deps, celebration: CelebrationDoc): Promise<PublicSiteMedia> {
  const rows = (
    await deps.db.celebrationMedia
      .find({
        celebrationId: celebration._id,
        status: 'ready',
        album: { $in: ['cover', 'gallery', 'album_link', 'invitation'] },
      })
      .sort({ order: 1, _id: 1 })
      .limit(500)
      .toArray()
  ).filter(visible);

  const coverId = celebration.cover?.mediaId ?? null;
  const coverRow = coverId ? rows.find((r) => r.album === 'cover' && r._id.equals(coverId)) : undefined;
  let cover: PublicCoverDto | null = null;
  if (coverRow && coverRow.type === 'image') {
    const u = await urls(deps, coverRow);
    cover = {
      url: u.url,
      thumbUrl: u.thumbUrl,
      width: coverRow.width ?? null,
      height: coverRow.height ?? null,
    };
  }

  const gallery: PublicGalleryItemDto[] = [];
  for (const r of rows) {
    if (r.album !== 'gallery' || r.type !== 'image') continue;
    const u = await urls(deps, r);
    gallery.push({
      id: r._id.toHexString(),
      url: u.url,
      thumbUrl: u.thumbUrl,
      caption: r.caption ?? null,
      width: r.width ?? null,
      height: r.height ?? null,
    });
  }

  const albumLinks: PublicAlbumLinkDto[] = rows
    .filter((r) => r.album === 'album_link' && r.type === 'link')
    .map((r) => ({ title: r.caption ?? null, url: r.url! }));

  const invitations = new Map<string, PublicInvitationDto['items']>();
  for (const r of rows) {
    if (r.album !== 'invitation' || !r.eventId) continue;
    const u = await urls(deps, r);
    const key = r.eventId.toHexString();
    const list = invitations.get(key) ?? [];
    list.push({
      type: r.type,
      url: u.url,
      thumbUrl: u.thumbUrl,
      caption: r.caption ?? null,
      width: r.width ?? null,
      height: r.height ?? null,
    });
    invitations.set(key, list);
  }

  return {
    cover,
    gallery,
    albumLinks,
    invitationFor(event) {
      const items = invitations.get(event._id.toHexString()) ?? [];
      // The couple's own invitation shows only while it has something to show; else the template's.
      return event.invitation?.mode === 'media' && items.length > 0
        ? { mode: 'media', items }
        : { mode: 'template', items: [] };
    },
  };
}

/**
 * The public imageUrl of registry items or goals: a signed URL of the uploaded picture when there is
 * one, else the external imageUrl unless its link check says it doesn't show (then null).
 */
export async function publicPictureUrls(
  deps: Deps,
  celebrationId: ObjectId,
  album: 'registry' | 'goal',
  docs: { _id: ObjectId; imageUrl: string | null; imageMediaId?: ObjectId | null | undefined }[],
): Promise<Map<string, string | null>> {
  const mediaIds = docs.map((d) => d.imageMediaId).filter((x): x is ObjectId => x != null);
  const externals = docs.map((d) => d.imageUrl).filter((u): u is string => typeof u === 'string' && u !== '');
  const [media, hidden] = await Promise.all([
    mediaIds.length > 0
      ? deps.db.celebrationMedia
          .find({ _id: { $in: mediaIds }, celebrationId, album, status: 'ready', kind: 'upload' })
          .toArray()
      : Promise.resolve([] as CelebrationMediaDoc[]),
    externals.length > 0
      ? deps.db.linkChecks
          .find(
            { celebrationId, image: true, status: { $in: [...HIDDEN_IMAGE_STATUSES] } },
            { projection: { url: 1 } },
          )
          .toArray()
      : Promise.resolve([] as { url: string }[]),
  ]);
  const byId = new Map(media.map((m) => [m._id.toHexString(), m]));
  const hiddenUrls = new Set(hidden.map((h) => h.url));
  const out = new Map<string, string | null>();
  for (const d of docs) {
    const m = d.imageMediaId ? byId.get(d.imageMediaId.toHexString()) : undefined;
    if (m?.r2Key) out.set(d._id.toHexString(), await signedMediaUrl(deps.storage, m.r2Key));
    else if (d.imageUrl && !hiddenUrls.has(d.imageUrl)) out.set(d._id.toHexString(), d.imageUrl);
    else out.set(d._id.toHexString(), null);
  }
  return out;
}
