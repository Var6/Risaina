import { allTimeZones, timeZoneLabel } from './time';

/**
 * Time-zone options for the selects, built once per server process: friendly labels ("India time (GMT+5:30)"),
 * today's IANA names as values (never Asia/Calcutta), sorted by label so typing "I" finds India.
 */
let cached: Array<{ value: string; label: string }> | null = null;

export function zoneOptions(): Array<{ value: string; label: string }> {
  if (!cached) {
    const now = Date.now();
    cached = allTimeZones()
      .map((value) => ({ value, label: timeZoneLabel(value, now) }))
      .sort((x, y) => x.label.localeCompare(y.label, 'en'));
  }
  return cached;
}
