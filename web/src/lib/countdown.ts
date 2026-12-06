/** Countdown wording, and "Opened 2 days ago" style relative times. Pure, so both are tested. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * "38 days to go", "1 day, 4 hours to go", "5 hours to go", "Starting soon", "Happening now", or null once it's
 * over (the start plus `lastsMs`, six hours by default).
 */
export function countdownText(targetIso: string, now: number, lastsMs = 6 * HOUR): string | null {
  const target = Date.parse(targetIso);
  if (Number.isNaN(target)) return null;
  const left = target - now;
  if (left <= 0) return now - target < lastsMs ? 'Happening now' : null;
  if (left < HOUR) return 'Starting soon';
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  if (days >= 7) return `${plural(days, 'day')} to go`;
  if (days >= 1) return hours > 0 ? `${plural(days, 'day')}, ${plural(hours, 'hour')} to go` : `${plural(days, 'day')} to go`;
  return `${plural(hours, 'hour')} to go`;
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "2 days ago", then a date: "on 5 Dec 2026". */
export function timeAgo(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const diff = Math.max(0, now - at);
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour');
  if (diff < 30 * DAY) return rtf.format(-Math.floor(diff / DAY), 'day');
  return `on ${new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(at))}`;
}
