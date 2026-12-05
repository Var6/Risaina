import { describe, expect, it } from 'vitest';
import { HANDOFF_FALLBACK, isHandoffCode, safeHandoffNext } from '@/lib/handoff';
import {
  acceptProblem,
  acceptProblemMessage,
  authLinksFor,
  inviteShareText,
  isJoinCode,
  joinPath,
  joinUrl,
  normaliseJoinCode,
  whatsappShareUrl,
} from '@/lib/join';

describe('safeHandoffNext', () => {
  it('keeps same-site dashboard paths', () => {
    expect(safeHandoffNext('/dashboard')).toBe('/dashboard');
    expect(safeHandoffNext('/dashboard/6560a1b2c3d4e5f601234567')).toBe('/dashboard/6560a1b2c3d4e5f601234567');
    expect(safeHandoffNext('/dashboard/abc/events/new?x=1#top')).toBe('/dashboard/abc/events/new?x=1#top');
    expect(safeHandoffNext('/dashboard?paired=1')).toBe('/dashboard?paired=1');
  });

  it('falls back to /dashboard for anything that could leave the dashboard or the site', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'dashboard',
      'https://evil.example/dashboard',
      '//evil.example/dashboard',
      '/\\evil.example',
      '/dashboard\\..\\api',
      '/dashboardx',
      '/dashboard-evil',
      '/dashboard/../api/session/signout',
      '/dashboard/%2e%2e/signin',
      '/dashboard/%2E%2E/%2e%2e/evil',
      '/api/session/signout',
      '/signin',
      '/',
      '/dashboard/\nset-cookie',
      '/dashboard /x',
      `/dashboard/${'a'.repeat(600)}`,
      'javascript:alert(1)',
    ]) {
      expect(safeHandoffNext(bad as string), String(bad)).toBe(HANDOFF_FALLBACK);
    }
  });

  it('normalises harmless dot segments that stay inside the dashboard', () => {
    expect(safeHandoffNext('/dashboard/./a/../b')).toBe('/dashboard/b');
  });
});

describe('isHandoffCode', () => {
  it('accepts only 43-character base64url codes', () => {
    expect(isHandoffCode('A'.repeat(43))).toBe(true);
    expect(isHandoffCode('aZ09_-'.padEnd(43, 'x'))).toBe(true);
    expect(isHandoffCode('A'.repeat(42))).toBe(false);
    expect(isHandoffCode('A'.repeat(44))).toBe(false);
    expect(isHandoffCode(`${'A'.repeat(42)}=`)).toBe(false);
    expect(isHandoffCode(null)).toBe(false);
  });
});

describe('join codes and links', () => {
  it('normalises like the API (case, dashes, spaces, confusable letters)', () => {
    expect(normaliseJoinCode('ab12c-d34ef')).toBe('AB12CD34EF');
    expect(normaliseJoinCode(' ab12c d34ef ')).toBe('AB12CD34EF');
    expect(normaliseJoinCode('oil0O')).toBe('0110' + '0');
    expect(normaliseJoinCode(undefined)).toBe('');
  });

  it('recognises codes that could exist', () => {
    expect(isJoinCode('AB12CD34EF')).toBe(true);
    expect(isJoinCode(normaliseJoinCode('ab12c-d34ef'))).toBe(true);
    expect(isJoinCode('AB12CD34E')).toBe(false);
    expect(isJoinCode('AB12CD34EU')).toBe(false); // U is not Crockford
    expect(isJoinCode('')).toBe(false);
  });

  it('builds the join link, the share text and the WhatsApp link', () => {
    expect(joinPath('AB12CD34EF')).toBe('/join/AB12CD34EF');
    expect(joinUrl('https://risaina.app/', 'AB12CD34EF')).toBe('https://risaina.app/join/AB12CD34EF');
    const text = inviteShareText('Aanya', 'https://risaina.app/join/AB12CD34EF');
    expect(text).toContain('Aanya invited you');
    expect(text).toContain('https://risaina.app/join/AB12CD34EF');
    expect(inviteShareText('  ', 'u')).toContain('Let’s plan');
    const wa = whatsappShareUrl('Hi & join: https://risaina.app/join/X?y=1');
    expect(wa.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(wa.slice('https://wa.me/?text='.length))).toBe('Hi & join: https://risaina.app/join/X?y=1');
  });

  it('sends signed-out visitors through sign-up or sign-in and back to the invite', () => {
    expect(authLinksFor('AB12CD34EF')).toEqual({
      signup: '/signup?next=%2Fjoin%2FAB12CD34EF',
      signin: '/signin?next=%2Fjoin%2FAB12CD34EF',
    });
  });
});

describe('accept errors', () => {
  it('maps every API answer to a situation', () => {
    expect(acceptProblem({ code: 'conflict', message: 'You cannot accept your own invitation' }, 409)).toBe('own_invite');
    expect(acceptProblem({ code: 'already_paired', message: 'Already paired with a partner' }, 409)).toBe('already_paired');
    expect(acceptProblem({ code: 'already_paired', message: 'The inviter is already paired' }, 409)).toBe('inviter_paired');
    expect(acceptProblem({ code: 'invitation_expired', message: 'x' }, 410)).toBe('expired');
    expect(acceptProblem({ code: 'not_found', message: 'x' }, 404)).toBe('expired');
    expect(acceptProblem({ code: 'invitation_used', message: 'x' }, 409)).toBe('used');
    expect(acceptProblem({ code: 'rate_limited', message: 'x' }, 429)).toBe('too_many_attempts');
    expect(acceptProblem({ code: 'network_unavailable', message: 'x' }, 0)).toBe('unavailable');
    expect(acceptProblem({ code: 'no_session', message: 'x' }, 401)).toBe('signed_out');
    expect(acceptProblem({ code: 'http_502', message: 'x' }, 502)).toBe('other');
  });

  it('has a kind sentence for each', () => {
    expect(acceptProblemMessage('inviter_paired', 'Aanya')).toContain('Aanya is already paired');
    expect(acceptProblemMessage('own_invite')).toContain('your own invite');
    expect(acceptProblemMessage('too_many_attempts')).toContain('15 minutes');
    expect(acceptProblemMessage('expired')).toContain('expired or was used');
  });
});
