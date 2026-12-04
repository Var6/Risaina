import { describe, expect, it } from 'vitest';
import {
  canonicalTimeZone,
  formatHHmm,
  formatTimeRange,
  gmtLabel,
  isoToZoned,
  isValidTimeZone,
  offsetMinutes,
  zonedToIso,
} from '@/lib/time';

describe('zonedToIso', () => {
  it('converts a wall time in India (no DST)', () => {
    expect(zonedToIso('2027-02-14', '19:30', 'Asia/Kolkata')).toBe('2027-02-14T14:00:00.000Z');
    expect(zonedToIso('2027-01-01', '00:15', 'Asia/Kolkata')).toBe('2026-12-31T18:45:00.000Z');
  });

  it('respects daylight saving time', () => {
    expect(zonedToIso('2027-01-10', '18:00', 'America/New_York')).toBe('2027-01-10T23:00:00.000Z');
    expect(zonedToIso('2027-07-10', '18:00', 'America/New_York')).toBe('2027-07-10T22:00:00.000Z');
    expect(zonedToIso('2027-07-10', '18:00', 'Europe/London')).toBe('2027-07-10T17:00:00.000Z');
  });

  it('moves a time skipped by the spring jump forward, like a clock', () => {
    // New York jumps 02:00 → 03:00 on 14 March 2027; 02:30 does not exist and becomes 03:30 EDT.
    expect(zonedToIso('2027-03-14', '02:30', 'America/New_York')).toBe('2027-03-14T07:30:00.000Z');
  });

  it('picks the first of a repeated autumn hour', () => {
    // London repeats 01:00–02:00 on 31 October 2027: first as BST (00:30Z), then GMT (01:30Z).
    expect(zonedToIso('2027-10-31', '01:30', 'Europe/London')).toBe('2027-10-31T00:30:00.000Z');
    // New York repeats 01:00–02:00 on 7 November 2027: first as EDT (05:30Z).
    expect(zonedToIso('2027-11-07', '01:30', 'America/New_York')).toBe('2027-11-07T05:30:00.000Z');
  });

  it('rejects malformed input', () => {
    expect(zonedToIso('2027-02-30', '10:00', 'Asia/Kolkata')).toBeNull();
    expect(zonedToIso('2027-02-14', '24:00', 'Asia/Kolkata')).toBeNull();
    expect(zonedToIso('14/02/2027', '10:00', 'Asia/Kolkata')).toBeNull();
    expect(zonedToIso('2027-02-14', '10:00', 'Mars/Olympus')).toBeNull();
  });
});

describe('isoToZoned', () => {
  it('shows an instant as the date and time in the zone', () => {
    expect(isoToZoned('2027-02-14T14:00:00.000Z', 'Asia/Kolkata')).toEqual({ date: '2027-02-14', time: '19:30' });
    expect(isoToZoned('2026-12-31T18:45:00Z', 'Asia/Kolkata')).toEqual({ date: '2027-01-01', time: '00:15' });
    expect(isoToZoned('2027-07-10T22:00:00Z', 'America/New_York')).toEqual({ date: '2027-07-10', time: '18:00' });
    expect(isoToZoned('nope', 'Asia/Kolkata')).toBeNull();
  });

  it('round-trips with zonedToIso across many zones and times', () => {
    const zones = ['Asia/Kolkata', 'America/New_York', 'Europe/London', 'Australia/Sydney', 'Asia/Kathmandu', 'UTC'];
    const dates = ['2027-01-15', '2027-04-02', '2027-06-30', '2027-10-15', '2027-12-31'];
    for (const tz of zones) {
      for (const date of dates) {
        for (const time of ['00:00', '09:05', '12:30', '23:59']) {
          const iso = zonedToIso(date, time, tz);
          expect(iso, `${date} ${time} ${tz}`).not.toBeNull();
          expect(isoToZoned(iso as string, tz)).toEqual({ date, time });
        }
      }
    }
  });
});

describe('labels and formatting', () => {
  it('computes offsets and GMT labels', () => {
    const jan = Date.UTC(2027, 0, 15);
    expect(offsetMinutes(jan, 'Asia/Kolkata')).toBe(330);
    expect(offsetMinutes(jan, 'America/New_York')).toBe(-300);
    expect(gmtLabel('Asia/Kolkata', jan)).toBe('GMT+5:30');
    expect(gmtLabel('Asia/Kathmandu', jan)).toBe('GMT+5:45');
    expect(gmtLabel('America/New_York', jan)).toBe('GMT-5');
    expect(gmtLabel('UTC', jan)).toBe('GMT');
  });

  it('maps legacy zone names browsers still report', () => {
    expect(canonicalTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(canonicalTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');
  });

  it('validates time zones', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
  });

  it('formats schedule times and ranges in the celebration zone', () => {
    expect(formatHHmm('19:30', 'en-IN').toLowerCase().replace(/\s/g, ' ')).toBe('7:30 pm');
    expect(formatHHmm('bad')).toBe('bad');
    const range = formatTimeRange('2027-02-14T14:00:00Z', '2027-02-14T17:30:00Z', 'Asia/Kolkata', 'en-IN');
    expect(range.toLowerCase().replace(/\s/g, ' ')).toBe('7:30 pm – 11:00 pm');
    const overnight = formatTimeRange('2027-02-14T14:00:00Z', '2027-02-14T20:30:00Z', 'Asia/Kolkata', 'en-IN');
    expect(overnight).toContain('15 Feb');
  });
});
