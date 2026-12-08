import type { ObjectId } from 'mongodb';
import type { Logger } from 'pino';
import type { Collections } from '../../db/collections.js';
import type { CelebrationMediaDoc, LinkCheckDoc } from '../../db/types.js';
import type { BackgroundTasks } from '../../lib/background.js';
import { sha256Hex } from '../../lib/crypto.js';
import { newId } from '../../lib/ids.js';
import { HIDDEN_IMAGE_STATUSES, type LinkChecker, type LinkCheckResult } from '../../lib/link-check.js';
import { isoOrNull } from '../../lib/time.js';
import type { LinkCheckItemDto } from './media-schemas.js';

/** Each external link is checked at most once per 24 h by the worker. */
export const LINK_RECHECK_MS = 24 * 60 * 60 * 1000;
/** Checks per worker tick, and how many run at once. */
export const LINK_CHECKS_PER_TICK = 25;
export const LINK_CHECK_CONCURRENCY = 4;
/** Sites whose link list the worker refreshes per tick. */
export const LINK_SITES_PER_TICK = 10;

export interface SiteLinkDeps {
  db: Collections;
  linkChecker: LinkChecker;
  now: () => Date;
  logger: Pick<Logger, 'warn' | 'error'>;
  background?: BackgroundTasks;
}

/** One external URL a site uses outside celebrationMedia. */
interface UsedUrl {
  url: string;
  image: boolean;
  where: 'registry' | 'goal' | 'venue';
  field: 'image' | 'product' | 'map';
  label: string;
  eventId: ObjectId | null;
  ownerRef: ObjectId | null;
}

export interface LinkRunReport {
  linkSitesSynced: number;
  linksChecked: number;
}

/** Runs `tasks` with at most `limit` at a time. */
async function pool(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++]!;
      await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

/**
 * Link checks of a site's external links (stage 10 contract §5). Media items keep their result on the
 * row (`linkCheck`); the other URLs (registry imageUrl and productUrl, goal imageUrl, venue mapUrl) live
 * in `linkChecks`, one row per {celebrationId, urlHash}. Checks run after the response (background) or
 * from the cleanup worker, never inside a request, except the couple's own "Check again".
 * URLs are never logged.
 */
export class SiteLinkService {
  constructor(private readonly deps: SiteLinkDeps) {}

  // --- what a site uses -------------------------------------------------------------------------------

  private async usedUrls(celebrationId: ObjectId): Promise<UsedUrl[]> {
    const { db } = this.deps;
    const [items, goals, events] = await Promise.all([
      db.registryItems
        .find({ celebrationId }, { projection: { name: 1, imageUrl: 1, productUrl: 1, order: 1 } })
        .sort({ order: 1, _id: 1 })
        .toArray(),
      db.giftGoals
        .find({ celebrationId }, { projection: { title: 1, imageUrl: 1, order: 1 } })
        .sort({ order: 1, _id: 1 })
        .toArray(),
      db.celebrationEvents
        .find({ celebrationId }, { projection: { title: 1, venue: 1, order: 1 } })
        .sort({ order: 1, startsAt: 1, _id: 1 })
        .toArray(),
    ]);
    const used: UsedUrl[] = [];
    for (const i of items) {
      if (i.imageUrl) {
        used.push({
          url: i.imageUrl,
          image: true,
          where: 'registry',
          field: 'image',
          label: i.name,
          eventId: null,
          ownerRef: i._id,
        });
      }
      if (i.productUrl) {
        used.push({
          url: i.productUrl,
          image: false,
          where: 'registry',
          field: 'product',
          label: i.name,
          eventId: null,
          ownerRef: i._id,
        });
      }
    }
    for (const g of goals) {
      if (g.imageUrl) {
        used.push({
          url: g.imageUrl,
          image: true,
          where: 'goal',
          field: 'image',
          label: g.title,
          eventId: null,
          ownerRef: g._id,
        });
      }
    }
    for (const e of events) {
      if (e.venue?.mapUrl) {
        used.push({
          url: e.venue.mapUrl,
          image: false,
          where: 'venue',
          field: 'map',
          label: e.title,
          eventId: e._id,
          ownerRef: null,
        });
      }
    }
    return used;
  }

