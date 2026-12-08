import { describe, expect, it } from 'vitest';
import {
  countLabel,
  EVENTS_ANCHOR,
  formatCount,
  nextSteps,
  normalizeOverview,
  type Overview,
  overviewFrom,
  peopleLabel,
  RECENT_ICONS,
  RECENT_LIMIT,
  recentLabel,
  SITE_CARD_ANCHOR,
  type StepCelebration,
  stepsProgress,
  totalsCards,
  WAITING_REMINDER,
  waitingLine,
} from '@/lib/overview';
import type { ApiResult } from '@/lib/types';

const ID = '65f0c0ffee0000000000abcd';

function overview(over: Partial<Overview> = {}): Overview {
  return {
    site: { status: 'draft', publishedAt: null, slug: 'asha-rohan', eventsCount: 0, nextEvent: null },
    guests: { total: 0, people: 0, withLink: 0, opened: 0 },
    rsvp: { responded: 0, attendingPeople: 0, declined: 0, maybe: 0, noReply: 0 },
    registry: { enabled: false, items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0 },
    money: { enabled: false, upiReady: false, confirmedPaise: 0, pendingCount: 0, pendingPaise: 0 },
    recent: [],
    ...over,
  };
}

function celebration(over: Partial<StepCelebration> = {}): StepCelebration {
  return { id: ID, templateSettings: {}, gifts: { money: false, physical: false }, upi: null, ...over };
}

const wire = {
  site: {
    status: 'published',
    publishedAt: '2026-12-01T10:00:00.000Z',
    slug: 'asha-rohan',
    eventsCount: 3,
    nextEvent: { title: 'Sangeet', startsAt: '2027-01-10T13:30:00.000Z' },
  },
  guests: { total: 120, people: 310, withLink: 100, opened: 64 },
  rsvp: { responded: 80, attendingPeople: 190, declined: 12, maybe: 5, noReply: 40 },
  registry: { enabled: true, items: 14, totalRequired: 20, totalReserved: 12, totalDelivered: 4 },
  money: { enabled: true, upiReady: true, confirmedPaise: 12_500_000, pendingCount: 3, pendingPaise: 1_500_000 },
  recent: [
    { type: 'rsvp', at: '2026-12-08T09:00:00.000Z', guestName: 'Asha Mehta', summary: 'Sangeet: attending (4 people)' },
    { type: 'pledge', at: '2026-12-08T10:00:00.000Z', guestName: 'Ravi', summary: '₹5,001 to Honeymoon (waiting for you to confirm)' },
    { type: 'reservation', at: '2026-12-07T18:00:00.000Z', guestName: null, summary: 'Reserved 1 × Dinner set' },
  ],
};

// --- reading the API's answer -------------------------------------------------------------------------

