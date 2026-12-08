import type { Db, Document } from 'mongodb';
import { COLLECTION_NAMES } from './collections.js';
import {
  CHAT_WALLPAPER_STYLES,
  EVENT_TYPES,
  LIST_KINDS,
  MEDIA_CATEGORIES,
  MESSAGE_TYPES,
  MILESTONE_KINDS,
  PING_TYPES,
} from './types.js';

/**
 * MongoDB `$jsonSchema` validators for the main collections. They are a safety net under the Zod
 * input validation and TypeScript types: a bug that writes a malformed document fails loudly
 * instead of silently corrupting data.
 */

const objectId = { bsonType: 'objectId' } as const;
const nullableObjectId = { bsonType: ['objectId', 'null'] } as const;
const date = { bsonType: 'date' } as const;
const nullableDate = { bsonType: ['date', 'null'] } as const;
const string = { bsonType: 'string' } as const;
const nullableString = { bsonType: ['string', 'null'] } as const;
const bool = { bsonType: 'bool' } as const;
const nullableInt = { bsonType: ['int', 'long', 'double', 'null'] } as const;

const hhmm = { bsonType: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' } as const;
/**
 * A short snake_case value (a kind, a mode, an outcome) in collections created after the live
 * database stopped accepting collMod: a pattern, never an enum, so a later value passes as it is.
 */
const code = { bsonType: 'string', pattern: '^[a-z][a-z0-9_]{0,31}$' } as const;

const preferences = {
  bsonType: 'object',
  required: [
    'notificationsEnabled',
    'previewInNotifications',
    'quietHours',
    'allowPushInQuietHours',
    'pingCooldownSeconds',
    'widgetPrivacy',
    'reducedMotion',
  ],
  properties: {
    notificationsEnabled: bool,
    previewInNotifications: bool,
    quietHours: {
      bsonType: 'object',
      required: ['enabled', 'start', 'end', 'timeZone'],
      properties: { enabled: bool, start: hhmm, end: hhmm, timeZone: string },
    },
    allowPushInQuietHours: bool,
    pingCooldownSeconds: { bsonType: ['int', 'long', 'double'], minimum: 0 },
    widgetPrivacy: {
      bsonType: 'object',
      required: ['showPhoto', 'showNoteText', 'showEmoji'],
      properties: { showPhoto: bool, showNoteText: bool, showEmoji: bool },
    },
    reducedMotion: bool,
  },
};

export const VALIDATORS: Record<string, Document> = {
  [COLLECTION_NAMES.users]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'email',
        'displayName',
        'passwordHash',
        'avatarMediaId',
        'activeCoupleId',
        'preferences',
        'createdAt',
        'updatedAt',
        'deletedAt',
      ],
      properties: {
        email: { bsonType: 'string', pattern: '^[^A-Z]*$' }, // stored lowercased
        displayName: { bsonType: 'string', minLength: 1, maxLength: 60 },
        passwordHash: nullableString, // null: Google-only / claimed-unverified / deleted
        googleSub: { bsonType: 'string', minLength: 1, maxLength: 255 }, // optional
        emailVerifiedAt: nullableDate, // optional (legacy documents lack it)
        avatarMediaId: nullableObjectId,
        activeCoupleId: nullableObjectId,
        preferences,
        // optional profile fields (added after v1; never in `required`, older documents lack them)
        birthday: { bsonType: ['string', 'null'], pattern: '^(\\d{4}|-)-\\d{2}-\\d{2}$' },
        timeZone: { bsonType: ['string', 'null'], minLength: 1, maxLength: 64 },
        shareLocalTime: bool,
        city: {
          bsonType: ['object', 'null'],
          required: ['name', 'latitude', 'longitude'],
          properties: {
            name: { bsonType: 'string', minLength: 1, maxLength: 80 },
            latitude: { bsonType: ['double', 'int', 'long'], minimum: -90, maximum: 90 },
            longitude: { bsonType: ['double', 'int', 'long'], minimum: -180, maximum: 180 },
          },
        },
        shareWeather: bool,
        createdAt: date,
        updatedAt: date,
        deletedAt: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.sessions]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'familyId', 'refreshHash', 'expiresAt', 'createdAt'],
      properties: {
        userId: objectId,
        familyId: objectId,
        refreshHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        expiresAt: date,
        createdAt: date,
        lastUsedAt: nullableDate,
        rotatedAt: nullableDate,
        revokedAt: nullableDate,
        revokedReason: nullableString,
        deviceId: nullableString,
        userAgent: nullableString,
        replacedBy: nullableObjectId, // optional (refresh grace window)
      },
    },
  },
  [COLLECTION_NAMES.passwordResets]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'tokenHash', 'expiresAt', 'createdAt'],
      properties: {
        userId: objectId,
        tokenHash: string,
        expiresAt: date,
        usedAt: nullableDate,
        createdAt: date,
      },
    },
  },
  [COLLECTION_NAMES.emailVerifications]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'codeHash', 'expiresAt', 'attempts', 'createdAt'],
      properties: {
        userId: objectId,
        codeHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        expiresAt: date,
        attempts: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        createdAt: date,
      },
    },
  },
  [COLLECTION_NAMES.couples]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['status', 'memberIds', 'createdBy', 'eventSeq', 'createdAt', 'updatedAt'],
      properties: {
        status: { enum: ['pending', 'active', 'ended'] },
        memberIds: { bsonType: 'array', minItems: 1, maxItems: 2, items: objectId, uniqueItems: true },
        createdBy: objectId,
        eventSeq: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        relationshipStartDate: { bsonType: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        nextMeetingDate: nullableDate,
        nextMeetingLabel: nullableString,
        sharedPreferences: { bsonType: 'object' },
        // optional (added later; never in `required`)
        chatWallpaper: {
          bsonType: ['object', 'null'],
          required: ['style', 'photoMediaId', 'setBy', 'setAt'],
          properties: {
            style: { enum: [...CHAT_WALLPAPER_STYLES] },
            photoMediaId: nullableObjectId,
            setBy: objectId,
            setAt: date,
          },
        },
        createdAt: date,
        updatedAt: date,
        activatedAt: nullableDate,
        endedAt: nullableDate,
        endedBy: nullableObjectId,
        purgedAt: nullableDate, // optional (unlink purge marker; never in `required`)
      },
    },
  },
  [COLLECTION_NAMES.invitations]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'inviterId', 'codeHash', 'status', 'expiresAt', 'createdAt'],
      properties: {
        coupleId: objectId,
        inviterId: objectId,
        codeHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        status: { enum: ['open', 'accepted', 'revoked'] },
        expiresAt: date,
        createdAt: date,
        acceptedBy: nullableObjectId,
        acceptedAt: nullableDate,
        revokedAt: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.pings]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'senderId',
        'recipientId',
        'type',
        'emoji',
        'status',
        'createdAt',
        'idempotencyKey',
      ],
      properties: {
        coupleId: objectId,
        senderId: objectId,
        recipientId: objectId,
        type: { enum: [...PING_TYPES] },
        emoji: { bsonType: 'string', minLength: 1 },
        message: { bsonType: ['string', 'null'], maxLength: 140 },
        status: { enum: ['accepted', 'delivered', 'seen'] },
        createdAt: date,
        deliveredAt: nullableDate,
        seenAt: nullableDate,
        idempotencyKey: string,
      },
    },
  },
  [COLLECTION_NAMES.messages]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'senderId', 'recipientId', 'type', 'createdAt', 'idempotencyKey'],
      properties: {
        coupleId: objectId,
        senderId: objectId,
        recipientId: objectId,
        type: { enum: [...MESSAGE_TYPES] },
        text: { bsonType: ['string', 'null'], maxLength: 2000 },
        mediaId: nullableObjectId,
        createdAt: date,
        editedAt: nullableDate,
        deletedAt: nullableDate,
        readAt: nullableDate,
        idempotencyKey: string,
        // optional view-once fields (added after v1; never in `required`)
        viewOnce: bool,
        openedAt: nullableDate,
        viewOnceExpiredAt: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.media]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'ownerId',
        'category',
        'mimeType',
        'sizeBytes',
        'status',
        'storageKey',
        'createdAt',
        'objectDeleted',
      ],
      properties: {
        coupleId: objectId,
        ownerId: objectId,
        category: { enum: [...MEDIA_CATEGORIES] },
        mimeType: string,
        sizeBytes: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        durationMs: nullableInt,
        width: nullableInt,
        height: nullableInt,
        status: { enum: ['pending', 'ready', 'deleted'] },
        storageKey: {
          bsonType: 'string',
          pattern: '^couples/[a-f0-9]{24}/(photo|voice|avatar|wallpaper)/[a-f0-9]{24}\\.[a-z0-9]+$',
        },
        createdAt: date,
        readyAt: nullableDate,
        deletedAt: nullableDate,
        objectDeleted: bool,
        // optional view-once fields (added after v1; never in `required`)
        viewOnce: bool,
        openedAt: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.deviceTokens]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'deviceId', 'platform', 'token', 'appVersion', 'createdAt', 'updatedAt'],
      properties: {
        userId: objectId,
        deviceId: { bsonType: 'string', minLength: 1, maxLength: 128 },
        platform: { enum: ['android'] },
        token: { bsonType: 'string', minLength: 1 },
        appVersion: string,
        model: nullableString,
        createdAt: date,
        updatedAt: date,
        // optional delivery-health fields (stream: delivery; never in `required`)
        lastPushSentAt: nullableDate,
        lastPushSentPriority: { enum: ['high', 'normal', null] },
        lastPushAckAt: nullableDate,
        lastPushPriority: { enum: ['high', 'normal', null] },
        lastPushDowngraded: bool,
        healthFlags: { bsonType: 'array', maxItems: 16, items: { bsonType: 'string', maxLength: 40 } },
        sdkInt: nullableInt, // optional (Android API level, added later)
      },
    },
  },
  [COLLECTION_NAMES.memories]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'createdBy', 'mediaId', 'pinned', 'createdAt', 'updatedAt'],
      properties: {
        coupleId: objectId,
        createdBy: objectId,
        mediaId: objectId,
        caption: { bsonType: ['string', 'null'], maxLength: 500 },
        takenAt: nullableDate,
        pinned: bool,
        createdAt: date,
        updatedAt: date,
        deletedAt: nullableDate,
        sourceMessageId: nullableObjectId, // optional (auto-memories from chat photos)
      },
    },
  },
  [COLLECTION_NAMES.milestones]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'createdBy', 'title', 'date', 'kind', 'visibility', 'createdAt', 'updatedAt'],
      properties: {
        coupleId: objectId,
        createdBy: objectId,
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        date: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        kind: { enum: [...MILESTONE_KINDS] },
        visibility: { enum: ['shared'] },
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  [COLLECTION_NAMES.lists]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'createdBy',
        'updatedBy',
        'title',
        'kind',
        'body',
        'items',
        'pinned',
        'version',
        'createdAt',
        'updatedAt',
        'deletedAt',
      ],
      properties: {
        coupleId: objectId,
        createdBy: objectId,
        updatedBy: objectId,
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        kind: { enum: [...LIST_KINDS] },
        body: { bsonType: 'string', maxLength: 10000 },
        items: {
          bsonType: 'array',
          maxItems: 200,
          items: {
            bsonType: 'object',
            required: ['id', 'text', 'done', 'doneBy', 'doneAt'],
            properties: {
              id: { bsonType: 'string', minLength: 1, maxLength: 32 },
              text: { bsonType: 'string', minLength: 1, maxLength: 300 },
              done: bool,
              doneBy: nullableObjectId,
              doneAt: nullableDate,
              // optional (item attribution, added later; never in `required`)
              addedBy: nullableObjectId,
              addedAt: nullableDate,
            },
          },
        },
        pinned: bool,
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        createdAt: date,
        updatedAt: date,
        deletedAt: nullableDate,
        // Format and retry key: OPTIONAL and never in `required`. Only fresh databases get these
        // rules: the live validator cannot change (no collMod), and it accepts them as extra fields.
        // marker is a plain string so a new marker never needs collMod (Zod is the allow-list).
        marker: { bsonType: 'string', minLength: 1, maxLength: 20 },
        checkboxes: bool,
        clientKey: { bsonType: 'string', minLength: 1, maxLength: 64 },
      },
    },
  },
  [COLLECTION_NAMES.widgetBoards]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'authorId', 'note', 'emoji', 'mood', 'photoMediaId', 'createdAt', 'updatedAt'],
      properties: {
        coupleId: objectId,
        authorId: objectId,
        note: { bsonType: ['string', 'null'], maxLength: 140 },
        emoji: { bsonType: ['string', 'null'], minLength: 1, maxLength: 16 },
        mood: { bsonType: ['string', 'null'], maxLength: 40 },
        photoMediaId: nullableObjectId,
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  [COLLECTION_NAMES.sos]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'senderId', 'recipientId', 'message', 'createdAt', 'acknowledgedAt'],
      properties: {
        coupleId: objectId,
        senderId: objectId,
        recipientId: objectId,
        message: { bsonType: ['string', 'null'], maxLength: 140 },
        createdAt: date,
        acknowledgedAt: nullableDate,
        // optional safety fields (added later; never in `required`). Only fresh databases get these
        // rules: the live validator cannot change, and it accepts unknown optional fields anyway.
        panic: bool,
        deliveredAt: nullableDate,
        delivery: { bsonType: ['object', 'null'] },
        resolvedAt: nullableDate,
        idempotencyKey: { bsonType: 'string', minLength: 1, maxLength: 64 },
        raisedEventId: objectId,
        raisedSeq: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        pushCount: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        lastPushAt: nullableDate,
        raiseLeaseUntil: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.games]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'kind',
        'createdBy',
        'memberIds',
        'status',
        'open',
        'round',
        'moves',
        'winnerId',
        'loserId',
        'challenge',
        'answer',
        'createdAt',
        'updatedAt',
        'completedAt',
      ],
      properties: {
        coupleId: objectId,
        // `kind`, `status`, `move` and `challenge.chosen` are plain strings on purpose: the API (Zod)
        // is the allow-list, so adding a game kind, status or move never needs collMod (which the
        // production DB user cannot run).
        kind: string,
        createdBy: objectId,
        memberIds: { bsonType: 'array', minItems: 2, maxItems: 2, items: objectId },
        status: string,
        open: bool,
        round: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        moves: {
          bsonType: 'array',
          maxItems: 2,
          items: {
            bsonType: 'object',
            required: ['userId', 'move', 'at'],
            properties: { userId: objectId, move: string, at: date },
          },
        },
        winnerId: nullableObjectId,
        loserId: nullableObjectId,
        challenge: {
          bsonType: ['object', 'null'],
          // truth/dare are guaranteed by the API; not `required` here so games written in the earlier
          // single-challenge shape ({ kind, text }) can still be cancelled.
          required: ['by', 'at'],
          properties: {
            truth: { bsonType: 'string', minLength: 1, maxLength: 200 },
            dare: { bsonType: 'string', minLength: 1, maxLength: 200 },
            by: objectId,
            at: date,
            chosen: nullableString,
            chosenAt: nullableDate,
            doneAt: nullableDate,
            confirmedAt: nullableDate,
            rejectNote: { bsonType: ['string', 'null'], maxLength: 200 },
          },
        },
        answer: { bsonType: ['string', 'null'], maxLength: 500 },
        createdAt: date,
        updatedAt: date,
        completedAt: nullableDate,
        cancelledAt: nullableDate,
        cancelledBy: nullableObjectId,
        // Games stream: OPTIONAL on purpose and never in `required`. The live DB user cannot collMod,
        // so production keeps the older validator, which accepts these because it sets no
        // additionalProperties. They only tighten fresh databases (tests, local).
        prize: nullableString,
        ttt: {
          bsonType: ['object', 'null'],
          properties: {
            board: { bsonType: 'array', minItems: 9, maxItems: 9, items: { bsonType: ['string', 'null'] } },
            xId: objectId,
            turnId: nullableObjectId,
            moveCount: { bsonType: ['int', 'long', 'double'], minimum: 0, maximum: 9 },
            lastCell: nullableInt,
            line: { bsonType: ['array', 'null'], maxItems: 3 },
          },
        },
        quiz: {
          bsonType: ['object', 'null'],
          properties: {
            source: string,
            items: { bsonType: 'array', minItems: 1, maxItems: 10 },
            players: { bsonType: 'array', minItems: 2, maxItems: 2 },
            matches: nullableInt,
          },
        },
      },
    },
  },
  // safety: a new collection, so it is created with this validator at boot (no collMod needed)
  [COLLECTION_NAMES.liveLocations]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'userId',
        'viewerId',
        'reason',
        'sosId',
        'live',
        'startedAt',
        'expiresAt',
        'purgeAt',
        'fix',
        'lastSeenAt',
        'stoppedAt',
        'updatedAt',
      ],
      properties: {
        coupleId: objectId,
        userId: objectId,
        viewerId: objectId,
        // plain string: Zod is the allow-list, so a new reason never needs collMod
        reason: { bsonType: 'string', minLength: 1, maxLength: 32 },
        sosId: nullableObjectId,
        live: bool,
        startedAt: date,
        expiresAt: nullableDate,
        purgeAt: date,
        fix: {
          bsonType: ['object', 'null'],
          required: ['lat', 'lng', 'accuracyM', 'at', 'batteryPct'],
          properties: {
            lat: { bsonType: ['double', 'int', 'long'], minimum: -90, maximum: 90 },
            lng: { bsonType: ['double', 'int', 'long'], minimum: -180, maximum: 180 },
            accuracyM: { bsonType: ['double', 'int', 'long'], minimum: 0, maximum: 50000 },
            at: date,
            batteryPct: { bsonType: ['int', 'long', 'double', 'null'], minimum: 0, maximum: 100 },
          },
        },
        lastSeenAt: date,
        stoppedAt: nullableDate,
        updatedAt: date,
      },
    },
  },
  // A new collection, so it is created with this validator at boot (no collMod needed). No enums and
  // no additionalProperties: the production DB user can never change this validator afterwards, so
  // a new kind, repeat or field must already pass it (Zod is the allow-list).
  [COLLECTION_NAMES.calendarEntries]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'createdBy',
        'updatedBy',
        'kind',
        'title',
        'date',
        'repeat',
        'reminders',
        'remindUserIds',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        coupleId: objectId,
        createdBy: objectId,
        updatedBy: objectId,
        kind: code,
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        notes: { bsonType: ['string', 'null'], maxLength: 2000 },
        emoji: { bsonType: ['string', 'null'], minLength: 1, maxLength: 16 },
        date: { bsonType: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        endDate: { bsonType: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        time: { bsonType: ['string', 'null'], pattern: hhmm.pattern },
        durationMinutes: { bsonType: ['int', 'long', 'double', 'null'], minimum: 1 },
        timeZone: { bsonType: ['string', 'null'], minLength: 1, maxLength: 64 },
        repeat: code,
        repeatUntil: { bsonType: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        reminders: {
          bsonType: 'array',
          maxItems: 16,
          items: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        },
        remindUserIds: { bsonType: 'array', maxItems: 2, items: objectId },
        pinned: bool,
        doneAt: nullableDate,
        doneBy: nullableObjectId,
        source: {
          bsonType: ['object', 'null'],
          required: ['kind'],
          properties: {
            kind: code,
            messageId: objectId,
            listId: objectId,
            itemId: { bsonType: 'string', minLength: 1, maxLength: 32 },
          },
        },
        clientKey: { bsonType: ['string', 'null'], minLength: 1, maxLength: 64 },
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // Wake together: a new collection, created with this validator at boot. Like calendarEntries: no
  // enums, no additionalProperties, and only the member fields every build writes are required.
  [COLLECTION_NAMES.alarms]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'coupleId',
        'createdBy',
        'updatedBy',
        'mode',
        'time',
        'timeZone',
        'days',
        'onceAt',
        'enabled',
        'snoozeMinutes',
        'version',
        'createdAt',
        'updatedAt',
        'members',
      ],
      properties: {
        coupleId: objectId,
        createdBy: objectId,
        updatedBy: objectId,
        mode: code,
        label: { bsonType: ['string', 'null'], maxLength: 40 },
        time: hhmm,
        timeZone: { bsonType: 'string', minLength: 1, maxLength: 64 },
        days: {
          bsonType: 'array',
          maxItems: 7,
          items: { bsonType: ['int', 'long', 'double'], minimum: 1, maximum: 7 },
        },
        onceAt: nullableDate,
        enabled: bool,
        snoozeMinutes: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        createdAt: date,
        updatedAt: date,
        members: {
          bsonType: 'array',
          maxItems: 2,
          items: {
            bsonType: 'object',
            required: ['userId', 'ring'],
            properties: {
              userId: objectId,
              ring: bool,
              skips: { bsonType: 'array', maxItems: 31, items: date },
              ready: { bsonType: ['bool', 'null'] },
              reason: { bsonType: ['string', 'null'], maxLength: 32 },
              armedFor: nullableDate,
              reportedAt: nullableDate,
              lastWake: {
                bsonType: ['object', 'null'],
                required: ['occurrence', 'outcome', 'at'],
                properties: {
                  occurrence: date,
                  outcome: code,
                  at: date,
                  snoozes: { bsonType: ['int', 'long', 'double'], minimum: 0 },
                },
              },
            },
          },
        },
      },
    },
  },
  // Celebrations (events and registry module): new collections, created with these validators at
  // boot. Like calendarEntries: patterns instead of enums and no additionalProperties, so later
  // stages can add statuses and optional fields (cover, upi, invitation, …) without a collMod.
  [COLLECTION_NAMES.celebrations]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'ownerUserId',
        'slug',
        'title',
        'partnerNames',
        'status',
        'templateId',
        'templateSettings',
        'personalLinks',
        'presence',
        'gifts',
        'timeZone',
        'publishedAt',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        ownerUserId: objectId,
        slug: { bsonType: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$' },
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        partnerNames: {
          bsonType: 'object',
          required: ['a', 'b'],
          properties: {
            a: { bsonType: 'string', minLength: 1, maxLength: 60 },
            b: { bsonType: 'string', minLength: 1, maxLength: 60 },
          },
        },
        story: { bsonType: ['string', 'null'], maxLength: 4000 },
        status: code,
        templateId: { bsonType: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,39}$' },
        templateSettings: { bsonType: 'object' },
        personalLinks: bool,
        presence: {
          bsonType: 'object',
          required: ['enabled', 'message'],
          properties: { enabled: bool, message: { bsonType: ['string', 'null'], maxLength: 500 } },
        },
        gifts: {
          bsonType: 'object',
          required: ['money', 'physical'],
          properties: { money: bool, physical: bool },
        },
        timeZone: { bsonType: 'string', minLength: 1, maxLength: 64 },
        publishedAt: nullableDate,
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        updatedBy: objectId,
        createdAt: date,
        updatedAt: date,
        // Stage 7, optional (never required). The live database keeps its stage 1 validator (no
        // collMod there), which has no additionalProperties, so this field passes it as it is.
        upi: {
          bsonType: 'object',
          properties: {
            // the UPI ID pattern is the API's (Zod); here only the type and an upper bound
            upiId: { bsonType: ['string', 'null'], maxLength: 330 },
            payeeName: { bsonType: ['string', 'null'], maxLength: 80 },
            qrMediaId: nullableObjectId,
          },
        },
        // Stage 9, optional (never required); pass the live stage 1 validator as they are.
        contributorVisibility: code,
        lastGiftPushAt: nullableDate,
        // Stage 10, optional (never required); pass the live stage 1 validator as they are.
        cover: { bsonType: ['object', 'null'], properties: { mediaId: objectId } },
        mediaSeq: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        linksSyncedAt: nullableDate,
      },
    },
  },
  [COLLECTION_NAMES.celebrationEvents]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'slug',
        'kind',
        'title',
        'startsAt',
        'venue',
        'schedule',
        'rsvpOpen',
        'order',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        slug: { bsonType: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$' },
        kind: code,
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        description: { bsonType: ['string', 'null'], maxLength: 4000 },
        startsAt: date,
        endsAt: nullableDate,
        venue: {
          bsonType: 'object',
          properties: {
            name: { bsonType: ['string', 'null'], maxLength: 300 },
            address: { bsonType: ['string', 'null'], maxLength: 300 },
            mapUrl: { bsonType: ['string', 'null'], pattern: '^https://', maxLength: 2000 },
          },
        },
        schedule: {
          bsonType: 'array',
          maxItems: 30,
          items: {
            bsonType: 'object',
            required: ['time', 'title'],
            properties: {
              time: hhmm,
              title: { bsonType: 'string', minLength: 1, maxLength: 120 },
              note: { bsonType: ['string', 'null'], maxLength: 500 },
            },
          },
        },
        dressCode: { bsonType: ['string', 'null'], maxLength: 300 },
        rsvpOpen: bool,
        rsvpDeadline: nullableDate,
        order: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        updatedBy: objectId,
        createdAt: date,
        updatedAt: date,
        // Stage 10, optional: the event's invitation (mode is a pattern, never an enum).
        invitation: {
          bsonType: 'object',
          properties: { mode: code, mediaIds: { bsonType: 'array', maxItems: 20, items: objectId } },
        },
      },
    },
  },
  // Guests (stage 3): created at boot with this validator. Patterns only, no enums and no
  // additionalProperties (the production database user cannot collMod), so later sources and RSVP
  // fields pass as they are.
  [COLLECTION_NAMES.guests]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'name',
        'partySizeMax',
        'eventIds',
        'openCount',
        'source',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        name: { bsonType: 'string', minLength: 1, maxLength: 120 },
        phone: { bsonType: ['string', 'null'], maxLength: 30 },
        email: { bsonType: ['string', 'null'], maxLength: 254 },
        household: { bsonType: ['string', 'null'], maxLength: 120 },
        partySizeMax: { bsonType: ['int', 'long', 'double'], minimum: 1, maximum: 20 },
        eventIds: { bsonType: 'array', maxItems: 100, items: objectId },
        inviteTokenHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        inviteTokenCreatedAt: date,
        openedAt: nullableDate,
        lastOpenedAt: nullableDate,
        openCount: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        source: code,
        notes: { bsonType: ['string', 'null'], maxLength: 1000 },
        // stage 5 (optional; an existing collection keeps its stored validator, which accepts them)
        responseTokenHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        possibleDuplicateOf: objectId,
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        updatedBy: objectId,
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // RSVPs (stage 5): a new collection, created at boot with this validator. Patterns only, no enums
  // and no additionalProperties, so a later status, gift intent or field passes as it is.
  [COLLECTION_NAMES.rsvps]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'eventId',
        'guestId',
        'status',
        'partySize',
        'giftIntent',
        'via',
        'respondedAt',
        'updatedAt',
        'version',
      ],
      properties: {
        celebrationId: objectId,
        eventId: objectId,
        guestId: objectId,
        status: code,
        partySize: { bsonType: ['int', 'long', 'double'], minimum: 0, maximum: 20 },
        giftIntent: code,
        message: { bsonType: ['string', 'null'], maxLength: 500 },
        dietary: { bsonType: ['string', 'null'], maxLength: 200 },
        via: code,
        respondedAt: date,
        updatedAt: date,
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
      },
    },
  },
  // Registry items (stage 6): a new collection, created at boot with this validator. Patterns only, no
  // enums and no additionalProperties, so a later status or field passes as it is. "Fully reserved" is
  // derived from the counters and never stored.
  [COLLECTION_NAMES.registryItems]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'name',
        'quantityRequired',
        'quantityReserved',
        'quantityDelivered',
        'status',
        'order',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        name: { bsonType: 'string', minLength: 1, maxLength: 120 },
        description: { bsonType: ['string', 'null'], maxLength: 1000 },
        imageUrl: { bsonType: ['string', 'null'], pattern: '^https://', maxLength: 2000 },
        imageMediaId: nullableObjectId, // stage 10, optional
        productUrl: { bsonType: ['string', 'null'], pattern: '^https://', maxLength: 2000 },
        pricePaise: { bsonType: ['int', 'long', 'double', 'null'], minimum: 0, maximum: 100000000 },
        quantityRequired: { bsonType: ['int', 'long', 'double'], minimum: 1, maximum: 100 },
        quantityReserved: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        quantityDelivered: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        status: code,
        order: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        updatedBy: objectId,
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // Reservations (stage 6): a new collection, created at boot with this validator. Patterns only.
  [COLLECTION_NAMES.reservations]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'itemId',
        'guestId',
        'quantity',
        'status',
        'manageTokenHash',
        'via',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        itemId: objectId,
        guestId: objectId,
        quantity: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        status: code,
        manageTokenHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        via: code,
        note: { bsonType: ['string', 'null'], maxLength: 300 },
        idempotencyKey: { bsonType: 'string', minLength: 1, maxLength: 64 },
        cancelledBy: code,
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // Gift goals (stage 7): a new collection, created at boot with this validator. Patterns only, no enums
  // and no additionalProperties. confirmedPaise is never negative.
  [COLLECTION_NAMES.giftGoals]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'title',
        'confirmedPaise',
        'status',
        'progressDisplay',
        'order',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        title: { bsonType: 'string', minLength: 1, maxLength: 120 },
        description: { bsonType: ['string', 'null'], maxLength: 1000 },
        imageUrl: { bsonType: ['string', 'null'], pattern: '^https://', maxLength: 2000 },
        imageMediaId: nullableObjectId, // stage 10, optional
        targetPaise: { bsonType: ['int', 'long', 'double', 'null'], minimum: 100 },
        confirmedPaise: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        status: code,
        progressDisplay: code,
        order: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        updatedBy: objectId,
        lastPledgeAt: date,
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // Pledges (stage 7): a new collection, created at boot with this validator. Patterns only. A pledge is
  // a record; Risaina never holds the money. guestId becomes null when the couple deletes the guest.
  [COLLECTION_NAMES.contributions]: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'celebrationId',
        'goalId',
        'guestId',
        'amountPaise',
        'method',
        'status',
        'idempotencyKey',
        'manageTokenHash',
        'via',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        celebrationId: objectId,
        goalId: nullableObjectId,
        guestId: nullableObjectId,
        amountPaise: { bsonType: ['int', 'long', 'double'], minimum: 100, maximum: 100000000 },
        message: { bsonType: ['string', 'null'], maxLength: 500 },
        guestReference: { bsonType: ['string', 'null'], maxLength: 40 },
        method: code,
        status: code,
        decidedBy: nullableObjectId,
        decidedAt: nullableDate,
        idempotencyKey: { bsonType: 'string', minLength: 1, maxLength: 64 },
        manageTokenHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        via: code,
        version: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        createdAt: date,
        updatedAt: date,
      },
    },
  },
  // Celebration uploads and links (stage 7: the UPI QR; stage 10: cover, gallery, invitations, album
  // links, registry and goal pictures): created at boot with this validator. The stage 10 fields are all
  // optional (never required), so production's stored stage 7 validator, which has no
  // additionalProperties and leaves r2Key optional, accepts external rows and the new fields as they are.
  [COLLECTION_NAMES.celebrationMedia]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['celebrationId', 'kind', 'type', 'album', 'status', 'createdAt'],
      properties: {
        celebrationId: objectId,
        kind: code,
        type: code,
        album: code,
        r2Key: {
          bsonType: 'string',
          pattern: '^celebrations/[a-f0-9]{24}/[a-z][a-z0-9_]{0,31}/[a-f0-9]{24}\\.[a-z0-9]{1,8}$',
        },
        mimeType: { bsonType: 'string', pattern: '^[a-z]+/[a-z0-9.+-]+$' },
        sizeBytes: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        status: code,
        uploadedBy: objectId,
        objectDeleted: bool,
        createdAt: date,
        readyAt: nullableDate,
        deletedAt: nullableDate,
        // stage 10 (optional)
        url: { bsonType: 'string', pattern: '^https://', maxLength: 2000 },
        eventId: objectId,
        ownerRef: objectId,
        caption: { bsonType: ['string', 'null'], maxLength: 300 },
        order: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        width: nullableInt,
        height: nullableInt,
        thumbR2Key: {
          bsonType: 'string',
          pattern: '^celebrations/[a-f0-9]{24}/[a-z][a-z0-9_]{0,31}/[a-f0-9]{24}\\.thumb\\.[a-z0-9]{1,8}$',
        },
        thumbMimeType: { bsonType: 'string', pattern: '^[a-z]+/[a-z0-9.+-]+$' },
        thumbSizeBytes: { bsonType: ['int', 'long', 'double'], minimum: 0 },
        linkCheck: {
          bsonType: 'object',
          required: ['status', 'nextCheckAt'],
          properties: {
            status: code,
            httpStatus: nullableInt,
            checkedAt: nullableDate,
            nextCheckAt: date,
          },
        },
        lastManualCheckAt: date,
        updatedAt: date,
      },
    },
  },
  // Link checks of the external URLs a site uses outside celebrationMedia (stage 10): a new collection,
  // created at boot with this validator. Patterns only, no enums and no additionalProperties.
  [COLLECTION_NAMES.linkChecks]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['celebrationId', 'urlHash', 'url', 'status', 'nextCheckAt', 'createdAt'],
      properties: {
        celebrationId: objectId,
        urlHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        url: { bsonType: 'string', pattern: '^https://', maxLength: 2000 },
        image: bool,
        status: code,
        httpStatus: nullableInt,
        checkedAt: nullableDate,
        nextCheckAt: date,
        createdAt: date,
      },
    },
  },
  // Created at boot with this validator (stage 2). Patterns only, no enums and no additionalProperties,
  // like the celebrations: the production database user cannot collMod it later.
  [COLLECTION_NAMES.webHandoffs]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'codeHash', 'expiresAt', 'usedAt', 'createdAt'],
      properties: {
        userId: objectId,
        codeHash: { bsonType: 'string', pattern: '^[a-f0-9]{64}$' },
        expiresAt: date,
        usedAt: nullableDate,
        createdAt: date,
      },
    },
  },
  [COLLECTION_NAMES.events]: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['coupleId', 'seq', 'type', 'actorId', 'payload', 'createdAt', 'push'],
      properties: {
        coupleId: objectId,
        seq: { bsonType: ['int', 'long', 'double'], minimum: 1 },
        // A dotted-name pattern rather than an enum of EVENT_TYPES: adding an event type must not need
        // a validator change (collMod), which a readWrite-only Atlas user cannot run. The app's
        // EventType union / Zod enum is the real allow-list.
        type: { bsonType: 'string', pattern: '^[a-z][a-z_]*\\.[a-z][a-z_]*$' },
        actorId: objectId,
        payload: { bsonType: 'object' },
        createdAt: date,
        push: {
          bsonType: 'object',
          required: ['state', 'attempts'],
          properties: {
            state: { enum: ['pending', 'sent', 'skipped', 'failed'] },
            attempts: { bsonType: ['int', 'long', 'double'], minimum: 0 },
            leaseUntil: nullableDate,
            lastError: nullableString,
            skipReason: nullableString,
            sentAt: nullableDate,
            leaseId: nullableString, // optional (outbox lease id, added later)
          },
        },
      },
    },
  },
};

