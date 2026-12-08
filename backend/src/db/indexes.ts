import type { Db, IndexDescription } from 'mongodb';
import { COLLECTION_NAMES } from './collections.js';

/**
 * Index definitions. Keep in sync with backend/docs/DATA_MODEL.md. Each index backs a real query
 * (noted in the name/comment); nothing speculative.
 */
export const INDEXES: Record<string, IndexDescription[]> = {
  [COLLECTION_NAMES.users]: [
    // login / register lookups; email is stored lowercased so uniqueness is case-insensitive
    { key: { email: 1 }, unique: true, name: 'email_unique' },
    { key: { activeCoupleId: 1 }, name: 'activeCoupleId', sparse: true },
    // POST /auth/google lookup; one account per Google identity (only documents that have one)
    {
      key: { googleSub: 1 },
      unique: true,
      name: 'googleSub_unique',
      partialFilterExpression: { googleSub: { $type: 'string' } },
    },
  ],
  [COLLECTION_NAMES.sessions]: [
    { key: { refreshHash: 1 }, unique: true, name: 'refreshHash_unique' },
    { key: { userId: 1, revokedAt: 1 }, name: 'userId_revokedAt' }, // revoke-all on logout/delete
    { key: { familyId: 1 }, name: 'familyId' }, // reuse detection revokes the family
    { key: { expiresAt: 1 }, name: 'expiresAt' }, // cleanup job
  ],
  [COLLECTION_NAMES.passwordResets]: [
    { key: { tokenHash: 1 }, unique: true, name: 'tokenHash_unique' },
    { key: { expiresAt: 1 }, name: 'expiresAt' }, // cleanup job
  ],
  [COLLECTION_NAMES.emailVerifications]: [
    { key: { userId: 1, createdAt: -1 }, name: 'userId_createdAt' }, // latest code, resend cooldown/hourly cap
    // TTL: removed one hour after expiry (the grace keeps the last hour of sends countable for the cap)
    { key: { expiresAt: 1 }, name: 'expiresAt_ttl', expireAfterSeconds: 3600 },
  ],
  [COLLECTION_NAMES.couples]: [
    { key: { memberIds: 1, status: 1 }, name: 'memberIds_status' }, // pending couple lookup
  ],
  [COLLECTION_NAMES.invitations]: [
    { key: { codeHash: 1 }, unique: true, name: 'codeHash_unique' },
    { key: { inviterId: 1, status: 1, createdAt: -1 }, name: 'inviter_status_createdAt' }, // GET /invitations/current
    { key: { coupleId: 1 }, name: 'coupleId' },
  ],
  [COLLECTION_NAMES.pings]: [
    { key: { coupleId: 1, createdAt: -1, _id: -1 }, name: 'coupleId_createdAt_desc' }, // GET /pings pagination
    { key: { senderId: 1, idempotencyKey: 1 }, unique: true, name: 'sender_idempotency_unique' },
    { key: { senderId: 1, coupleId: 1, createdAt: -1 }, name: 'sender_couple_createdAt' }, // cooldown + hourly cap
  ],
  [COLLECTION_NAMES.messages]: [
    { key: { coupleId: 1, createdAt: -1, _id: -1 }, name: 'coupleId_createdAt_desc' },
    { key: { senderId: 1, idempotencyKey: 1 }, unique: true, name: 'sender_idempotency_unique' },
    // view-once send: is this media already attached to another message?
    { key: { mediaId: 1 }, name: 'mediaId', partialFilterExpression: { mediaId: { $type: 'objectId' } } },
    // cleanup: unopened view-once photos older than N days
    {
      key: { openedAt: 1, createdAt: 1 },
      name: 'viewOnce_openedAt_createdAt',
      partialFilterExpression: { viewOnce: true },
    },
  ],
  [COLLECTION_NAMES.media]: [
    { key: { coupleId: 1, status: 1, createdAt: -1 }, name: 'coupleId_status_createdAt' },
    { key: { status: 1, createdAt: 1 }, name: 'status_createdAt' }, // abandoned-pending cleanup
    { key: { status: 1, objectDeleted: 1 }, name: 'status_objectDeleted' }, // deferred object deletion
    { key: { ownerId: 1 }, name: 'ownerId' }, // account deletion cascade
    // cleanup: opened view-once media whose download URL has expired
    { key: { openedAt: 1 }, name: 'viewOnce_openedAt', partialFilterExpression: { viewOnce: true } },
  ],
  [COLLECTION_NAMES.deviceTokens]: [
    { key: { userId: 1 }, name: 'userId' }, // outbox fan-out
    { key: { token: 1 }, unique: true, name: 'token_unique' },
    { key: { userId: 1, deviceId: 1 }, unique: true, name: 'userId_deviceId_unique' }, // PUT /devices upsert
  ],
  [COLLECTION_NAMES.memories]: [
    { key: { coupleId: 1, deletedAt: 1, createdAt: -1, _id: -1 }, name: 'coupleId_deletedAt_createdAt' },
    {
      key: { coupleId: 1, deletedAt: 1, pinned: 1, createdAt: -1 },
      name: 'coupleId_deletedAt_pinned_createdAt',
    },
    // message delete → its auto-created memory
    {
      key: { sourceMessageId: 1 },
      name: 'sourceMessageId',
      partialFilterExpression: { sourceMessageId: { $type: 'objectId' } },
    },
  ],
  [COLLECTION_NAMES.milestones]: [{ key: { coupleId: 1, date: 1 }, name: 'coupleId_date' }],
  [COLLECTION_NAMES.lists]: [
    // GET /lists: pinned first, then most recently updated, excluding soft-deleted
    {
      key: { coupleId: 1, deletedAt: 1, pinned: -1, updatedAt: -1 },
      name: 'coupleId_deletedAt_pinned_updatedAt',
    },
    // POST /lists retry key: one list per key per couple (only lists created with one)
    {
      key: { coupleId: 1, clientKey: 1 },
      unique: true,
      name: 'coupleId_clientKey_unique',
      partialFilterExpression: { clientKey: { $type: 'string' } },
    },
  ],
  [COLLECTION_NAMES.widgetBoards]: [
    // one board per author per couple; GET /widget-board reads both of the couple
    { key: { coupleId: 1, authorId: 1 }, unique: true, name: 'coupleId_authorId_unique' },
    { key: { authorId: 1 }, name: 'authorId' }, // account deletion cascade
  ],
  [COLLECTION_NAMES.sos]: [
    { key: { coupleId: 1, createdAt: -1 }, name: 'coupleId_createdAt_desc' }, // GET /sos
    { key: { senderId: 1, createdAt: -1 }, name: 'senderId_createdAt_desc' }, // 3 per 10 min limit
    // safety: SosRepushWorker scans recent undelivered alerts; retried POST /sos returns the first
    { key: { createdAt: -1 }, name: 'createdAt_desc' },
    {
      key: { senderId: 1, idempotencyKey: 1 },
      unique: true,
      name: 'sender_idempotency_unique',
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
  ],
  [COLLECTION_NAMES.games]: [
    { key: { coupleId: 1, createdAt: -1 }, name: 'coupleId_createdAt_desc' }, // GET /games, export
    // at most one open game per couple (race-safe POST /games)
    {
      key: { coupleId: 1 },
      unique: true,
      name: 'coupleId_open_unique',
      partialFilterExpression: { open: true },
    },
  ],
  [COLLECTION_NAMES.liveLocations]: [
    // one live session per sharer per couple; stopped tombstones (live: false) do not count
    {
      key: { coupleId: 1, userId: 1 },
      unique: true,
      name: 'coupleId_userId_live_unique',
      partialFilterExpression: { live: true },
    },
    { key: { userId: 1 }, name: 'userId' }, // DELETE without a couple, sign-out, account deletion
    { key: { coupleId: 1 }, name: 'coupleId' }, // GET for both members, unlink purge
    // TTL backstop: timed expiry, 12 h without a check-in, and the 10-minute tombstone
    { key: { purgeAt: 1 }, name: 'purgeAt_ttl', expireAfterSeconds: 0 },
  ],
  [COLLECTION_NAMES.calendarEntries]: [
    { key: { coupleId: 1, date: 1 }, name: 'coupleId_date' }, // GET /calendar, count, export, unlink purge
    // POST /calendar retry key: one entry per key per couple (only entries created with one)
    {
      key: { coupleId: 1, clientKey: 1 },
      unique: true,
      name: 'coupleId_clientKey_unique',
      partialFilterExpression: { clientKey: { $type: 'string' } },
    },
    // "is this message in the calendar" (entries made from a chat message)
    {
      key: { coupleId: 1, 'source.messageId': 1 },
      name: 'coupleId_sourceMessageId',
      partialFilterExpression: { 'source.messageId': { $type: 'objectId' } },
    },
  ],
  // GET /alarms (oldest first), the 10-per-couple count, export, unlink purge
  [COLLECTION_NAMES.alarms]: [{ key: { coupleId: 1, createdAt: 1 }, name: 'coupleId_createdAt' }],
  [COLLECTION_NAMES.celebrations]: [
    // public pages (GET /public/c/:slug), slug checks; one site per address
    { key: { slug: 1 }, unique: true, name: 'slug_unique' },
    // GET /celebrations (mine and my partner's, newest first), the 20-per-owner count, export,
    // account deletion
    { key: { ownerUserId: 1, createdAt: -1 }, name: 'ownerUserId_createdAt' },
  ],
  [COLLECTION_NAMES.celebrationEvents]: [
    // public event pages; one event address per celebration
    { key: { celebrationId: 1, slug: 1 }, unique: true, name: 'celebrationId_slug_unique' },
    // events of a celebration in order, the 30-per-celebration count, cascade deletes
    { key: { celebrationId: 1, order: 1 }, name: 'celebrationId_order' },
  ],
  [COLLECTION_NAMES.guests]: [
    // guests of a celebration, the 2,000-per-celebration count, cascade deletes, export
    { key: { celebrationId: 1, createdAt: 1 }, name: 'celebrationId_createdAt' },
    // GET /public/i/:token looks the link up by its hash; one guest per link. Sparse: guests without a
    // link have no inviteTokenHash field at all.
    { key: { inviteTokenHash: 1 }, unique: true, sparse: true, name: 'inviteTokenHash_unique' },
    // Stage 5: a public RSVP's browser token (POST /public/rsvp, GET /public/rsvp/mine); one guest per
    // token. Sparse: only public RSVP guests have the field.
    { key: { responseTokenHash: 1 }, unique: true, sparse: true, name: 'responseTokenHash_unique' },
  ],
  [COLLECTION_NAMES.rsvps]: [
    // one answer per guest per event: a resubmission upserts on this key
    { key: { eventId: 1, guestId: 1 }, unique: true, name: 'eventId_guestId_unique' },
    // the owner's list and stats, celebration cascade deletes, export
    { key: { celebrationId: 1, eventId: 1 }, name: 'celebrationId_eventId' },
    // a guest's answers (personal page, deleting a guest)
    { key: { guestId: 1 }, name: 'guestId' },
    // Stage 9: the couple overview's recent activity (newest answers of a celebration first)
    { key: { celebrationId: 1, updatedAt: -1 }, name: 'celebrationId_updatedAt' },
  ],
  [COLLECTION_NAMES.registryItems]: [
    // the registry in order (public list, owner list), the 300-per-celebration count, cascade deletes
    { key: { celebrationId: 1, order: 1 }, name: 'celebrationId_order' },
  ],
  [COLLECTION_NAMES.reservations]: [
    // an item's active reservations (item delete, the 5-per-guest check), the owner's filter by item
    { key: { itemId: 1, status: 1 }, name: 'itemId_status' },
    // the owner's list (newest first), celebration cascade deletes, export
    { key: { celebrationId: 1, createdAt: 1 }, name: 'celebrationId_createdAt' },
    // a guest's reservations (GET /public/registry/mine, deleting a guest)
    { key: { guestId: 1 }, name: 'guestId' },
    // POST /public/registry/cancel and GET …/mine look a reservation up by its manage token's hash
    { key: { manageTokenHash: 1 }, unique: true, name: 'manageTokenHash_unique' },
    // a repeated reserve (same idempotencyKey) returns the first reservation instead of holding twice
    {
      key: { celebrationId: 1, idempotencyKey: 1 },
      unique: true,
      name: 'celebrationId_idempotencyKey_unique',
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
  ],
  [COLLECTION_NAMES.giftGoals]: [
    // goals in order (public and owner lists), the 50-per-celebration count, cascade deletes
    { key: { celebrationId: 1, order: 1 }, name: 'celebrationId_order' },
  ],
  [COLLECTION_NAMES.contributions]: [
    // the owner's pledge list (newest first), the summary, the CSV, celebration cascade deletes, export
    { key: { celebrationId: 1, createdAt: 1 }, name: 'celebrationId_createdAt' },
    // a goal's pledges (goal delete is refused while any exist), the owner's filter by goal and status
    { key: { goalId: 1, status: 1 }, name: 'goalId_status' },
    // a guest's pledges (GET /public/gifts/mine, deleting a guest)
    { key: { guestId: 1 }, name: 'guestId' },
    // POST /public/gifts/withdraw and GET …/mine look a pledge up by its manage token's hash
    { key: { manageTokenHash: 1 }, unique: true, name: 'manageTokenHash_unique' },
    // a repeated pledge (same idempotencyKey) returns the first one instead of recording twice
    {
      key: { celebrationId: 1, idempotencyKey: 1 },
      unique: true,
      name: 'celebrationId_idempotencyKey_unique',
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
  ],
  [COLLECTION_NAMES.celebrationMedia]: [
    // a celebration's uploads by album (the current and pending UPI QR), cascade deletes
    { key: { celebrationId: 1, album: 1 }, name: 'celebrationId_album' },
    // Stage 10: an album in order (gallery, album links, the public page), the album-size limits
    { key: { celebrationId: 1, album: 1, order: 1 }, name: 'celebrationId_album_order' },
    // Stage 10: an event's invitation items (event delete, the 6-per-event limit)
    { key: { celebrationId: 1, eventId: 1 }, name: 'celebrationId_eventId' },
    // Stage 10: the cleanup worker's abandoned uploads and deferred object deletes
    { key: { status: 1, createdAt: 1 }, name: 'status_createdAt' },
    // Stage 10: external links due for a check (the cleanup worker)
    {
      key: { 'linkCheck.nextCheckAt': 1 },
      name: 'linkCheck_nextCheckAt',
      partialFilterExpression: { kind: 'external' },
    },
  ],
  [COLLECTION_NAMES.linkChecks]: [
    // one row per URL a site uses; GET /celebrations/:id/link-checks, cascade deletes
    { key: { celebrationId: 1, urlHash: 1 }, unique: true, name: 'celebrationId_urlHash_unique' },
    // rows due for a check (the cleanup worker)
    { key: { nextCheckAt: 1 }, name: 'nextCheckAt' },
  ],
  [COLLECTION_NAMES.webHandoffs]: [
    // POST /auth/web-handoff/exchange looks the code up by its hash; one document per code
    { key: { codeHash: 1 }, unique: true, name: 'codeHash_unique' },
    // the 5-open-codes-per-user cap, and deletion on sign-out-everywhere / account deletion
    { key: { userId: 1, expiresAt: 1 }, name: 'userId_expiresAt' },
    // TTL: gone as soon as the 60-second code expires (the exchange also checks expiresAt itself)
    { key: { expiresAt: 1 }, name: 'expiresAt_ttl', expireAfterSeconds: 0 },
  ],
  [COLLECTION_NAMES.events]: [
    { key: { coupleId: 1, seq: 1 }, unique: true, name: 'coupleId_seq_unique' }, // sync replay, GET /events
    { key: { 'push.state': 1, 'push.leaseUntil': 1 }, name: 'push_state_leaseUntil' }, // outbox worker lease
    // cleanup: drop an unlinked couple's final event after the 7-day retention (tiny partial index)
    {
      key: { createdAt: 1 },
      name: 'unlinked_createdAt',
      partialFilterExpression: { type: 'couple.unlinked' },
    },
  ],
};

export async function ensureIndexes(db: Db): Promise<void> {
  for (const [name, specs] of Object.entries(INDEXES)) {
    if (specs.length === 0) continue;
    await db.collection(name).createIndexes(specs);
  }
}