describe('normalizeOverview', () => {
  it('reads the contract shape', () => {
    const o = normalizeOverview(wire);
    expect(o).not.toBeNull();
    expect(o!.site).toEqual(wire.site);
    expect(o!.guests).toEqual(wire.guests);
    expect(o!.rsvp).toEqual(wire.rsvp);
    expect(o!.registry).toEqual(wire.registry);
    expect(o!.money).toEqual(wire.money);
  });

  it('also reads it under an `overview` key', () => {
    expect(normalizeOverview({ overview: wire })?.guests.total).toBe(120);
  });

  it('sorts recent activity newest first and keeps the newest 10', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({
      type: 'rsvp',
      at: new Date(Date.UTC(2026, 11, 1, i)).toISOString(),
      guestName: `Guest ${i}`,
      summary: 'replied',
    }));
    const o = normalizeOverview({ ...wire, recent: many })!;
    expect(o.recent).toHaveLength(RECENT_LIMIT);
    expect(o.recent[0].guestName).toBe('Guest 13');
    expect(o.recent[9].guestName).toBe('Guest 4');
    expect(normalizeOverview(wire)!.recent.map((r) => r.type)).toEqual(['pledge', 'rsvp', 'reservation']);
  });

  it('drops activity it cannot read and keeps the rest', () => {
    const o = normalizeOverview({
      ...wire,
      recent: [
        { type: 'party', at: '2026-12-08T09:00:00.000Z', guestName: 'X', summary: 'y' },
        { type: 'rsvp', at: 'not a date', guestName: 'X', summary: 'y' },
        null,
        { type: 'rsvp', at: '2026-12-08T09:00:00.000Z', guestName: '  ', summary: 42 },
      ],
    })!;
    expect(o.recent).toEqual([{ type: 'rsvp', at: '2026-12-08T09:00:00.000Z', guestName: null, summary: '' }]);
  });

  it('reads a status a newer server adds as not published, so nothing claims the site is live', () => {
    expect(normalizeOverview({ ...wire, site: { ...wire.site, status: 'scheduled' } })?.site.status).toBe('draft');
    expect(normalizeOverview({ ...wire, site: { ...wire.site, status: 'archived' } })?.site.status).toBe('archived');
  });

  it('keeps registry and money null when the API sends null (off and never used)', () => {
    const o = normalizeOverview({ ...wire, registry: null, money: null })!;
    expect(o.registry).toBeNull();
    expect(o.money).toBeNull();
  });

  it('treats missing optional counts as 0, and negative or broken ones as missing', () => {
    const o = normalizeOverview({
      ...wire,
      guests: { total: 5 },
      rsvp: { responded: 2, attendingPeople: -1 },
      site: { ...wire.site, nextEvent: { title: 'Sangeet' } },
    })!;
    expect(o.guests).toEqual({ total: 5, people: 5, withLink: 0, opened: 0 });
    expect(o.rsvp.attendingPeople).toBe(0);
    expect(o.site.nextEvent).toBeNull();
  });

  it('is null for anything that is not an overview', () => {
    expect(normalizeOverview(null)).toBeNull();
    expect(normalizeOverview('nope')).toBeNull();
    expect(normalizeOverview([])).toBeNull();
    expect(normalizeOverview({})).toBeNull();
    expect(normalizeOverview({ ...wire, site: { ...wire.site, status: 7 } })).toBeNull();
    expect(normalizeOverview({ ...wire, guests: null })).toBeNull();
    expect(normalizeOverview({ ...wire, rsvp: { responded: 'many' } })).toBeNull();
  });
});

describe('overviewFrom: the fallback when the overview is unavailable', () => {
  const fail = (status: number, code: string): ApiResult<unknown> => ({ ok: false, status, error: { code, message: 'x' } });

  it('shows the new sections only for a readable answer', () => {
    expect(overviewFrom({ ok: true, status: 200, data: wire })?.site.eventsCount).toBe(3);
  });

  it('is null for an older server without the route (404)', () => {
    expect(overviewFrom(fail(404, 'not_found'))).toBeNull();
  });

  it('is null when the server is asleep, errors or refuses', () => {
    expect(overviewFrom(fail(0, 'network_unavailable'))).toBeNull();
    expect(overviewFrom(fail(503, 'network_unavailable'))).toBeNull();
    expect(overviewFrom(fail(500, 'internal'))).toBeNull();
    expect(overviewFrom(fail(403, 'forbidden'))).toBeNull();
  });

  it('is null for an answer it cannot read, or no answer', () => {
    expect(overviewFrom({ ok: true, status: 200, data: { hello: 'world' } })).toBeNull();
    expect(overviewFrom(null)).toBeNull();
    expect(overviewFrom(undefined)).toBeNull();
  });
});

// --- numbers ----------------------------------------------------------------------------------------

describe('counts', () => {
  it('groups digits the Indian way', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1000)).toBe('1,000');
    expect(formatCount(125000)).toBe('1,25,000');
    expect(formatCount(12345678)).toBe('1,23,45,678');
    expect(formatCount(-4)).toBe('0');
    expect(formatCount(Number.NaN)).toBe('0');
  });

  it('says people and guests in the singular and plural', () => {
    expect(peopleLabel(1)).toBe('1 person');
    expect(peopleLabel(0)).toBe('0 people');
    expect(peopleLabel(2500)).toBe('2,500 people');
    expect(countLabel(1, 'guest')).toBe('1 guest');
    expect(countLabel(1200, 'guest')).toBe('1,200 guests');
    expect(countLabel(3, 'reply', 'replies')).toBe('3 replies');
  });
});