/** Collections whose validator could not be updated (missing dbAdmin privilege). */
export const validatorWarnings: string[] = [];

/** Create collections with validators (or update validators on existing collections). */
export async function ensureValidators(db: Db): Promise<void> {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, validator] of Object.entries(VALIDATORS)) {
    if (existing.has(name)) {
      try {
        await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
      } catch (err) {
        // Atlas users with only readWrite cannot run collMod. Keep serving with the existing
        // validator and say exactly what to fix (docs/GO_LIVE.md → "Database permissions").
        if (isPermissionError(err)) {
          validatorWarnings.push(name);
          if (name === COLLECTION_NAMES.events) await detectStaleEventTypes(db);
          continue;
        }
        throw err;
      }
    } else {
      try {
        await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
      } catch (err) {
        // createCollection is part of readWrite, so this should not happen; if a restricted role
        // refuses the validator option, still create the collection so the feature works.
        if (!isPermissionError(err)) throw err;
        validatorWarnings.push(name);
        await db.createCollection(name);
      }
    }
  }
}

function isPermissionError(err: unknown): boolean {
  const code = (err as { code?: number }).code;
  return code === 13 || code === 8000;
}

/**
 * Event types the app emits but the database's (old, un-updatable) `events` validator rejects.
 * Filled at boot when collMod on `events` is denied and the stored validator still has the strict
 * `type: { enum }` of earlier versions. Inserts of these types fail with DocumentValidationFailure
 * (code 121) until a dbAdmin restarts the server once; see EventPublisher for the fallback.
 */
export const staleEventTypes: string[] = [];

export async function detectStaleEventTypes(db: Db): Promise<void> {
  staleEventTypes.length = 0;
  try {
    const [info] = await db.listCollections({ name: COLLECTION_NAMES.events }).toArray();
    const options = (info as { options?: { validator?: Document } } | undefined)?.options;
    const allowed = options?.validator?.$jsonSchema?.properties?.type?.enum;
    if (!Array.isArray(allowed)) return; // no enum (pattern or no validator): every type is accepted
    for (const t of EVENT_TYPES) if (!allowed.includes(t)) staleEventTypes.push(t);
  } catch {
    // listCollections denied too: unknown. The publisher's code-121 handling still applies.
  }
}

export async function ensureSchema(db: Db): Promise<void> {
  await ensureValidators(db);
}
