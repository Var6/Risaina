import { WAKING_UP } from './errors';
import type { ApiErrorBody } from './types';

/**
 * Partner invite links (stage 2 contract): `risaina.app/join/{code}`, where the code is the app's own
 * 10-character pairing code (Crockford base32, single use, 24 hours).
 */

/** Same rules as the API's accept: case, dashes and spaces ignored; O → 0, I and L → 1. */
export function normaliseJoinCode(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{10}$/;

/** True for a code that could exist (after normalising). Anything else is shown as expired without asking the API. */
export function isJoinCode(code: string): boolean {
  return CODE_PATTERN.test(code);
}

export function joinPath(code: string): string {
  return `/join/${encodeURIComponent(code)}`;
}

/** The full link to share, e.g. https://risaina.app/join/AB12CD34EF. */
export function joinUrl(site: string, code: string): string {
  return `${site.replace(/\/+$/, '')}${joinPath(code)}`;
}

export function inviteShareText(inviterName: string | null | undefined, url: string): string {
  const who = inviterName?.trim();
  return who
    ? `${who} invited you to plan our wedding together on Risaina. Join here: ${url}`
    : `Let’s plan our wedding together on Risaina. Join here: ${url}`;
}

/** WhatsApp's own share link: opens the app (or WhatsApp Web) with the message ready to send to anyone. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Sign-up and sign-in links that bring the person back to this invite afterwards. */
export function authLinksFor(code: string): { signup: string; signin: string } {
  const next = encodeURIComponent(joinPath(code));
  return { signup: `/signup?next=${next}`, signin: `/signin?next=${next}` };
}

export type AcceptProblem =
  | 'own_invite'
  | 'already_paired'
  | 'inviter_paired'
  | 'expired'
  | 'used'
  | 'too_many_attempts'
  | 'unavailable'
  | 'signed_out'
  | 'other';

/** Which situation an error from POST /invitations/accept describes. */
export function acceptProblem(error: Pick<ApiErrorBody, 'code' | 'message'>, status: number): AcceptProblem {
  switch (error.code) {
    case 'conflict':
      // The API's only plain 409 on accept is "You cannot accept your own invitation".
      return 'own_invite';
    case 'already_paired':
      // The same code for both sides; the API says which in its message.
      return /inviter/i.test(error.message ?? '') ? 'inviter_paired' : 'already_paired';
    case 'invitation_expired':
    case 'not_found':
      return 'expired';
    case 'invitation_used':
      return 'used';
    case 'rate_limited':
      return 'too_many_attempts';
    case 'network_unavailable':
      return 'unavailable';
    case 'unauthorized':
    case 'no_session':
      return 'signed_out';
    default:
      return status === 0 ? 'unavailable' : 'other';
  }
}

export function acceptProblemMessage(problem: AcceptProblem, inviterName?: string | null): string {
  const who = inviterName?.trim() || 'Your partner';
  switch (problem) {
    case 'own_invite':
      return 'This is your own invite link. Send it to your partner so they can join you.';
    case 'already_paired':
      return 'You’re already paired with a partner. To pair with someone else, unlink first in Settings in the Risaina app.';
    case 'inviter_paired':
      return `${who} is already paired with someone else, so this link can’t be used. Ask them for a new one if this looks wrong.`;
    case 'expired':
      return 'This link has expired or was used. Ask your partner to make a new one.';
    case 'used':
      return 'This link was already used. Ask your partner to make a new one.';
    case 'too_many_attempts':
      return 'Too many attempts. Please wait 15 minutes and try again.';
    case 'unavailable':
      return WAKING_UP;
    case 'signed_out':
      return 'Your session has ended. Please sign in again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