// --- totals cards -----------------------------------------------------------------------------------

describe('totalsCards', () => {
  const full = normalizeOverview(wire)!;

  it('shows guests, replies, the registry and money gifts when all are on, each linking to its tab', () => {
    const cards = totalsCards(full, ID);
    expect(cards.map((c) => c.key)).toEqual(['guests', 'rsvp', 'registry', 'money']);
    expect(cards.map((c) => c.href)).toEqual([
      `/dashboard/${ID}/guests`,
      `/dashboard/${ID}/rsvps`,
      `/dashboard/${ID}/registry`,
      `/dashboard/${ID}/gifts`,
    ]);
  });

  it('counts guests, people and opened links', () => {
    const guests = totalsCards(full, ID)[0];
    expect(guests.value).toBe('120');
    expect(guests.unit).toBe('guests');
    expect(guests.details).toEqual(['310 people in all', '64 of 100 personal links opened']);
  });

  it('counts replies and attending people', () => {
    const rsvp = totalsCards(full, ID)[1];
    expect(rsvp.value).toBe('80');
    expect(rsvp.unit).toBe('replies');
    expect(rsvp.details).toEqual(['190 people attending', '12 can’t come · 5 maybe', '40 still to reply']);
  });

  it('shows the registry as reserved of needed, with what is still needed and delivered', () => {
    const registry = totalsCards(full, ID)[2];
    expect(`${registry.value} ${registry.unit}`).toBe('12 of 20 reserved');
    expect(registry.details).toEqual(['8 still needed', '4 delivered']);
  });

  it('shows money confirmed and waiting in rupees with Indian grouping', () => {
    const money = totalsCards(full, ID)[3];
    expect(money.value).toBe('₹1,25,000');
    expect(money.unit).toBe('confirmed by you');
    expect(money.details).toEqual(['3 gifts waiting for you to check (₹15,000)']);
  });

  it('leaves out the registry and money gifts when they are off or missing', () => {
    expect(totalsCards(overview(), ID).map((c) => c.key)).toEqual(['guests', 'rsvp']);
    expect(totalsCards(overview({ registry: null, money: null }), ID).map((c) => c.key)).toEqual(['guests', 'rsvp']);
    const onlyMoney = overview({ money: { ...full.money!, enabled: true } });
    expect(totalsCards(onlyMoney, ID).map((c) => c.key)).toEqual(['guests', 'rsvp', 'money']);
    const onlyRegistry = overview({ registry: { ...full.registry!, enabled: true } });
    expect(totalsCards(onlyRegistry, ID).map((c) => c.key)).toEqual(['guests', 'rsvp', 'registry']);
  });

  it('has kind words for a new site with nothing yet', () => {
    const cards = totalsCards(overview({ registry: { ...full.registry!, items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0 } }), ID);
    expect(cards[0].details).toEqual(['Add the people you’re inviting']);
    expect(cards[1].details).toEqual(['No replies yet']);
    expect(cards[2].details).toEqual(['Add the gifts you’d love']);
  });

  it('says one guest, one reply, one person', () => {
    const cards = totalsCards(
      overview({
        guests: { total: 1, people: 1, withLink: 1, opened: 0 },
        rsvp: { responded: 1, attendingPeople: 1, declined: 0, maybe: 0, noReply: 0 },
      }),
      ID,
    );
    expect(cards[0].unit).toBe('guest');
    expect(cards[0].details).toEqual(['0 of 1 personal link opened']);
    expect(cards[1].unit).toBe('reply');
    expect(cards[1].details).toEqual(['1 person attending']);
  });

  it('says when no personal links are made yet, and when everything is reserved', () => {
    const cards = totalsCards(
      overview({
        guests: { total: 4, people: 4, withLink: 0, opened: 0 },
        registry: { enabled: true, items: 2, totalRequired: 3, totalReserved: 3, totalDelivered: 0 },
      }),
      ID,
    );
    expect(cards[0].details).toEqual(['No personal links made yet']);
    expect(cards[2].details).toEqual(['Everything is reserved']);
  });

  it('formats lakhs and paise in money gifts, and says when nothing is waiting', () => {
    const money = totalsCards(
      overview({ money: { enabled: true, upiReady: true, confirmedPaise: 1_234_567_89, pendingCount: 0, pendingPaise: 0 } }),
      ID,
    )[2];
    expect(money.value).toBe('₹12,34,567.89');
    expect(money.details).toEqual(['Nothing waiting for you to check']);
    const one = totalsCards(overview({ money: { enabled: true, upiReady: true, confirmedPaise: 0, pendingCount: 1, pendingPaise: 50_100 } }), ID)[2];
    expect(one.value).toBe('₹0');
    expect(one.details).toEqual(['1 gift waiting for you to check (₹501)']);
  });

  it('never says Risaina received or holds money', () => {
    const words = totalsCards(full, ID)
      .flatMap((c) => [c.title, c.value, c.unit, ...c.details, c.linkLabel])
      .join(' ')
      .toLowerCase();
    expect(words).not.toMatch(/risaina|we received|we hold|in your wallet|payout|balance/);
  });
});

