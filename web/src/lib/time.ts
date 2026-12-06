/**
 * Wall-clock ⇄ instant conversion in an IANA time zone, using only Intl (no date library).
 *
 * Event times are stored as ISO instants. The couple types them as a date and a time in the celebration's
 * time zone, and guests read them in that same zone, so the wedding at 7 pm in Jaipur reads 7 pm everywhere.
 */

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockAt(instantMs: number, timeZone: string): WallClock {
  const parts = partsFormatter(timeZone).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Minutes the zone is ahead of UTC at that instant (Asia/Kolkata → 330, New York in winter → -300). */
export function offsetMinutes(instantMs: number, timeZone: string): number {
  const w = wallClockAt(instantMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  const truncated = Math.floor(instantMs / 1000) * 1000;
  return Math.round((asUtc - truncated) / 60_000);
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Old names that browsers and ICU still report (Chrome and Node say Asia/Calcutta), mapped to today's IANA
 * names. Intl.supportedValuesOf('timeZone') lists many of these, so the selects and anything we save go
 * through canonicalTimeZone first.
 */
export const LEGACY_ZONES: Readonly<Record<string, string>> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Fort_Wayne': 'America/Indiana/Indianapolis',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'America/Montreal': 'America/Toronto',
  'Asia/Ashkhabad': 'Asia/Ashgabat',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Chongqing': 'Asia/Shanghai',
  'Asia/Chungking': 'Asia/Shanghai',
  'Asia/Dacca': 'Asia/Dhaka',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Macao': 'Asia/Macau',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Tel_Aviv': 'Asia/Jerusalem',
  'Asia/Thimbu': 'Asia/Thimphu',
  'Asia/Ujung_Pandang': 'Asia/Makassar',
  'Asia/Ulan_Bator': 'Asia/Ulaanbaatar',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Belfast': 'Europe/London',
  'Europe/Kiev': 'Europe/Kyiv',
  'Europe/Uzhgorod': 'Europe/Kyiv',
  'Europe/Zaporozhye': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

/** Today's IANA name for a zone (Asia/Calcutta → Asia/Kolkata); anything else is returned unchanged. */
export function canonicalTimeZone(tz: string): string {
  const mapped = LEGACY_ZONES[tz];
  return mapped && isValidTimeZone(mapped) ? mapped : tz;
}

/**
 * Plain names for the zones couples and their guests use most. Other zones are named after their city
 * ("Buenos Aires time").
 */
const ZONE_NAMES: Readonly<Record<string, string>> = {
  UTC: 'UTC',
  'Asia/Kolkata': 'India time',
  'Asia/Kathmandu': 'Nepal time',
  'Asia/Dhaka': 'Bangladesh time',
  'Asia/Karachi': 'Pakistan time',
  'Asia/Colombo': 'Sri Lanka time',
  'Asia/Thimphu': 'Bhutan time',
  'Indian/Maldives': 'Maldives time',
  'Indian/Mauritius': 'Mauritius time',
  'Asia/Dubai': 'UAE time',
  'Asia/Muscat': 'Oman time',
  'Asia/Qatar': 'Qatar time',
  'Asia/Bahrain': 'Bahrain time',
  'Asia/Kuwait': 'Kuwait time',
  'Asia/Riyadh': 'Saudi Arabia time',
  'Asia/Singapore': 'Singapore time',
  'Asia/Kuala_Lumpur': 'Malaysia time',
  'Asia/Bangkok': 'Thailand time',
  'Asia/Ho_Chi_Minh': 'Vietnam time',
  'Asia/Yangon': 'Myanmar time',
  'Asia/Hong_Kong': 'Hong Kong time',
  'Asia/Shanghai': 'China time',
  'Asia/Tokyo': 'Japan time',
  'Asia/Seoul': 'Korea time',
  'Asia/Manila': 'Philippines time',
  'Asia/Jerusalem': 'Israel time',
  'Europe/London': 'UK time',
  'Europe/Dublin': 'Ireland time',
  'Europe/Paris': 'France time',
  'Europe/Berlin': 'Germany time',
  'Europe/Amsterdam': 'Netherlands time',
  'Europe/Brussels': 'Belgium time',
  'Europe/Rome': 'Italy time',
  'Europe/Madrid': 'Spain time',
  'Europe/Lisbon': 'Portugal time',
  'Europe/Zurich': 'Switzerland time',
  'Europe/Stockholm': 'Sweden time',
  'Europe/Kyiv': 'Ukraine time',
  'Europe/Moscow': 'Moscow time',
  'Europe/Istanbul': 'Türkiye time',
  'America/New_York': 'US Eastern time',
  'America/Chicago': 'US Central time',
  'America/Denver': 'US Mountain time',
  'America/Phoenix': 'Arizona time',
  'America/Los_Angeles': 'US Pacific time',
  'America/Anchorage': 'Alaska time',
  'Pacific/Honolulu': 'Hawaii time',
  'Australia/Perth': 'Perth time',
  'Pacific/Auckland': 'New Zealand time',
  'Pacific/Fiji': 'Fiji time',
  'Africa/Nairobi': 'Kenya time',
  'Africa/Johannesburg': 'South Africa time',
  'Africa/Lagos': 'Nigeria time',
  'Africa/Cairo': 'Egypt time',
};

/** "India time" for Asia/Kolkata (and Asia/Calcutta); "Buenos Aires time" for a zone without a plain name. */
export function friendlyZoneName(timeZone: string): string {
  const tz = canonicalTimeZone(timeZone);
  const named = ZONE_NAMES[tz];
  if (named) return named;
  const city = tz.split('/').pop() || tz;
  return `${city.replace(/_/g, ' ')} time`;
}

/** The browser's (or server's) own zone, or the default when it can't be read. */
export function localTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isValidTimeZone(tz) ? canonicalTimeZone(tz) : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** Every IANA zone the runtime knows, under today's names (no Asia/Calcutta), plus the default and UTC. */
export function allTimeZones(): string[] {
  const list = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const set = new Set(list.filter((tz) => !tz.startsWith('Etc/')).map(canonicalTimeZone));
  set.add(DEFAULT_TIME_ZONE);
  set.add('UTC');
  return [...set].sort();
}

/**
 * The instant a wall-clock date and time in `timeZone` names, as an ISO string.
 * A time skipped by a daylight-saving jump moves forward by the jump (02:30 → 03:30), like a clock would;
 * a repeated time picks the first occurrence. Returns null for malformed input.
 */
export function zonedToIso(date: string, time: string, timeZone: string): string | null {
  const d = DATE_RE.exec(date);
  const t = TIME_RE.exec(time);
  if (!d || !t || !isValidTimeZone(timeZone)) return null;
  const year = Number(d[1]);
  const month = Number(d[2]);
  const day = Number(d[3]);
  const wall = Date.UTC(year, month - 1, day, Number(t[1]), Number(t[2]));
  const check = new Date(wall);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;

  // The offsets a day either side cover both sides of any transition. A wall time that happens twice
  // matches both (take the earlier); one skipped by a jump matches neither (use the offset from before it,
  // which lands after the jump).
  const DAY = 86_400_000;
  const before = wall - offsetMinutes(wall - DAY, timeZone) * 60_000;
  const after = wall - offsetMinutes(wall + DAY, timeZone) * 60_000;
  const matches = [before, after].filter((ms) => sameWall(ms, timeZone, wall));
  const chosen = matches.length > 0 ? Math.min(...matches) : before;
  return new Date(chosen).toISOString();
}

function sameWall(instantMs: number, timeZone: string, wallMs: number): boolean {
  const w = wallClockAt(instantMs, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) === wallMs;
}

/** The wall-clock date ('YYYY-MM-DD') and time ('HH:mm') of an instant in `timeZone`. */
export function isoToZoned(iso: string, timeZone: string): { date: string; time: string } | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !isValidTimeZone(timeZone)) return null;
  const w = wallClockAt(ms, timeZone);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return { date: `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`, time: `${pad(w.hour)}:${pad(w.minute)}` };
}

/** "GMT+5:30" for an instant in a zone. */
export function gmtLabel(timeZone: string, at: number = Date.now()): string {
  const off = offsetMinutes(at, timeZone);
  if (off === 0) return 'GMT';
  const sign = off > 0 ? '+' : '-';
  const abs = Math.abs(off);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `GMT${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/** "India time (GMT+5:30)". Never the raw IANA id. */
export function timeZoneLabel(timeZone: string, at?: number): string {
  const name = friendlyZoneName(timeZone);
  return name === 'UTC' ? 'UTC (GMT)' : `${name} (${gmtLabel(timeZone, at)})`;
}

/** "Saturday, 14 February 2027" in the zone. */
export function formatLongDate(iso: string, timeZone: string, locale = 'en-IN'): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));
}

/** "Sat, 14 Feb 2027" in the zone. */
export function formatShortDate(iso: string, timeZone: string, locale = 'en-IN'): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

/** "7:30 pm" in the zone. */
export function formatTime(iso: string, timeZone: string, locale = 'en-IN'): string {
  return new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(
    new Date(iso),
  );
}

/** "19:30" → "7:30 pm" for schedule rows, which are plain wall-clock times. */
export function formatHHmm(hhmm: string, locale = 'en-IN'): string {
  const t = TIME_RE.exec(hhmm);
  if (!t) return hhmm;
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }).format(
    new Date(Date.UTC(2000, 0, 1, Number(t[1]), Number(t[2]))),
  );
}

/** "7:30 pm – 11:00 pm" or "7:30 pm" when there is no end, or the end is on another day "… – Sun, 15 Feb, 1:00 am". */
export function formatTimeRange(startIso: string, endIso: string | null, timeZone: string, locale = 'en-IN'): string {
  const start = formatTime(startIso, timeZone, locale);
  if (!endIso) return start;
  const s = isoToZoned(startIso, timeZone);
  const e = isoToZoned(endIso, timeZone);
  const end = formatTime(endIso, timeZone, locale);
  if (s && e && s.date !== e.date) {
    const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(
      new Date(endIso),
    );
    return `${start} – ${day}, ${end}`;
  }
  return `${start} – ${end}`;
}