  /**
   * Brings `linkChecks` in line with the URLs the site uses now: new URLs get an 'unchecked' row due at
   * once, rows of URLs no longer used go, and a URL newly used as a picture is checked again.
   */
  async sync(celebrationId: ObjectId): Promise<void> {
    const { db } = this.deps;
    const now = this.deps.now();
    const wanted = new Map<string, { url: string; image: boolean }>();
    for (const u of await this.usedUrls(celebrationId)) {
      const hash = sha256Hex(u.url);
      const prev = wanted.get(hash);
      wanted.set(hash, { url: u.url, image: (prev?.image ?? false) || u.image });
    }
    const existing = await db.linkChecks.find({ celebrationId }).toArray();
    const stale = existing.filter((r) => !wanted.has(r.urlHash)).map((r) => r._id);
    if (stale.length > 0) await db.linkChecks.deleteMany({ _id: { $in: stale } });
    const have = new Map(existing.map((r) => [r.urlHash, r]));
    for (const [urlHash, w] of wanted) {
      const row = have.get(urlHash);
      if (!row) {
        await db.linkChecks.updateOne(
          { celebrationId, urlHash },
          {
            $setOnInsert: {
              _id: newId(),
              celebrationId,
              urlHash,
              url: w.url,
              image: w.image,
              status: 'unchecked',
              httpStatus: null,
              checkedAt: null,
              nextCheckAt: now,
              createdAt: now,
            },
          },
          { upsert: true },
        );
      } else if (row.image !== w.image) {
        await db.linkChecks.updateOne({ _id: row._id }, { $set: { image: w.image, nextCheckAt: now } });
      }
    }
    await db.celebrations.updateOne({ _id: celebrationId }, { $set: { linksSyncedAt: now } });
  }

  // --- checking ---------------------------------------------------------------------------------------

  private async run(url: string, expectImage: boolean): Promise<LinkCheckResult> {
    try {
      return await this.deps.linkChecker.check(url, { expectImage });
    } catch {
      return { status: 'broken', httpStatus: null };
    }
  }

  /** Checks one external media item and stores the result on the row (only if its URL is unchanged). */
  async checkMedia(media: CelebrationMediaDoc): Promise<CelebrationMediaDoc | null> {
    if (media.kind !== 'external' || !media.url) return null;
    const result = await this.run(media.url, media.type === 'image');
    const now = this.deps.now();
    return this.deps.db.celebrationMedia.findOneAndUpdate(
      { _id: media._id, url: media.url, status: { $ne: 'deleted' } },
      {
        $set: {
          linkCheck: {
            status: result.status,
            httpStatus: result.httpStatus,
            checkedAt: now,
            nextCheckAt: new Date(now.getTime() + LINK_RECHECK_MS),
          },
        },
      },
      { returnDocument: 'after' },
    );
  }

  private async checkRow(row: LinkCheckDoc): Promise<void> {
    const result = await this.run(row.url, row.image);
    const now = this.deps.now();
    await this.deps.db.linkChecks.updateOne(
      { _id: row._id, url: row.url },
      {
        $set: {
          status: result.status,
          httpStatus: result.httpStatus,
          checkedAt: now,
          nextCheckAt: new Date(now.getTime() + LINK_RECHECK_MS),
        },
      },
    );
  }

  /** After a response: check a newly added external item. */
  checkMediaSoon(media: CelebrationMediaDoc): void {
    this.deps.background?.run('link check', () => this.checkMedia(media));
  }

  /** After a response: a gift, goal or venue URL changed; list the site's links and check the new ones. */
  syncSoon(celebrationId: ObjectId): void {
    this.deps.background?.run('site links', async () => {
      await this.sync(celebrationId);
      const due = await this.deps.db.linkChecks
        .find({ celebrationId, nextCheckAt: { $lte: this.deps.now() } })
        .limit(LINK_CHECKS_PER_TICK)
        .toArray();
      await pool(
        due.map((r) => () => this.checkRow(r)),
        LINK_CHECK_CONCURRENCY,
      );
    });
  }