// --- "Waiting for you" -------------------------------------------------------------------------------

describe('waitingLine', () => {
  const money = { enabled: true, upiReady: true, confirmedPaise: 0, pendingCount: 0, pendingPaise: 0 };

  it('says how many gifts wait for the couple to confirm', () => {
    expect(waitingLine({ ...money, pendingCount: 3 })).toBe('3 gifts waiting for you to confirm');
    expect(waitingLine({ ...money, pendingCount: 1 })).toBe('1 gift waiting for you to confirm');
    expect(waitingLine({ ...money, pendingCount: 1200 })).toBe('1,200 gifts waiting for you to confirm');
  });

  it('still shows waiting gifts after money gifts were switched off', () => {
    expect(waitingLine({ ...money, enabled: false, pendingCount: 2 })).toBe('2 gifts waiting for you to confirm');
  });

  it('is null when nothing is waiting, or money gifts are not in the answer', () => {
    expect(waitingLine(money)).toBeNull();
    expect(waitingLine(null)).toBeNull();
  });

  it('reminds the couple to check their UPI app first, without implying Risaina handles money', () => {
    expect(WAITING_REMINDER).toMatch(/UPI app/);
    expect(WAITING_REMINDER.toLowerCase()).not.toMatch(/risaina/);
  });
});

// --- "Next steps" ------------------------------------------------------------------------------------

type Arrival = 'none' | 'opened' | 'replied' | 'activity';

interface Combo {
  events: boolean;
  designed: boolean;
  published: boolean;
  arrival: Arrival;
  guests: boolean;
  registry: boolean;
  money: boolean;
  upi: boolean;
}

function combos(): Combo[] {
  const out: Combo[] = [];
  const b = [false, true];
  for (const events of b)
    for (const designed of b)
      for (const published of b)
        for (const arrival of ['none', 'opened', 'replied', 'activity'] as Arrival[])
          for (const guests of b)
            for (const registry of b)
              for (const money of b)
                for (const upi of b) {
                  // Money gifts can be on only with somewhere to send money (the API refuses it otherwise).
                  if (money && !upi) continue;
                  out.push({ events, designed, published, arrival, guests, registry, money, upi });
                }
  return out;
}

