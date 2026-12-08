import type { Collection, Db } from 'mongodb';
import type {
  AlarmDoc,
  CalendarEntryDoc,
  CelebrationDoc,
  CelebrationEventDoc,
  CelebrationMediaDoc,
  ContributionDoc,
  CoupleDoc,
  DeviceTokenDoc,
  EmailVerificationDoc,
  EventDoc,
  GameDoc,
  GiftGoalDoc,
  GuestDoc,
  InvitationDoc,
  LinkCheckDoc,
  ListDoc,
  LiveLocationDoc,
  MediaDoc,
  MemoryDoc,
  MessageDoc,
  MilestoneDoc,
  PasswordResetDoc,
  PingDoc,
  RegistryItemDoc,
  ReservationDoc,
  RsvpDoc,
  SessionDoc,
  SosDoc,
  UserDoc,
  WebHandoffDoc,
  WidgetBoardDoc,
} from './types.js';

export const COLLECTION_NAMES = {
  users: 'users',
  sessions: 'sessions',
  passwordResets: 'passwordResets',
  emailVerifications: 'emailVerifications',
  couples: 'couples',
  invitations: 'invitations',
  pings: 'pings',
  messages: 'messages',
  media: 'media',
  deviceTokens: 'deviceTokens',
  memories: 'memories',
  milestones: 'milestones',
  events: 'events',
  lists: 'lists',
  widgetBoards: 'widgetBoards',
  sos: 'sos',
  games: 'games',
  liveLocations: 'liveLocations', // safety: one overwrite document per sharer, never a history
  calendarEntries: 'calendarEntries',
  alarms: 'alarms', // wake together
  // Events and registry module. Never `events` (the sync log) or `invitations` (pairing codes).
  celebrations: 'celebrations',
  celebrationEvents: 'celebrationEvents',
  // App → website sign-in handoff codes (events and registry module, stage 2).
  webHandoffs: 'webHandoffs',
  // Guests of a celebration and their personal invitation links (events and registry module, stage 3).
  guests: 'guests',
  // One answer per guest per event (events and registry module, stage 5).
  rsvps: 'rsvps',
  // The gift registry and its reservations (events and registry module, stage 6).
  registryItems: 'registryItems',
  reservations: 'reservations',
  // Money gifts by UPI: the couple's goals, guests' pledges, and celebration uploads (the UPI QR)
  // (events and registry module, stages 7–8).
  giftGoals: 'giftGoals',
  contributions: 'contributions',
  celebrationMedia: 'celebrationMedia',
  // Link checks of the external URLs a site uses outside celebrationMedia (stage 10).
  linkChecks: 'linkChecks',
} as const;

export interface Collections {
  users: Collection<UserDoc>;
  sessions: Collection<SessionDoc>;
  passwordResets: Collection<PasswordResetDoc>;
  emailVerifications: Collection<EmailVerificationDoc>;
  couples: Collection<CoupleDoc>;
  invitations: Collection<InvitationDoc>;
  pings: Collection<PingDoc>;
  messages: Collection<MessageDoc>;
  media: Collection<MediaDoc>;
  deviceTokens: Collection<DeviceTokenDoc>;
  memories: Collection<MemoryDoc>;
  milestones: Collection<MilestoneDoc>;
  events: Collection<EventDoc>;
  lists: Collection<ListDoc>;
  widgetBoards: Collection<WidgetBoardDoc>;
  sos: Collection<SosDoc>;
  games: Collection<GameDoc>;
  liveLocations: Collection<LiveLocationDoc>;
  calendarEntries: Collection<CalendarEntryDoc>;
  alarms: Collection<AlarmDoc>;
  celebrations: Collection<CelebrationDoc>;
  celebrationEvents: Collection<CelebrationEventDoc>;
  webHandoffs: Collection<WebHandoffDoc>;
  guests: Collection<GuestDoc>;
  rsvps: Collection<RsvpDoc>;
  registryItems: Collection<RegistryItemDoc>;
  reservations: Collection<ReservationDoc>;
  giftGoals: Collection<GiftGoalDoc>;
  contributions: Collection<ContributionDoc>;
  celebrationMedia: Collection<CelebrationMediaDoc>;
  linkChecks: Collection<LinkCheckDoc>;
}

export function getCollections(db: Db): Collections {
  return {
    users: db.collection<UserDoc>(COLLECTION_NAMES.users),
    sessions: db.collection<SessionDoc>(COLLECTION_NAMES.sessions),
    passwordResets: db.collection<PasswordResetDoc>(COLLECTION_NAMES.passwordResets),
    emailVerifications: db.collection<EmailVerificationDoc>(COLLECTION_NAMES.emailVerifications),
    couples: db.collection<CoupleDoc>(COLLECTION_NAMES.couples),
    invitations: db.collection<InvitationDoc>(COLLECTION_NAMES.invitations),
    pings: db.collection<PingDoc>(COLLECTION_NAMES.pings),
    messages: db.collection<MessageDoc>(COLLECTION_NAMES.messages),
    media: db.collection<MediaDoc>(COLLECTION_NAMES.media),
    deviceTokens: db.collection<DeviceTokenDoc>(COLLECTION_NAMES.deviceTokens),
    memories: db.collection<MemoryDoc>(COLLECTION_NAMES.memories),
    milestones: db.collection<MilestoneDoc>(COLLECTION_NAMES.milestones),
    events: db.collection<EventDoc>(COLLECTION_NAMES.events),
    lists: db.collection<ListDoc>(COLLECTION_NAMES.lists),
    widgetBoards: db.collection<WidgetBoardDoc>(COLLECTION_NAMES.widgetBoards),
    sos: db.collection<SosDoc>(COLLECTION_NAMES.sos),
    games: db.collection<GameDoc>(COLLECTION_NAMES.games),
    liveLocations: db.collection<LiveLocationDoc>(COLLECTION_NAMES.liveLocations),
    calendarEntries: db.collection<CalendarEntryDoc>(COLLECTION_NAMES.calendarEntries),
    alarms: db.collection<AlarmDoc>(COLLECTION_NAMES.alarms),
    celebrations: db.collection<CelebrationDoc>(COLLECTION_NAMES.celebrations),
    celebrationEvents: db.collection<CelebrationEventDoc>(COLLECTION_NAMES.celebrationEvents),
    webHandoffs: db.collection<WebHandoffDoc>(COLLECTION_NAMES.webHandoffs),
    guests: db.collection<GuestDoc>(COLLECTION_NAMES.guests),
    rsvps: db.collection<RsvpDoc>(COLLECTION_NAMES.rsvps),
    registryItems: db.collection<RegistryItemDoc>(COLLECTION_NAMES.registryItems),
    reservations: db.collection<ReservationDoc>(COLLECTION_NAMES.reservations),
    giftGoals: db.collection<GiftGoalDoc>(COLLECTION_NAMES.giftGoals),
    contributions: db.collection<ContributionDoc>(COLLECTION_NAMES.contributions),
    celebrationMedia: db.collection<CelebrationMediaDoc>(COLLECTION_NAMES.celebrationMedia),
    linkChecks: db.collection<LinkCheckDoc>(COLLECTION_NAMES.linkChecks),
  };
}
