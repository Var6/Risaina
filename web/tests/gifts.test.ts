import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GoalProgressBar } from '@/components/public/gifts/GoalProgressBar';
import { WAKING_UP } from '@/lib/errors';
import {
  buildPledgeBody,
  buildUpiUrl,
  checkChoice,
  checkRecord,
  chosenAmount,
  clip,
  createPledgeTokenStore,
  emptyPledgeValues,
  GIFT_LIMITS,
  giftsErrorMessage,
  giftsPath,
  isGiftAmount,
  isSafeImageUrl,
  normalizeMyPledges,
  normalizeProgress,
  normalizePublicGifts,
  parseGiftAmount,
  parseStoredPledges,
  PLEDGE_STATUSES,
  pledgeErrorOrder,
  pledgeFrom,
  pledgeKey,
  pledgeLine,
  pledgeStatusLabel,
  type PledgeFormValues,
  progressView,
  QUICK_AMOUNTS_PAISE,
  upiAmount,
  upiNote,
} from '@/lib/gifts';
import { buildInvitationView } from '@/lib/invitation';
import { formatRupees } from '@/lib/money';
import { IDEMPOTENCY_KEY_PATTERN, keepKeyAfter, newIdempotencyKey } from '@/lib/registry';
import { readRsvpResponse, type RsvpSendResult, sendWithRetry } from '@/lib/rsvp';
import { giftsDetails, giftsMinePath, giftsMineSchema, pledgeSchema, withdrawSchema } from '@/lib/server/public-gifts';
import type { PublicCelebration } from '@/lib/types';
import { Invitation } from '@/templates';

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';
const RESPONSE_TOKEN = 'ZYXWVUTSRQPONMLKJIHGFEDCBA_-9876';
const MANAGE = 'mAnAgE_tOkEn-0123456789abcdefghijklmnopq';
const KEY = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

function blockedStorage(): Storage {
  const fail = () => {
    throw new Error('SecurityError');
  };
  return { length: 0, clear: fail, getItem: fail, key: fail, removeItem: fail, setItem: fail } as unknown as Storage;
}

function values(patch: Partial<PledgeFormValues> = {}): PledgeFormValues {
  return { ...emptyPledgeValues(), ...patch };
}

/** Reads a upi:// link's query the way UPI apps do (percent-decoding; `+` stays a plus because we never send one raw). */
function upiParams(link: string): Record<string, string> {
  const query = link.slice(link.indexOf('?') + 1);
  return Object.fromEntries(
    query.split('&').map((pair) => {
      const [k, v = ''] = pair.split('=');
      return [k, decodeURIComponent(v)];
    }),
  );
}

