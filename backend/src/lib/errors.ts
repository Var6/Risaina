/**
 * Application errors map 1:1 onto the API.md error envelope:
 * `{ error: { code, message, details? } }` with an HTTP status.
 */
export type ErrorCode =
  | 'validation_failed'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'version_conflict'
  | 'rate_limited'
  | 'invitation_expired'
  | 'invitation_used'
  | 'already_paired'
  | 'not_paired'
  | 'media_not_ready'
  | 'payload_too_large'
  | 'unsupported_media'
  | 'google_not_configured'
  | 'verification_code_invalid'
  | 'verification_code_expired'
  | 'verification_attempts_exceeded'
  | 'view_once'
  | 'view_once_consumed'
  | 'view_once_expired'
  | 'game_in_progress'
  | 'already_moved'
  | 'invalid_game_state'
  | 'not_your_turn'
  | 'invalid_move'
  | 'location_not_sharing'
  | 'slug_taken'
  | 'slug_locked'
  | 'no_events'
  | 'limit_reached'
  | 'invalid_code'
  | 'rsvp_closed'
  | 'not_enough_left'
  | 'below_reserved'
  | 'has_reservations'
  | 'reservation_not_active'
  | 'upi_missing'
  | 'goal_closed'
  | 'has_pledges'
  | 'pledge_not_pending'
  | 'pledge_withdrawn'
  | 'media_limit'
  | 'storage_full'
  | 'upload_mismatch'
  | 'invitation_empty'
  | 'template_coming_soon'
  | 'internal';

export class AppError extends Error {
  override name = 'AppError';
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details: unknown;
  readonly headers: Record<string, string>;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    options: { details?: unknown; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers ?? {};
  }

  toBody(): { error: { code: ErrorCode; message: string; details?: unknown } } {
    const body: { error: { code: ErrorCode; message: string; details?: unknown } } = {
      error: { code: this.code, message: this.message },
    };
    if (this.details !== undefined) body.error.details = this.details;
    return body;
  }
}