function fromCombo(c: Combo): { o: Overview; cel: StepCelebration } {
  const o = overview({
    site: { status: c.published ? 'published' : 'draft', publishedAt: null, slug: 's', eventsCount: c.events ? 2 : 0, nextEvent: null },
    guests: { total: c.guests ? 5 : 0, people: c.guests ? 9 : 0, withLink: 3, opened: c.arrival === 'opened' ? 1 : 0 },
    rsvp: { responded: c.arrival === 'replied' ? 1 : 0, attendingPeople: 0, declined: 0, maybe: 0, noReply: 0 },
    registry: { enabled: c.registry, items: 0, totalRequired: 0, totalReserved: 0, totalDelivered: 0 },
    money: { enabled: c.money, upiReady: c.upi, confirmedPaise: 0, pendingCount: 0, pendingPaise: 0 },
    recent: c.arrival === 'activity' ? [{ type: 'reservation', at: '2026-12-08T00:00:00Z', guestName: 'A', summary: 'reserved a gift' }] : [],
  });
  return { o, cel: celebration({ templateSettings: c.designed ? { palette: 'marigold' } : {} }) };
}

describe('nextSteps', () => {
  it('lists the seven steps in order', () => {
    expect(nextSteps(overview(), celebration()).map((s) => s.key)).toEqual(['events', 'design', 'publish', 'share', 'guests', 'gifts', 'upi']);
  });

  it('ticks each step from the data, for every combination', () => {
    const all = combos();
    expect(all.length).toBe(384);
    for (const c of all) {
      const { o, cel } = fromCombo(c);
      const steps = Object.fromEntries(nextSteps(o, cel).map((s) => [s.key, s]));
      const label = JSON.stringify(c);
      expect(steps.events.done, label).toBe(c.events);
      expect(steps.design.done, label).toBe(c.designed);
      expect(steps.publish.done, label).toBe(c.published);
      expect(steps.share.done, label).toBe(c.published && c.arrival !== 'none');
      expect(steps.guests.done, label).toBe(c.guests);
      expect(steps.gifts.done, label).toBe(c.registry || c.money);
      expect(steps.upi.done, label).toBe(c.upi);
      // UPI is optional only for a couple who chose the registry alone and hasn't set it up.
      expect(steps.upi.optional, label).toBe(!c.upi && c.registry && !c.money);
      for (const key of ['events', 'design', 'publish', 'share', 'guests', 'gifts'] as const) expect(steps[key].optional, label).toBe(false);

      const progress = stepsProgress(Object.values(steps));
      const required = 6 + (steps.upi.optional ? 0 : 1);
      expect(progress.total, label).toBe(required);
      const doneCount = Object.values(steps).filter((s) => s.done).length;
      expect(progress.done, label).toBe(doneCount);
      expect(progress.allDone, label).toBe(doneCount === required);
    }
  });

  it('links each step to the right tab or place', () => {
    const steps = Object.fromEntries(nextSteps(overview(), celebration()).map((s) => [s.key, s.href]));
    expect(steps).toEqual({
      events: `/dashboard/${ID}/events/new`,
      design: `/dashboard/${ID}/design`,
      publish: SITE_CARD_ANCHOR,
      share: SITE_CARD_ANCHOR,
      guests: `/dashboard/${ID}/guests`,
      gifts: `/dashboard/${ID}/registry`,
      upi: `/dashboard/${ID}/gifts`,
    });
  });

  it('points to the events list once there are events, and to Money gifts when UPI is ready but nothing is on', () => {
    const o = overview({
      site: { status: 'draft', publishedAt: null, slug: 's', eventsCount: 1, nextEvent: null },
      money: { enabled: false, upiReady: true, confirmedPaise: 0, pendingCount: 0, pendingPaise: 0 },
    });
    const steps = Object.fromEntries(nextSteps(o, celebration()).map((s) => [s.key, s]));
    expect(steps.events.href).toBe(EVENTS_ANCHOR);
    expect(steps.events.hint).toBe('1 event added');
    expect(steps.gifts.href).toBe(`/dashboard/${ID}/gifts`);
  });

  it('falls back to the celebration when the API leaves out the registry or money gifts', () => {
    const o = overview({ registry: null, money: null });
    const off = Object.fromEntries(nextSteps(o, celebration()).map((s) => [s.key, s.done]));
    expect(off.gifts).toBe(false);
    expect(off.upi).toBe(false);
    const on = Object.fromEntries(
      nextSteps(o, celebration({ gifts: { money: true, physical: false }, upi: { upiId: 'asha@okaxis', payeeName: null, qrMediaId: null } })).map((s) => [
        s.key,
        s.done,
      ]),
    );
    expect(on.gifts).toBe(true);
    expect(on.upi).toBe(true);
    const qrOnly = nextSteps(o, celebration({ upi: { upiId: null, payeeName: null, qrMediaId: 'm1' } })).find((s) => s.key === 'upi');
    expect(qrOnly?.done).toBe(true);
    const registryOnly = nextSteps(o, celebration({ gifts: { money: false, physical: true } })).find((s) => s.key === 'upi');
    expect(registryOnly?.optional).toBe(true);
  });

  it('asks for an event before publishing, and explains how sharing ticks itself', () => {
    const draft = Object.fromEntries(nextSteps(overview(), celebration()).map((s) => [s.key, s.hint]));
    expect(draft.publish).toBe('Add an event first, then publish.');
    expect(draft.share).toMatch(/Once you publish/);
    const live = overview({ site: { status: 'published', publishedAt: null, slug: 's', eventsCount: 1, nextEvent: null } });
    const hints = Object.fromEntries(nextSteps(live, celebration()).map((s) => [s.key, s.hint]));
    expect(hints.publish).toBe('Your site is live for guests.');
    expect(hints.share).toMatch(/ticks itself when guests start visiting/);
  });

  it('never says Risaina handles money', () => {
    for (const c of combos().slice(0, 64)) {
      const { o, cel } = fromCombo(c);
      for (const s of nextSteps(o, cel)) expect(`${s.label} ${s.hint}`.toLowerCase()).not.toMatch(/risaina|wallet|payout/);
    }
  });
});