describe('the UPI link', () => {
  it('builds upi://pay with pa, pn, am, cu and tn in that order', () => {
    const link = buildUpiUrl({ upiId: 'aanya.kabir@okaxis', payeeName: 'Aanya Sharma', amountPaise: 210_000, note: 'Gift for Aanya & Kabir' });
    expect(link).toBe('upi://pay?pa=aanya.kabir@okaxis&pn=Aanya%20Sharma&am=2100.00&cu=INR&tn=Gift%20for%20Aanya%20%26%20Kabir');
  });

  it('percent-encodes special characters in the payee name and the note, so nothing splits the link', () => {
    const link = buildUpiUrl({ upiId: 'ak@ybl', payeeName: 'A&K #1 + 50% =ok?', amountPaise: 50_100, note: 'Honeymoon & home #2 + more' })!;
    expect(link).not.toMatch(/[ #]/);
    expect(link.split('&')).toHaveLength(5);
    expect(link).toContain('pn=A%26K%20%231%20%2B%2050%25%20%3Dok%3F');
    const params = upiParams(link);
    expect(params.pn).toBe('A&K #1 + 50% =ok?');
    expect(params.tn).toBe('Honeymoon & home #2 + more');
    expect(params.am).toBe('501.00');
    // A standard URL parser reads the same values.
    const parsed = new URL(link.replace('upi://pay', 'https://x.test/pay'));
    expect(parsed.searchParams.get('pn')).toBe('A&K #1 + 50% =ok?');
  });

  it('keeps names in Hindi and other scripts intact', () => {
    const link = buildUpiUrl({ upiId: 'ak@okicici', payeeName: 'आन्या और कबीर', amountPaise: 110_000, note: 'शादी का तोहफ़ा' })!;
    expect(/^[\x21-\x7e]+$/.test(link)).toBe(true);
    expect(upiParams(link).pn).toBe('आन्या और कबीर');
    expect(upiParams(link).tn).toBe('शादी का तोहफ़ा');
  });

  it('sends the UPI ID as is (its characters are URL-safe) and refuses a malformed one', () => {
    expect(buildUpiUrl({ upiId: 'name.1_2-3@okhdfcbank', payeeName: null, amountPaise: 100, note: '' })).toBe(
      'upi://pay?pa=name.1_2-3@okhdfcbank&am=1.00&cu=INR',
    );
    expect(buildUpiUrl({ upiId: 'not a upi id', payeeName: 'X', amountPaise: 100, note: 'n' })).toBeNull();
    expect(buildUpiUrl({ upiId: 'a@b', payeeName: 'X', amountPaise: 100, note: 'n' })).toBeNull();
    expect(buildUpiUrl({ upiId: 'x&am=1@okaxis', payeeName: 'X', amountPaise: 100, note: 'n' })).toBeNull();
    expect(buildUpiUrl({ upiId: null, payeeName: 'X', amountPaise: 100, note: 'n' })).toBeNull();
  });

  it('writes the amount in rupees with exactly two decimals, and leaves it out when there is none', () => {
    expect(upiAmount(50_100)).toBe('501.00');
    expect(upiAmount(110_050)).toBe('1100.50');
    expect(upiAmount(12_345)).toBe('123.45');
    expect(upiAmount(100)).toBe('1.00');
    expect(upiAmount(1)).toBe('0.01');
    expect(upiAmount(100_000_000)).toBe('1000000.00');
    expect(buildUpiUrl({ upiId: 'ak@ybl', payeeName: 'AK', amountPaise: null, note: 'Gift' })).toBe('upi://pay?pa=ak@ybl&pn=AK&cu=INR&tn=Gift');
    // Outside the pledge limits, no amount is filled in.
    expect(buildUpiUrl({ upiId: 'ak@ybl', payeeName: 'AK', amountPaise: 50, note: '' })).not.toContain('am=');
  });

  it('keeps the note short and drops control characters', () => {
    expect(upiNote('Aanya & Kabir')).toBe('Gift for Aanya & Kabir');
    expect(upiNote('Aanya & Kabir', 'Honeymoon')).toBe('Honeymoon · gift');
    expect(upiNote('')).toBe('Wedding gift');
    const long = upiNote('A', 'x'.repeat(80));
    expect(Array.from(long).length).toBeLessThanOrEqual(50);
    expect(long.endsWith('…')).toBe(true);
    expect(clip('a\nb\tc\u0000d', 50)).toBe('a b c d');
    const link = buildUpiUrl({ upiId: 'ak@ybl', payeeName: 'AK', amountPaise: 100, note: 'y'.repeat(90) })!;
    expect(Array.from(upiParams(link).tn).length).toBeLessThanOrEqual(50);
  });
});

describe('amounts', () => {
  it('offers ₹501, ₹1,100, ₹2,100 and ₹5,100', () => {
    expect(QUICK_AMOUNTS_PAISE.map(formatRupees)).toEqual(['₹501', '₹1,100', '₹2,100', '₹5,100']);
  });

  it('reads rupees with Indian grouping, ₹ and Rs, and up to two decimals', () => {
    expect(parseGiftAmount('2,100')).toEqual({ ok: true, paise: 210_000 });
    expect(parseGiftAmount('₹ 5,100')).toEqual({ ok: true, paise: 510_000 });
    expect(parseGiftAmount('Rs. 1100.50')).toEqual({ ok: true, paise: 110_050 });
    expect(parseGiftAmount(' 1 ')).toEqual({ ok: true, paise: 100 });
    expect(parseGiftAmount('10,00,000')).toEqual({ ok: true, paise: 100_000_000 });
  });

  it('keeps gifts from ₹1 to ₹10,00,000', () => {
    expect(parseGiftAmount('0.99')).toMatchObject({ ok: false, error: expect.stringContaining('₹1') });
    expect(parseGiftAmount('0')).toMatchObject({ ok: false });
    expect(parseGiftAmount('10,00,000.01')).toMatchObject({ ok: false, error: expect.stringContaining('₹10,00,000') });
    expect(parseGiftAmount('1,00,00,000')).toMatchObject({ ok: false, error: expect.stringContaining('₹10,00,000') });
    expect(parseGiftAmount('99999999999999')).toMatchObject({ ok: false, error: expect.stringContaining('₹10,00,000') });
  });

  it('refuses empty, negative, words and too many decimals', () => {
    expect(parseGiftAmount('')).toEqual({ ok: false, error: 'Please choose or enter an amount.' });
    expect(parseGiftAmount('abc')).toMatchObject({ ok: false });
    expect(parseGiftAmount('-500')).toMatchObject({ ok: false });
    expect(parseGiftAmount('12.345')).toMatchObject({ ok: false });
  });

  it('checks whole paise within the limits', () => {
    expect(isGiftAmount(100)).toBe(true);
    expect(isGiftAmount(GIFT_LIMITS.maxPaise)).toBe(true);
    expect(isGiftAmount(99)).toBe(false);
    expect(isGiftAmount(GIFT_LIMITS.maxPaise + 1)).toBe(false);
    expect(isGiftAmount(150.5)).toBe(false);
    expect(isGiftAmount('500')).toBe(false);
  });

  it('takes a quick pick or the typed amount', () => {
    expect(chosenAmount({ amountChoice: '110000', customAmount: '9' })).toEqual({ ok: true, paise: 110_000 });
    expect(chosenAmount({ amountChoice: 'custom', customAmount: '1,500' })).toEqual({ ok: true, paise: 150_000 });
    expect(chosenAmount({ amountChoice: '', customAmount: '' })).toMatchObject({ ok: false });
    expect(chosenAmount({ amountChoice: '5', customAmount: '' })).toMatchObject({ ok: false });
  });
});

describe('choosing and recording', () => {
  const goals = [
    { id: 'g1', closed: false },
    { id: 'g2', closed: true },
  ];

  it('needs an open goal (or a general gift) and an amount', () => {
    expect(checkChoice(values({ amountChoice: '210000' }), goals)).toEqual({ ok: true, amountPaise: 210_000 });
    expect(checkChoice(values({ goalId: 'g1', amountChoice: '50100' }), goals)).toEqual({ ok: true, amountPaise: 50_100 });
    const closed = checkChoice(values({ goalId: 'g2', amountChoice: '50100' }), goals);
    expect(closed.ok === false && closed.errors.goal).toMatch(/closed/);
    const gone = checkChoice(values({ goalId: 'g9' }), goals);
    expect(gone.ok === false && Object.keys(gone.errors)).toEqual(['goal', 'amount']);
  });

  it('asks a public guest who they are, but not one from a personal link', () => {
    expect(Object.keys(checkRecord(values(), { personal: false })).sort()).toEqual(['contact', 'name']);
    expect(checkRecord(values(), { personal: true })).toEqual({});
    expect(checkRecord(values({ name: 'Meera', email: 'meera@example.com' }), { personal: false })).toEqual({});
  });

  it('keeps the reference short and plain, and the message under 500', () => {
    const who = { name: 'Meera', phone: '9820012345' };
    expect(checkRecord(values({ ...who, reference: '4821' }), { personal: false })).toEqual({});
    expect(checkRecord(values({ ...who, reference: 'x'.repeat(41) }), { personal: false }).reference).toMatch(/40/);
    expect(checkRecord(values({ ...who, reference: '<script>' }), { personal: false }).reference).toBeTruthy();
    expect(checkRecord(values({ ...who, message: 'm'.repeat(501) }), { personal: false }).message).toMatch(/500/);
    expect(pledgeErrorOrder({ message: 'm', amount: 'a', name: 'n' })).toEqual(['amount', 'name', 'message']);
  });

  it('builds the public pledge body: name, contact, the shared response token and the honeypot', () => {
    const body = buildPledgeBody(
      values({ goalId: 'g1', name: '  Meera ', phone: ' 98200 12345 ', email: ' Meera@Example.COM ', reference: ' 4821 ', message: ' Bless you ' }),
      210_000,
      { slug: 'aanya-kabir', idempotencyKey: KEY, responseToken: RESPONSE_TOKEN },
    );
    expect(body).toEqual({
      slug: 'aanya-kabir',
      goalId: 'g1',
      amountPaise: 210_000,
      message: 'Bless you',
      guestReference: '4821',
      idempotencyKey: KEY,
      name: 'Meera',
      phone: '98200 12345',
      email: 'meera@example.com',
      responseToken: RESPONSE_TOKEN,
      website: '',
    });
    expect(pledgeSchema.safeParse(body).success).toBe(true);
  });

  it('a general gift has no goalId; a personal link sends only its token', () => {
    const body = buildPledgeBody(values({ name: 'Ignored', phone: '1' }), 50_100, { slug: 's', idempotencyKey: KEY, personalToken: TOKEN, responseToken: RESPONSE_TOKEN });
    expect(body).toEqual({ slug: 's', amountPaise: 50_100, idempotencyKey: KEY, token: TOKEN });
    expect(pledgeSchema.safeParse(body).success).toBe(true);
    // A malformed response token is left out rather than sent.
    expect(buildPledgeBody(values({ name: 'M', phone: '9820012345' }), 100, { slug: 's', idempotencyKey: KEY, responseToken: 'short' }).responseToken).toBeUndefined();
  });

  it('the route handler takes amounts from ₹1 to ₹10,00,000 in whole paise only, and nothing extra', () => {
    const base = { slug: 's', amountPaise: 100, idempotencyKey: KEY, token: TOKEN };
    expect(pledgeSchema.safeParse(base).success).toBe(true);
    expect(pledgeSchema.safeParse({ ...base, amountPaise: 99 }).success).toBe(false);
    expect(pledgeSchema.safeParse({ ...base, amountPaise: 100_000_001 }).success).toBe(false);
    expect(pledgeSchema.safeParse({ ...base, amountPaise: 150.5 }).success).toBe(false);
    expect(pledgeSchema.safeParse({ ...base, status: 'received' }).success).toBe(false);
    expect(pledgeSchema.safeParse({ ...base, idempotencyKey: 'nope' }).success).toBe(false);
    expect(pledgeSchema.safeParse({ ...base, guestReference: 'x'.repeat(41) }).success).toBe(false);
    expect(withdrawSchema.safeParse({ manageToken: MANAGE }).success).toBe(true);
    expect(withdrawSchema.safeParse({ manageToken: 'x' }).success).toBe(false);
  });
});

describe('idempotency of a pledge', () => {
  it('the single retry resends the very same body with the same key, so the gift is recorded once', async () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(IDEMPOTENCY_KEY_PATTERN);
    const body = buildPledgeBody(values({ name: 'Meera', phone: '9820012345' }), 110_000, { slug: 's', idempotencyKey: key });
    const sent: string[] = [];
    const res = await sendWithRetry(async (): Promise<RsvpSendResult<{ ok: true }>> => {
      sent.push(JSON.stringify(body));
      if (sent.length === 1) throw new TypeError('Failed to fetch');
      return { ok: true, data: { ok: true } };
    });
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    expect(JSON.parse(sent[1]).idempotencyKey).toBe(key);
  });

  it('keeps the key after a lost answer, and makes a new one after goal_closed', () => {
    expect(keepKeyAfter({ ok: false, status: 0, error: { code: 'network_error', message: '' } })).toBe(true);
    expect(keepKeyAfter({ ok: false, status: 503, error: { code: 'network_unavailable', message: '' } })).toBe(true);
    expect(keepKeyAfter({ ok: false, status: 409, error: { code: 'goal_closed', message: '' } })).toBe(false);
  });

  it('reads the repeat answer (200, tokens null) as the same pending pledge', async () => {
    const res = await readRsvpResponse<unknown>(
      new Response(
        JSON.stringify({
          ok: true,
          data: { pledge: { id: 'p1', goalTitle: null, amountPaise: 110_000, status: 'pending', createdAt: '2026-12-08T10:00:00Z' }, manageToken: null, responseToken: null },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    expect(res.ok).toBe(true);
    const pledge = res.ok ? pledgeFrom(res.data) : null;
    expect(pledge).toEqual({ id: 'p1', goalTitle: null, amountPaise: 110_000, status: 'pending', createdAt: '2026-12-08T10:00:00Z' });
  });
});

describe('statuses in plain words', () => {
  it('says waiting, received, not received or withdrawn, and never "paid"', () => {
    expect(pledgeStatusLabel('pending', 'Aanya & Kabir')).toBe('Waiting for Aanya & Kabir to confirm');
    expect(pledgeStatusLabel('received', 'Aanya & Kabir')).toBe('Received by Aanya & Kabir ✓');
    expect(pledgeStatusLabel('rejected', 'Aanya & Kabir')).toBe('Not received: please check with Aanya & Kabir');
    expect(pledgeStatusLabel('withdrawn', 'Aanya & Kabir')).toBe('Withdrawn');
    expect(pledgeStatusLabel('pending', '')).toBe('Waiting for the couple to confirm');
    for (const s of PLEDGE_STATUSES) expect(pledgeStatusLabel(s, 'A & K')).not.toMatch(/paid|success|complete/i);
  });

  it('describes a pledge by amount and goal', () => {
    expect(pledgeLine({ amountPaise: 210_000, goalTitle: 'Honeymoon' })).toBe('₹2,100 · Honeymoon');
    expect(pledgeLine({ amountPaise: 50_100, goalTitle: null })).toBe('₹501 · General gift');
  });

  it('reads "mine" in any wrapper, all statuses, newest first', () => {
    const list = normalizeMyPledges({
      pledges: [
        { id: 'a', amountPaise: 100, status: 'received', createdAt: '2026-12-01T00:00:00Z', goalTitle: 'Home' },
        { id: 'b', amountPaise: 200, status: 'withdrawn', createdAt: '2026-12-03T00:00:00Z' },
        { id: 'c', amountPaise: 300, status: 'weird', createdAt: '2026-12-02T00:00:00Z' },
        { nope: true },
      ],
    });
    expect(list.map((p) => [p.id, p.status])).toEqual([
      ['b', 'withdrawn'],
      ['c', 'pending'],
      ['a', 'received'],
    ]);
    expect(normalizeMyPledges({ items: [{ pledge: { id: 'x', amountPaise: 5 }, goal: { title: 'Trip' } }] })[0].goalTitle).toBe('Trip');
    expect(normalizeMyPledges(null)).toEqual([]);
  });
});

describe('progress shows confirmed money only (D6)', () => {
  it('reads amount, percent or nothing from the progress object', () => {
    expect(normalizeProgress({ confirmedPaise: 1_200_000, targetPaise: 5_000_000 })).toEqual({ kind: 'amount', confirmedPaise: 1_200_000, targetPaise: 5_000_000 });
    expect(normalizeProgress({ percent: 24.9 })).toEqual({ kind: 'percent', percent: 24 });
    expect(normalizeProgress({ percent: 140 })).toEqual({ kind: 'percent', percent: 100 });
    expect(normalizeProgress(null)).toBeNull();
    expect(normalizeProgress({ pendingPaise: 999 })).toBeNull();
  });

  it('turns progress into words and a bar', () => {
    expect(progressView({ kind: 'amount', confirmedPaise: 1_200_000, targetPaise: 5_000_000 })).toEqual({ text: '₹12,000 of ₹50,000', percent: 24 });
    expect(progressView({ kind: 'amount', confirmedPaise: 6_000_000, targetPaise: 5_000_000 })?.percent).toBe(100);
    expect(progressView({ kind: 'amount', confirmedPaise: 300_000, targetPaise: null })).toEqual({ text: '₹3,000 so far', percent: null });
    expect(progressView({ kind: 'percent', percent: 40 })).toEqual({ text: '40% of the goal', percent: 40 });
    expect(progressView(null)).toBeNull();
  });

  it('never carries pending amounts, counts, names or messages from the API answer to the page', () => {
    const data = normalizePublicGifts({
      upi: { upiId: 'ak@okaxis', payeeName: 'Aanya Sharma', qrUrl: 'https://r2.example/qr.png?sig=1', pendingPaise: 777_700 },
      goals: [
        {
          id: 'g1',
          title: 'Honeymoon',
          targetPaise: 5_000_000,
          progress: { confirmedPaise: 1_200_000, targetPaise: 5_000_000, pendingPaise: 777_700, pendingCount: 3 },
          pendingPaise: 777_700,
          pledgeCount: 9,
          contributors: ['Rohan Mehta'],
          pledges: [{ name: 'Rohan Mehta', amountPaise: 777_700, message: 'Secret note' }],
        },
        { id: 'g2', title: 'Home', closed: true, progress: { percent: 10 } },
        { id: 'g3', title: 'Car', progress: null },
      ],
    });
    const json = JSON.stringify(data);
    for (const leak of ['777700', 'pending', 'Rohan', 'Secret', 'pledgeCount', 'contributors', '"9"']) expect(json).not.toContain(leak);
    expect(data.goals.map((g) => g.closed)).toEqual([false, true, false]);

    const html = data.goals.map((g) => renderToStaticMarkup(createElement(GoalProgressBar, { progress: g.progress }))).join('');
    expect(html).toContain('₹12,000 of ₹50,000');
    expect(html).toContain('10% of the goal');
    expect(html).not.toContain('7,777');
    expect(html).not.toContain('₹7');
    // "none": nothing at all.
    expect(renderToStaticMarkup(createElement(GoalProgressBar, { progress: null }))).toBe('');
  });

  it('drops the target when a goal shows a percent, so the two can’t reveal the amount', () => {
    const data = normalizePublicGifts({
      upi: { upiId: 'ak@okaxis', payeeName: null, qrUrl: null },
      goals: [
        { id: 'p', title: 'Home', targetPaise: 20_000_000, progress: { percent: 12 } },
        { id: 'n', title: 'Car', targetPaise: 9_000_000, progress: null },
        { id: 'a', title: 'Trip', targetPaise: 5_000_000, progress: { confirmedPaise: 100, targetPaise: 5_000_000 } },
      ],
    });
    expect(data.goals.map((g) => g.targetPaise)).toEqual([null, null, 5_000_000]);
    expect(JSON.stringify(data.goals[0])).not.toContain('20000000');
  });

  it('keeps only safe picture links', () => {
    const data = normalizePublicGifts({
      upi: { upiId: 'bad id', payeeName: null, qrUrl: 'javascript:alert(1)' },
      goals: [{ id: 'g', title: 'T', imageUrl: 'http://insecure.example/a.png' }],
    });
    expect(data.upi).toBeNull();
    expect(data.goals[0].imageUrl).toBeNull();
    expect(isSafeImageUrl('https://x.r2.cloudflarestorage.com/a?X-Amz-Signature=1')).toBe(true);
    expect(isSafeImageUrl('http://localhost:8080/api/v1/_local-storage/object?key=a')).toBe(true);
    expect(isSafeImageUrl('http://evil.example/a.png')).toBe(false);
    expect(isSafeImageUrl('data:image/png;base64,AAAA')).toBe(false);
  });
});

describe('gift error mapping', () => {
  it('explains each problem in plain words', () => {
    expect(giftsErrorMessage({ code: 'network_unavailable' }, 503, 'pledge')).toBe(WAKING_UP);
    expect(giftsErrorMessage({ code: 'goal_closed' }, 409, 'pledge')).toMatch(/just closed/);
    expect(giftsErrorMessage({ code: 'pledge_not_pending' }, 409, 'withdraw', { couple: 'Aanya & Kabir' })).toMatch(/^Aanya & Kabir have already looked/);
    expect(giftsErrorMessage({ code: 'not_found' }, 404, 'withdraw')).toMatch(/withdrawn/);
    expect(giftsErrorMessage({ code: 'not_found' }, 404, 'pledge', { personal: true })).toMatch(/invitation link/);
    expect(giftsErrorMessage({ code: 'not_found' }, 404, 'list')).toMatch(/aren’t available/);
    expect(giftsErrorMessage({ code: 'rate_limited' }, 429, 'pledge')).toMatch(/wait a few minutes/);
    expect(giftsErrorMessage({ code: 'validation_failed', details: [{ path: 'amountPaise' }] }, 400, 'pledge')).toMatch(/₹1 to ₹10,00,000/);
    expect(giftsErrorMessage({ code: 'validation_failed', details: [{ path: 'guestReference' }] }, 400, 'pledge')).toMatch(/reference/);
    expect(giftsErrorMessage({ code: 'whatever' }, 500, 'pledge')).toMatch(/our side/);
    expect(giftsErrorMessage({ code: 'whatever', details: { secret: 1 } }, 418, 'pledge')).toBe('Something went wrong. Please try again.');
  });

  it('passes only error codes and field paths back to the browser', () => {
    expect(giftsDetails('validation_failed', [{ path: ['amountPaise'], message: 'secret' }])).toEqual([{ path: 'amountPaise' }]);
    expect(giftsDetails('goal_closed', { goal: { title: 'X', confirmedPaise: 1 } })).toBeUndefined();
  });

  it('puts tokens only in the server-to-server "mine" URL', () => {
    const body = giftsMineSchema.parse({ slug: 'ak', manageTokens: [MANAGE], responseToken: RESPONSE_TOKEN });
    expect(giftsMinePath(body)).toBe(`/public/gifts/mine?slug=ak&manageTokens=${MANAGE}&responseToken=${RESPONSE_TOKEN}`);
  });
});

describe('this browser’s pledges', () => {
  it('keeps manage tokens per site in localStorage', () => {
    const storage = memoryStorage();
    const store = createPledgeTokenStore(() => storage);
    store.add('ak', { token: MANAGE, pledgeId: 'p1' });
    store.add('ak', { token: 'x', pledgeId: 'p2' });
    expect(store.list('ak')).toEqual([{ token: MANAGE, pledgeId: 'p1' }]);
    expect(storage.getItem(pledgeKey('ak'))).toContain('p1');
    expect(store.list('other')).toEqual([]);
    store.remove('ak', MANAGE);
    expect(storage.getItem(pledgeKey('ak'))).toBeNull();
  });

  it('never throws when storage is blocked, and drops anything malformed', () => {
    const store = createPledgeTokenStore(blockedStorage);
    expect(() => store.add('ak', { token: MANAGE, pledgeId: 'p' })).not.toThrow();
    expect(store.list('ak')).toEqual([]);
    expect(createPledgeTokenStore(() => null).list('ak')).toEqual([]);
    expect(parseStoredPledges('{not json')).toEqual([]);
    expect(parseStoredPledges(JSON.stringify([{ token: MANAGE, pledgeId: 'p' }, { token: 'bad', pledgeId: 'q' }, 5]))).toEqual([{ token: MANAGE, pledgeId: 'p' }]);
  });
});

describe('money gifts in the InvitationView and the template', () => {
  const celebration: PublicCelebration = {
    slug: 'aanya-kabir',
    title: 'Aanya & Kabir',
    partnerNames: { a: 'Aanya', b: 'Kabir' },
    story: null,
    templateId: 'classic',
    templateSettings: {},
    presence: { enabled: false, message: null },
    gifts: { money: true, physical: false },
    timeZone: 'Asia/Kolkata',
    publishedAt: '2026-12-01T00:00:00Z',
  };

  it('has no gifts link when money gifts are off', () => {
    const view = buildInvitationView({ celebration: { ...celebration, gifts: { money: false, physical: false } }, events: [], siteUrl: 'https://risaina.app', mode: 'site' });
    expect(view.money).toBeNull();
    expect(renderToStaticMarkup(createElement(Invitation, { view }))).not.toContain('Send a gift');
  });

  it('links to /{slug}/gifts from the site and personal pages, never with a token', () => {
    const site = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'site' });
    expect(site.money).toMatchObject({ kind: 'public', path: giftsPath('aanya-kabir'), token: null });
    expect(renderToStaticMarkup(createElement(Invitation, { view: site }))).toContain('href="/aanya-kabir/gifts"');

    const personal = buildInvitationView({
      celebration,
      events: [],
      siteUrl: 'https://risaina.app',
      mode: 'personal',
      guest: { name: 'Rohan', household: null, partySizeMax: 2 },
      token: TOKEN,
    });
    expect(personal.money).toMatchObject({ kind: 'personal', guestName: 'Rohan', token: TOKEN });
    const html = renderToStaticMarkup(createElement(Invitation, { view: personal }));
    expect(html).toContain('href="/aanya-kabir/gifts"');
    expect(html).not.toContain(TOKEN);
  });

  it('a preview shows the link but leads nowhere', () => {
    const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'site', preview: true });
    const html = renderToStaticMarkup(createElement(Invitation, { view, embedded: true }));
    expect(html).toContain('Send a gift');
    expect(html).not.toContain('href="/aanya-kabir/gifts"');
  });

  it('renders the gifts page in the template: heading, live region and a loading state, no RSVP, no claim of payment', () => {
    const view = buildInvitationView({ celebration, events: [], siteUrl: 'https://risaina.app', mode: 'gifts' });
    expect(view.rsvp).toBeNull();
    expect(view.share).toBeNull();
    const html = renderToStaticMarkup(createElement(Invitation, { view }));
    expect(html).toContain('Send a gift');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Loading…');
    expect(html).toContain('Back to the invitation');
    expect(html).not.toMatch(/payment (was )?successful|paid successfully|payment received/i);
  });
});
