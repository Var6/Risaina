import { allTimeZones, timeZoneLabel } from './time';

/** Time-zone options for the selects, built once per server process. */
let cached: Array<{ value: string; label: string }> | null = null;

export function zoneOptions(): Array<{ value: string; label: string }> {
  if (!cached) {
    const now = Date.now();
    cached = allTimeZones().map((value) => ({ value, label: timeZoneLabel(value, now) }));
  }
  return cached;
}