  /**
   * The cleanup worker's share: refresh the link lists of sites not listed for 24 h (which also removes
   * rows for URLs no longer used), then check what is due, at most 25 per tick and 4 at a time.
   */
  async runDue(): Promise<LinkRunReport> {
    const { db } = this.deps;
    const now = this.deps.now();
    const report: LinkRunReport = { linkSitesSynced: 0, linksChecked: 0 };
    const staleSites = await db.celebrations
      .find(
        {
          $or: [
            { linksSyncedAt: { $exists: false } },
            { linksSyncedAt: null },
            { linksSyncedAt: { $lt: new Date(now.getTime() - LINK_RECHECK_MS) } },
          ],
        },
        { projection: { _id: 1 } },
      )
      .limit(LINK_SITES_PER_TICK)
      .toArray();
    for (const c of staleSites) {
      await this.sync(c._id);
      report.linkSitesSynced++;
    }
    const media = await db.celebrationMedia
      .find({ kind: 'external', status: 'ready', 'linkCheck.nextCheckAt': { $lte: now } })
      .sort({ 'linkCheck.nextCheckAt': 1 })
      .limit(LINK_CHECKS_PER_TICK)
      .toArray();
    const rows =
      media.length < LINK_CHECKS_PER_TICK
        ? await db.linkChecks
            .find({ nextCheckAt: { $lte: now } })
            .sort({ nextCheckAt: 1 })
            .limit(LINK_CHECKS_PER_TICK - media.length)
            .toArray()
        : [];
    const tasks = [
      ...media.map((m) => async () => {
        await this.checkMedia(m);
      }),
      ...rows.map((r) => () => this.checkRow(r)),
    ];
    await pool(tasks, LINK_CHECK_CONCURRENCY);
    report.linksChecked = tasks.length;
    return report;
  }

  // --- reading ----------------------------------------------------------------------------------------

  /** External picture URLs of a site whose check says they don't show (public pages leave them out). */
  async hiddenImageUrls(celebrationId: ObjectId): Promise<Set<string>> {
    const rows = await this.deps.db.linkChecks
      .find(
        { celebrationId, image: true, status: { $in: [...HIDDEN_IMAGE_STATUSES] } },
        { projection: { url: 1 } },
      )
      .toArray();
    return new Set(rows.map((r) => r.url));
  }

  /**
   * GET /celebrations/:id/link-checks: every external link the site uses, with its latest check. URLs
   * not listed yet show 'unchecked' and are listed (and checked) in the background.
   */
  async list(celebrationId: ObjectId): Promise<LinkCheckItemDto[]> {
    const { db } = this.deps;
    const [media, used, rows, events] = await Promise.all([
      db.celebrationMedia
        .find({ celebrationId, kind: 'external', status: 'ready' })
        .sort({ album: 1, eventId: 1, order: 1, _id: 1 })
        .toArray(),
      this.usedUrls(celebrationId),
      db.linkChecks.find({ celebrationId }).toArray(),
      db.celebrationEvents.find({ celebrationId }, { projection: { title: 1 } }).toArray(),
    ]);
    const eventTitle = new Map(events.map((e) => [e._id.toHexString(), e.title]));
    const items: LinkCheckItemDto[] = [];
    const albumRank: Record<string, number> = { cover: 0, gallery: 1, invitation: 2, album_link: 3 };
    const sortedMedia = [...media].sort(
      (a, b) => (albumRank[a.album] ?? 9) - (albumRank[b.album] ?? 9) || (a.order ?? 0) - (b.order ?? 0),
    );
    let galleryN = 0;
    for (const m of sortedMedia) {
      if (!(m.album in albumRank) || !m.url) continue;
      if (m.album === 'gallery') galleryN++;
      const event = m.eventId ? eventTitle.get(m.eventId.toHexString()) : undefined;
      const label =
        m.album === 'cover'
          ? 'Cover photo'
          : m.album === 'gallery'
            ? (m.caption ?? `Photo ${galleryN}`)
            : m.album === 'invitation'
              ? `${event ?? 'Event'} invitation${m.caption ? `: ${m.caption}` : ''}`
              : (m.caption ?? 'Album link');
      items.push({
        url: m.url,
        where: m.album,
        field: m.type === 'image' ? 'image' : 'link',
        label,
        status: m.linkCheck?.status ?? 'unchecked',
        httpStatus: m.linkCheck?.httpStatus ?? null,
        checkedAt: isoOrNull(m.linkCheck?.checkedAt ?? null),
        mediaId: m._id.toHexString(),
        eventId: m.eventId?.toHexString() ?? null,
        ownerRef: null,
      });
    }
    const byHash = new Map(rows.map((r) => [r.urlHash, r]));
    let missing = false;
    for (const u of used) {
      const row = byHash.get(sha256Hex(u.url));
      if (!row) missing = true;
      items.push({
        url: u.url,
        where: u.where,
        field: u.field,
        label: u.label,
        status: row?.status ?? 'unchecked',
        httpStatus: row?.httpStatus ?? null,
        checkedAt: isoOrNull(row?.checkedAt ?? null),
        mediaId: null,
        eventId: u.eventId?.toHexString() ?? null,
        ownerRef: u.ownerRef?.toHexString() ?? null,
      });
    }
    if (missing) this.syncSoon(celebrationId);
    return items;
  }
}
