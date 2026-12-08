import { z } from 'zod';
import { IsoDateTime, IsoDateTimeNullable } from '../shared/schemas.js';

/** How many items `recent` holds at most (newest first, across RSVPs, reservations and pledges). */
export const OVERVIEW_RECENT_LIMIT = 10;

const Count = z.number().int();

export const CelebrationOverview = z
  .object({
    site: z.object({
      status: z
        .string()
        .meta({ description: "'draft' | 'published' | 'archived' (tolerate unknown values)" }),
      publishedAt: IsoDateTimeNullable,
      slug: z.string(),
      eventsCount: Count,
      nextEvent: z
        .object({ title: z.string(), startsAt: IsoDateTime })
        .nullable()
        .meta({
          description:
            'The earliest event that has not ended yet (endsAt, or startsAt when there is no endsAt, is ' +
            'now or later); null when every event is over or there are none',
        }),
    }),
    guests: z.object({
      total: Count,
      people: Count.meta({ description: 'Sum of partySizeMax over every guest' }),
      withLink: Count.meta({ description: 'Guests with a personal link' }),
      opened: Count.meta({ description: 'Guests who opened their personal link at least once' }),
    }),
    rsvp: z
      .object({
        responded: Count.meta({ description: 'Answers, summed over the events' }),
        attendingPeople: Count.meta({
          description: 'Sum of partySize over attending answers, summed over the events',
        }),
        declined: Count,
        maybe: Count,
        noReply: Count.meta({ description: 'Invited guests with no answer, summed over the events' }),
      })
      .meta({
        description:
          'Across events: a guest is counted once per event (GET …/rsvps/stats summed over its events)',
      }),
    registry: z
      .object({
        enabled: z.boolean().meta({ description: 'gifts.physical' }),
        items: Count,
        totalRequired: Count,
        totalReserved: Count,
        totalDelivered: Count,
      })
      .nullable()
      .meta({ description: 'null when the physical registry is off and has no gifts' }),
    money: z
      .object({
        enabled: z.boolean().meta({ description: 'gifts.money' }),
        upiReady: z.boolean().meta({ description: 'The couple has a UPI ID or an uploaded QR' }),
        confirmedPaise: Count.meta({ description: 'Sum of received pledges' }),
        pendingCount: Count.meta({
          description: 'Pledges waiting for the couple to confirm ("3 gifts waiting for you to confirm")',
        }),
        pendingPaise: Count,
      })
      .nullable()
      .meta({ description: 'null when money gifts are off and there are no pledges' }),
    recent: z
      .array(
        z.object({
          type: z
            .string()
            .meta({ description: "'rsvp' | 'reservation' | 'pledge' (tolerate unknown values)" }),
          at: IsoDateTime.meta({
            description: 'rsvp: the latest change to the answer; reservation and pledge: when it was made',
          }),
          guestName: z.string().nullable().meta({ description: 'null when the guest has been deleted' }),
          summary: z.string().meta({
            description:
              'One line for the couple, e.g. "The wedding: attending (2 people)", "Reserved 2 × Toaster", ' +
              '"₹1,100 to Honeymoon (waiting for you to confirm)"',
          }),
        }),
      )
      .max(OVERVIEW_RECENT_LIMIT)
      .meta({ description: `The newest ${OVERVIEW_RECENT_LIMIT}, couple-only (never on a public route)` }),
  })
  .meta({ id: 'CelebrationOverview' });

export type CelebrationOverviewDto = z.infer<typeof CelebrationOverview>;
