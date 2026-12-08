import { buildInvitationView, type InvitationView } from '@/lib/invitation';
import type { PublicCelebration, PublicEvent } from '@/lib/types';

/**
 * The made-up couple the "Coming soon" previews show (stage 11). Written here, never read from the API, so a
 * sample page can never show a real site's data. Fixed dates, so the page can be built once and cached.
 */
export const SAMPLE_COUPLE = { a: 'Meera', b: 'Arjun' } as const;

const SAMPLE_CELEBRATION: Omit<PublicCelebration, 'templateId'> = {
  slug: 'sample-couple',
  title: 'Meera & Arjun',
  partnerNames: { ...SAMPLE_COUPLE },
  story:
    'We met over a borrowed umbrella on a rainy evening in Pune, and have been sharing it ever since. Come and celebrate with us, our families and the people we love most.',
  templateSettings: {},
  presence: { enabled: true, message: null },
  gifts: { money: false, physical: false },
  timeZone: 'Asia/Kolkata',
  publishedAt: null,
};

const venue = (name: string, address: string) => ({ name, address, mapUrl: null });

const SAMPLE_EVENTS: PublicEvent[] = [
  {
    slug: 'mehendi',
    kind: 'mehendi',
    title: 'Mehendi',
    description: 'An afternoon of henna, music and chai.',
    startsAt: '2027-02-12T10:30:00.000Z',
    endsAt: '2027-02-12T14:00:00.000Z',
    venue: venue('The Courtyard', 'Lake Road, Udaipur'),
    schedule: [],
    dressCode: 'Shades of green',
    rsvpOpen: false,
    rsvpDeadline: null,
  },
  {
    slug: 'sangeet',
    kind: 'sangeet',
    title: 'Sangeet',
    description: 'Both families take the stage. Bring your dancing shoes.',
    startsAt: '2027-02-13T13:30:00.000Z',
    endsAt: '2027-02-13T18:00:00.000Z',
    venue: venue('The Lantern Lawn', 'Lake Road, Udaipur'),
    schedule: [
      { time: '19:00', title: 'Welcome drinks', note: null },
      { time: '20:00', title: 'Performances', note: 'Family first, friends after' },
      { time: '22:00', title: 'Dinner and dancing', note: null },
    ],
    dressCode: 'Indo-western',
    rsvpOpen: false,
    rsvpDeadline: null,
  },
  {
    slug: 'wedding',
    kind: 'wedding',
    title: 'Wedding',
    description: null,
    startsAt: '2027-02-14T12:30:00.000Z',
    endsAt: '2027-02-14T17:30:00.000Z',
    venue: venue('The Courtyard', 'Lake Road, Udaipur'),
    schedule: [
      { time: '18:00', title: 'Baraat', note: null },
      { time: '19:30', title: 'Pheras', note: 'Under the mandap' },
      { time: '21:00', title: 'Dinner', note: null },
    ],
    dressCode: 'Traditional',
    rsvpOpen: false,
    rsvpDeadline: null,
  },
];

/**
 * The sample couple as an InvitationView for one design. A preview: no links to public pages, no share bar, no
 * RSVP form, no photos and no gift pages.
 */
export function sampleInvitationView(templateId: string, siteUrl: string): InvitationView {
  const view = buildInvitationView({
    celebration: { ...SAMPLE_CELEBRATION, templateId },
    events: SAMPLE_EVENTS,
    siteUrl,
    mode: 'site',
    preview: true,
  });
  return { ...view, share: null, rsvp: null, registry: null, money: null, cover: null, gallery: [], albumLinks: [], photosPath: null };
}

/** The main event of a view: the wedding if there is one, else the first. */
export function mainEventOf(view: InvitationView) {
  return view.events.find((e) => e.kind === 'wedding') ?? view.events[0] ?? null;
}
