import { describe, expect, it } from 'vitest';
import {
  isReservedSlug,
  isValidSlug,
  normalizeSlugInput,
  RESERVED_SLUGS,
  SLUG_PATTERN,
  slugFromNames,
  slugify,
  slugProblem,
} from '@/lib/slug';

describe('slug validation', () => {
  it('accepts well-formed slugs', () => {
    for (const s of ['aanya-kabir', 'abc', 'a1b', 'x'.repeat(50), 'priya-and-rohan-2027']) {
      expect(isValidSlug(s), s).toBe(true);
    }
  });

  it('explains what is wrong', () => {
    expect(slugProblem('')).toBe('empty');
    expect(slugProblem('ab')).toBe('too_short');
    expect(slugProblem('x'.repeat(51))).toBe('too_long');
    expect(slugProblem('Aanya')).toBe('invalid_chars');
    expect(slugProblem('aanya_kabir')).toBe('invalid_chars');
    expect(slugProblem('aanya kabir')).toBe('invalid_chars');
    expect(slugProblem('-aanya')).toBe('edge_dash');
    expect(slugProblem('aanya-')).toBe('edge_dash');
    expect(slugProblem('aanya--kabir')).toBe('double_dash');
    expect(slugProblem('dashboard')).toBe('reserved');
    expect(slugProblem('dashboard', { reserved: false })).toBeNull();
  });

  it('matches the contract pattern for every accepted slug', () => {
    for (const s of ['abc', 'aanya-kabir', 'a-b']) expect(SLUG_PATTERN.test(s)).toBe(true);
  });

  it('reserves every path the website uses', () => {
    for (const s of ['api', 'dashboard', 'signin', 'signup', 'signout', 'privacy', 'terms', 'delete-account', 'assets', 'legal', 'join', 'auth', 'new', 'templates']) {
      expect(isReservedSlug(s), s).toBe(true);
    }
    expect(isReservedSlug('DASHBOARD')).toBe(true);
    expect(isReservedSlug('aanya-kabir')).toBe(false);
    expect(RESERVED_SLUGS.size).toBe(38);
  });
});

describe('slug helpers', () => {
  it('slugifies names like the server does', () => {
    expect(slugify('Aanya & Kabir')).toBe('aanya-kabir');
    expect(slugify('  Zoë   Ångström!! ')).toBe('zoe-angstrom');
    expect(slugify('---')).toBe('');
    expect(slugify('a'.repeat(49) + ' b')).toBe('a'.repeat(49));
  });

  it('derives a slug from partner names, or nothing when too short', () => {
    expect(slugFromNames('Aanya', 'Kabir')).toBe('aanya-kabir');
    expect(slugFromNames('A', '')).toBe('');
    expect(slugFromNames('', 'Kabir')).toBe('kabir');
  });

  it('cleans typed input without fighting a trailing dash', () => {
    expect(normalizeSlugInput('Aanya Kabir')).toBe('aanya-kabir');
    expect(normalizeSlugInput('aanya-')).toBe('aanya-');
    expect(normalizeSlugInput('--a__b!!')).toBe('ab');
    expect(normalizeSlugInput('a  --  b')).toBe('a-b');
  });
});
