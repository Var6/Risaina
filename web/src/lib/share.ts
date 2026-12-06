/** Prefilled messages for sharing invitations (WhatsApp, the phone's share sheet, copy). */

export { whatsappShareUrl } from './join';

/** "Aanya & Kabir" */
export function coupleNames(names: { a: string; b: string }): string {
  const a = names.a.trim();
  const b = names.b.trim();
  return a && b ? `${a} & ${b}` : a || b;
}

/** The public site or one event, shared by anyone. */
export function invitationShareText(input: {
  names: { a: string; b: string };
  url: string;
  eventTitle?: string | null;
  dateLabel?: string | null;
}): string {
  const couple = coupleNames(input.names);
  const when = input.dateLabel ? ` on ${input.dateLabel}` : '';
  if (input.eventTitle) {
    return `You’re invited to the ${input.eventTitle} of ${couple}${when}! 💐 All the details are here: ${input.url}`;
  }
  return `You’re invited to celebrate with ${couple}${when}! 💐 All the details are here: ${input.url}`;
}

/** A guest's personal link, sent by the couple. Uses the guest's name as the couple typed it. */
export function guestShareText(input: { guestName: string; names: { a: string; b: string }; url: string }): string {
  const name = input.guestName.trim();
  const couple = coupleNames(input.names);
  const greeting = name ? `Dear ${name}, ` : '';
  return `${greeting}${couple} would love for you to celebrate with them. 💐 Here is your personal invitation: ${input.url}`;
}
