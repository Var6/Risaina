import { z } from 'zod';
import { DisplayName } from '../auth/schemas.js';
import { CelebrationExportWithGifts } from '../celebrations/gift-schemas.js';
import {
  Alarm,
  Birthday,
  CalendarEntry,
  CityInput,
  Couple,
  Game,
  IdString,
  List,
  LiveLocation,
  Memory,
  Message,
  Milestone,
  Partner,
  Ping,
  Preferences,
  PreferencesUpdate,
  ProfileTimeZone,
  Sos,
  User,
  WidgetBoard,
} from '../shared/schemas.js';

export const MeResponse = z.object({
  user: User,
  couple: Couple.nullable(),
  partner: Partner.nullable(),
  preferences: Preferences,
});

export const MePatchBody = z
  .object({
    displayName: DisplayName.optional(),
    avatarMediaId: IdString.nullable().optional(),
    birthday: Birthday.nullable().optional(),
    timeZone: ProfileTimeZone.nullable().optional(),
    shareLocalTime: z.boolean().optional(),
    city: CityInput.nullable().optional().meta({
      description:
        '{ name 1–80, latitude -90..90, longitude -180..180 } (rounded to 2 decimals); null clears',
    }),
    shareWeather: z.boolean().optional(),
  })
  .strict();

export type MePatch = z.infer<typeof MePatchBody>;

export const UserResponse = z.object({ user: User });
export const PreferencesResponse = z.object({ preferences: Preferences });
export const PreferencesBody = PreferencesUpdate;

export const DeleteMeBody = z
  .object({
    password: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .meta({ description: 'Required when the account has a password (user.hasPassword)' }),
    confirm: z
      .literal('DELETE')
      .optional()
      .meta({ description: 'Required instead of password for Google-only accounts (no password)' }),
  })
  .refine((b) => b.password !== undefined || b.confirm !== undefined, {
    message: 'provide password, or confirm: "DELETE" for an account without a password',
  });

export const ExportResponse = z.object({
  exportedAt: z.string(),
  user: User,
  couple: Couple.nullable(),
  pings: z.array(Ping),
  messages: z.array(Message),
  memories: z.array(Memory),
  milestones: z.array(Milestone),
  lists: z.array(List),
  sos: z.array(Sos),
  games: z.array(Game).meta({ description: 'Viewer-specific (as GET /games), newest first' }),
  widgetBoards: z
    .array(WidgetBoard)
    .meta({ description: 'Both boards of the couple (authorId tells whose)' }),
  liveLocation: LiveLocation.nullable().meta({
    description: "My own live-location session while I share it (never my partner's); no history exists",
  }),
  calendar: z.array(CalendarEntry).meta({ description: 'Shared calendar entries, by date' }),
  alarms: z.array(Alarm).meta({ description: 'Wake-together alarms, oldest first' }),
  celebrations: z.array(CelebrationExportWithGifts).meta({
    description:
      'Celebrations I own (newest first), each with its events, guest list, answers, gift registry and ' +
      'money gift goals and pledges; not ones my partner owns',
  }),
  truncated: z.boolean(),
});