export const errors = {
  validation: (message = 'Validation failed', details?: unknown) =>
    new AppError(400, 'validation_failed', message, { details }),
  unauthorized: (message = 'Unauthorized') => new AppError(401, 'unauthorized', message),
  forbidden: (message = 'Forbidden') => new AppError(403, 'forbidden', message),
  notFound: (what = 'Resource') => new AppError(404, 'not_found', `${what} not found`),
  conflict: (message: string) => new AppError(409, 'conflict', message),
  versionConflict: (message: string, details: unknown) =>
    new AppError(409, 'version_conflict', message, { details }),
  rateLimited: (retryAfterSeconds: number, message = 'Too many requests') =>
    new AppError(429, 'rate_limited', message, {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    }),
  invitationExpired: (message = 'Invitation has expired') => new AppError(410, 'invitation_expired', message),
  invitationUsed: (message = 'Invitation has already been used') =>
    new AppError(409, 'invitation_used', message),
  alreadyPaired: (message = 'Already paired with a partner') => new AppError(409, 'already_paired', message),
  notPaired: (message = 'You are not paired with a partner') => new AppError(409, 'not_paired', message),
  mediaNotReady: (message = 'Media is not ready') => new AppError(409, 'media_not_ready', message),
  payloadTooLarge: (message = 'Payload too large') => new AppError(413, 'payload_too_large', message),
  unsupportedMedia: (message = 'Unsupported media type') => new AppError(415, 'unsupported_media', message),
  googleNotConfigured: (message = 'Google sign-in is not configured on this server') =>
    new AppError(503, 'google_not_configured', message),
  verificationCodeInvalid: (attemptsRemaining: number) =>
    new AppError(400, 'verification_code_invalid', 'That code is not correct', {
      details: { attemptsRemaining },
    }),
  verificationCodeExpired: (message = 'This code has expired. Request a new one.') =>
    new AppError(410, 'verification_code_expired', message),
  verificationAttemptsExceeded: (retryAfterSeconds: number) =>
    new AppError(429, 'verification_attempts_exceeded', 'Too many wrong codes. Request a new one.', {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    }),
  viewOnce: (
    message = 'View-once media cannot be downloaded; the recipient opens it with POST /messages/:id/open',
  ) => new AppError(403, 'view_once', message),
  viewOnceConsumed: (message = 'This view-once photo has already been opened') =>
    new AppError(410, 'view_once_consumed', message),
  viewOnceExpired: (message = 'This view-once photo expired before it was opened') =>
    new AppError(410, 'view_once_expired', message),
  gameInProgress: (game: unknown) =>
    new AppError(409, 'game_in_progress', 'Finish or cancel the open game first', { details: { game } }),
  alreadyMoved: (game: unknown, message = 'You already moved this round') =>
    new AppError(409, 'already_moved', message, { details: { game } }),
  invalidGameState: (message: string, game: unknown) =>
    new AppError(409, 'invalid_game_state', message, { details: { game } }),
  notYourTurn: (game: unknown) =>
    new AppError(409, 'not_your_turn', "It's your partner's turn", { details: { game } }),
  invalidMove: (message: string, game: unknown) =>
    new AppError(409, 'invalid_move', message, { details: { game } }),
  /** A web handoff code that is unknown, already used or expired (all look the same). */
  invalidCode: (message = 'This sign-in link has expired or was already used') =>
    new AppError(400, 'invalid_code', message),
  locationNotSharing: (message = 'Location sharing has ended') =>
    new AppError(409, 'location_not_sharing', message),
  /** A celebration or event address already in use; `suggestion` is a free one close to it. */
  slugTaken: (suggestion: string, message = 'That address is already taken') =>
    new AppError(409, 'slug_taken', message, { details: { suggestion } }),
  slugLocked: (message = 'A published celebration keeps its address; unpublish it to change the address') =>
    new AppError(409, 'slug_locked', message),
  noEvents: (message = 'Add at least one event before publishing') => new AppError(422, 'no_events', message),
  limitReached: (message: string) => new AppError(409, 'limit_reached', message),
  /** RSVPs are not open for these events (rsvpOpen off, or the deadline has passed). Nothing is stored. */
  rsvpClosed: (eventSlugs: string[], message = 'Replies are closed for this event') =>
    new AppError(409, 'rsvp_closed', message, { details: { eventSlug: eventSlugs[0], eventSlugs } }),
  /** A registry item has fewer units left than asked for (another guest got there first). */
  notEnoughLeft: (remaining: number, message = 'Not enough of this gift is left') =>
    new AppError(409, 'not_enough_left', message, { details: { remaining } }),
  /** A registry item's quantityRequired cannot go below the units guests have already reserved. */
  belowReserved: (quantityReserved: number) =>
    new AppError(409, 'below_reserved', `Guests have already reserved ${quantityReserved}`, {
      details: { quantityReserved },
    }),
  /** Deleting a registry item that guests have reserved needs ?force=true. */
  hasReservations: (activeReservations: number, activeQuantity: number) =>
    new AppError(409, 'has_reservations', 'Guests have reserved this gift', {
      details: { activeReservations, activeQuantity },
    }),
  /** Only an active reservation can be cancelled or marked delivered. */
  reservationNotActive: (status: string) =>
    new AppError(409, 'reservation_not_active', `This reservation is already ${status}`, {
      details: { status },
    }),
  /** Money gifts need somewhere to go: the couple's UPI ID or QR (stage 7). */
  upiMissing: (message = 'Add your UPI ID or QR code first: money gifts go straight to your own UPI') =>
    new AppError(409, 'upi_missing', message),
  /** A pledge for a goal the couple has closed. */
  goalClosed: (message = 'The couple has closed this gift goal') => new AppError(409, 'goal_closed', message),
  /** A goal with pledges is never deleted (money history is never deleted silently); close or hide it. */
  hasPledges: (pledges: number) =>
    new AppError(409, 'has_pledges', 'Guests have pledged to this goal; close or hide it instead', {
      details: { pledges },
    }),
  /** A guest can withdraw a pledge only while the couple has not confirmed or rejected it. */
  pledgeNotPending: (status: string) =>
    new AppError(409, 'pledge_not_pending', `This pledge is already ${status}`, { details: { status } }),
  /** A withdrawn pledge is final: the couple cannot change it. */
  pledgeWithdrawn: () =>
    new AppError(409, 'pledge_withdrawn', 'The guest withdrew this pledge', {
      details: { status: 'withdrawn' },
    }),
  /** Stage 10: an album is full (gallery 60, album links 10, invitation items 6 per event). */
  mediaLimit: (album: string, max: number) =>
    new AppError(409, 'media_limit', `This album holds at most ${max} items`, { details: { album, max } }),
  /** Stage 10: the celebration's uploads would pass their storage allowance. */
  storageFull: (usedBytes: number, limitBytes: number) =>
    new AppError(
      409,
      'storage_full',
      'There is no room left for more uploads on this site; delete some first',
      {
        details: { usedBytes, limitBytes },
      },
    ),
  /** Stage 10: the stored object is not what the upload declared (size, thumb); it was discarded. */
  uploadMismatch: (message = 'The uploaded file is not what was declared', details?: unknown) =>
    new AppError(422, 'upload_mismatch', message, { details }),
  /** Stage 10: an event's own invitation needs at least one ready item. */
  invitationEmpty: (message = 'Add an image, PDF or link to the invitation first') =>
    new AppError(409, 'invitation_empty', message),
  /** Stage 11: a premium template is a "Coming soon" preview (decision D2) and cannot be selected. */
  templateComingSoon: (message = 'That design is coming soon and cannot be selected yet') =>
    new AppError(409, 'template_coming_soon', message),
  internal: (message = 'Internal server error') => new AppError(500, 'internal', message),
};