// --- recent activity -----------------------------------------------------------------------------------

describe('recentLabel', () => {
  it('gives each kind its own icon, a word for screen readers, the guest and the API’s summary', () => {
    expect(recentLabel({ type: 'rsvp', guestName: 'Asha', summary: 'The wedding: attending (2 people)' })).toEqual({
      icon: RECENT_ICONS.rsvp,
      kind: 'Reply',
      who: 'Asha',
      text: 'The wedding: attending (2 people)',
    });
    expect(recentLabel({ type: 'reservation', guestName: 'Ravi', summary: 'Reserved 2 × Toaster' })).toEqual({
      icon: '🎁',
      kind: 'Registry',
      who: 'Ravi',
      text: 'Reserved 2 × Toaster',
    });
    expect(recentLabel({ type: 'pledge', guestName: 'Meera', summary: '₹1,100 to Honeymoon (waiting for you to confirm)' })).toEqual({
      icon: '💝',
      kind: 'Money gift',
      who: 'Meera',
      text: '₹1,100 to Honeymoon (waiting for you to confirm)',
    });
  });

  it('says "A guest" when there is no name (the guest was deleted)', () => {
    expect(recentLabel({ type: 'rsvp', guestName: null, summary: 'Haldi: not coming' }).who).toBe('A guest');
    expect(recentLabel({ type: 'rsvp', guestName: '   ', summary: 'Haldi: maybe' }).who).toBe('A guest');
  });

  it('trims names and summaries', () => {
    expect(recentLabel({ type: 'rsvp', guestName: '  Asha ', summary: ' Haldi: maybe ' })).toMatchObject({ who: 'Asha', text: 'Haldi: maybe' });
  });

  it('has words of its own when the summary is empty', () => {
    expect(recentLabel({ type: 'rsvp', guestName: 'Asha', summary: '' }).text).toBe('Replied');
    expect(recentLabel({ type: 'reservation', guestName: 'Asha', summary: '' }).text).toBe('Reserved a gift');
    expect(recentLabel({ type: 'pledge', guestName: 'Asha', summary: '' }).text).toBe('Recorded a money gift');
  });
});
