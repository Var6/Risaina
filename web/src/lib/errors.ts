import type { ApiErrorBody } from './types';

/** Where an error happened, to pick the kindest wording. */
export type ErrorContext =
  | 'signin'
  | 'signup'
  | 'google'
  | 'celebration'
  | 'event'
  | 'publish'
  | 'delete'
  | 'design'
  | 'general';

export const WAKING_UP =
  'We couldn’t reach Risaina just now. The server may be waking up, which can take up to a minute the first time. Please try again.';

/** Turns an API error into a sentence for people. Never shows raw server messages for unknown codes. */
export function friendlyError(error: Pick<ApiErrorBody, 'code' | 'details'>, status: number, context: ErrorContext = 'general'): string {
  switch (error.code) {
    case 'network_unavailable':
      return WAKING_UP;
    case 'rate_limited':
      return context === 'signin' || context === 'signup' || context === 'google'
        ? 'Too many attempts. Please wait a few minutes and try again.'
        : 'That was a lot of changes at once. Please wait a moment and try again.';
    case 'unauthorized':
    case 'no_session':
      if (context === 'signin') return 'That email and password don’t match. Check them and try again.';
      if (context === 'google') return 'Google couldn’t confirm your sign-in. Please try again.';
      return 'Your session has ended. Please sign in again.';
    case 'conflict':
      if (context === 'signup') return 'An account with this email already exists. Try signing in instead.';
      if (context === 'google') return 'This email is already linked to a different Google account. Sign in with your password instead.';
      return 'Something changed at the same time. Please try again.';
    case 'google_not_configured':
      return 'Google sign-in isn’t available right now. Please use your email and password.';
    case 'validation_failed':
      return validationMessage(error.details, context);
    case 'slug_taken':
      return 'That web address is already taken.';
    case 'slug_locked':
      return 'The web address can’t change while the site is published. Unpublish it first, then change the address.';
    case 'version_conflict':
      return 'Your partner (or another tab) saved changes while you were editing. We’ve loaded the latest version; please check it and save again.';
    case 'template_coming_soon':
      return 'That design is coming soon. Your site keeps its current design.';
    case 'no_events':
      return 'Add at least one event before publishing, so guests have something to see.';
    case 'limit_reached':
      return context === 'event'
        ? 'A celebration can have up to 30 events.'
        : 'You’ve reached the limit of 20 celebrations.';
    case 'not_found':
      return context === 'event' ? 'That event no longer exists.' : 'We couldn’t find that celebration. It may have been deleted.';
    case 'forbidden':
      return context === 'delete' ? 'Only the person who created this celebration can delete it.' : 'You don’t have access to do that.';
    default:
      if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
      return 'Something went wrong. Please try again.';
  }
}

function validationMessage(details: unknown, context: ErrorContext): string {
  const items = Array.isArray(details) ? (details as Array<{ path?: unknown; message?: unknown }>) : [];
  const paths = items.map((d) => (typeof d.path === 'string' ? d.path : '')).join(' ');
  if (context === 'signup' || context === 'signin') {
    if (/password/.test(paths)) return 'Your password needs at least 10 characters.';
    if (/email/.test(paths)) return 'Please enter a valid email address.';
    if (/displayName/.test(paths)) return 'Please enter your name (up to 60 characters).';
  }
  if (context === 'design' || /templateSettings|templateId/.test(paths)) {
    return 'That design choice isn’t available any more. Please pick another option and save again.';
  }
  if (/slug/.test(paths)) return 'That web address isn’t valid. Use 3–50 lowercase letters, numbers and dashes.';
  if (/mapUrl/.test(paths)) return 'The map link must start with https://';
  if (/timeZone/.test(paths)) return 'Please choose a valid time zone.';
  if (/startsAt|endsAt/.test(paths)) return 'Please check the event’s date and time.';
  return 'Some details aren’t quite right. Please check the form and try again.';
}
