import { describe, expect, it } from 'vitest';
import { patchFrom, valuesOf } from '@/components/dashboard/settings-diff';
import { allTimeZones, canonicalTimeZone, friendlyZoneName, isValidTimeZone, LEGACY_ZONES, timeZoneLabel } from '@/lib/time';
import type { Celebration } from '@/lib/types';
import { zoneOptions } from '@/lib/zones';

const JAN = Date.UTC(2027, 0, 15);

describe('friendly time-zone names', () => {
  it('names common zones plainly, with the offset', () => {
    expect(timeZoneLabel('Asia/Kolkata', JAN)).toBe('India time (GMT+5:30)');
    expect(timeZoneLabel('Asia/Kathmandu', JAN)).toBe('Nepal time (GMT+5:45)');
    expect(timeZoneLabel('America/New_York', JAN)).toBe('US Eastern time (GMT-5)');
    expect(timeZoneLabel('Europe/London', JAN)).toBe('UK time (GMT)');
    expect(timeZoneLabel('UTC', JAN)).toBe('UTC (GMT)');
  });

  it('shows old names under their new friendly name', () => {
    expect(timeZoneLabel('Asia/Calcutta', JAN)).toBe('India time (GMT+5:30)');
    expect(friendlyZoneName('Asia/Saigon')).toBe('Vietnam time');
    expect(friendlyZoneName('Europe/Kiev')).toBe('Ukraine time');
  });

  it('falls back to the city, without underscores or region prefixes', () => {
    expect(friendlyZoneName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires time');
    expect(friendlyZoneName('America/Buenos_Aires')).toBe('Buenos Aires time');
    expect(friendlyZoneName('Asia/Tbilisi')).toBe('Tbilisi time');
  });

  it('never shows a raw IANA id in the select', () => {
    for (const option of zoneOptions()) {
      expect(option.label).not.toMatch(/\//);
      expect(option.label).not.toMatch(/_/);
    }
  });
});

describe('legacy zone aliases', () => {
  it('maps every alias to a valid current zone', () => {
    for (const [old, current] of Object.entries(LEGACY_ZONES)) {
      expect(isValidTimeZone(current), current).toBe(true);
      expect(canonicalTimeZone(old)).toBe(current);
    }
    expect(canonicalTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(canonicalTimeZone('Not/AZone')).toBe('Not/AZone');
  });

  it('offers only current names (no Asia/Calcutta), once each', () => {
    const zones = allTimeZones();
    expect(zones).toContain('Asia/Kolkata');
    expect(zones).not.toContain('Asia/Calcutta');
    expect(zones).not.toContain('Europe/Kiev');
    expect(new Set(zones).size).toBe(zones.length);
    const values = zoneOptions().map((o) => o.value);
    expect(values).toContain('Asia/Kolkata');
    expect(values).not.toContain('Asia/Calcutta');
  });
});

describe('saving time zones', () => {
  const celebration = {
    id: 'c1',
    ownerUserId: 'u1',
    role: 'owner',
    slug: 'aanya-kabir',
    title: 'Aanya & Kabir',
    partnerNames: { a: 'Aanya', b: 'Kabir' },
    story: null,
    status: 'draft',
    templateId: 'classic',
    templateSettings: {},
    personalLinks: false,
    presence: { enabled: false, message: null },
    gifts: { money: false, physical: false },
    timeZone: 'Asia/Kolkata',
    publishedAt: null,
    version: 1,
    createdAt: '',
    updatedAt: '',
  } satisfies Celebration;

  it('sends the current name when the zone is changed to an old one', () => {
    const base = valuesOf(celebration);
    expect(patchFrom({ ...base, timeZone: 'Europe/Kiev' }, base)).toEqual({ timeZone: 'Europe/Kyiv' });
  });

  it('treats an old and a new name for the same zone as no change', () => {
    const legacy = valuesOf({ ...celebration, timeZone: 'Asia/Calcutta' });
    expect(patchFrom({ ...legacy, timeZone: 'Asia/Kolkata' }, legacy)).toEqual({});
  });

  it('upgrades a zone saved under its old name with the next save', () => {
    const legacy = valuesOf({ ...celebration, timeZone: 'Asia/Calcutta' });
    expect(patchFrom({ ...legacy, title: 'Our wedding' }, legacy)).toEqual({ title: 'Our wedding', timeZone: 'Asia/Kolkata' });
  });

  it('no longer edits personal links in the settings form', () => {
    expect(Object.keys(valuesOf(celebration))).not.toContain('personalLinks');
  });
});
