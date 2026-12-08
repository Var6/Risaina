import { describe, expect, it } from 'vitest';
import { WAKING_UP } from '@/lib/errors';
import {
  applyToGoal,
  applyToSummary,
  CHECK_FIRST,
  checkGoalForm,
  checkUpiForm,
  DECISION_LABELS,
  decisionQuestion,
  emptyGoalValues,
  giftsAdminErrorMessage,
  giftsApi,
  goalPatchFrom,
  goalProgressLine,
  goalsFrom,
  goalValues,
  guestSeesLine,
  hasPayTarget,
  isUploadUrl,
  normalizeGiftSummary,
  normalizePledgePage,
  PLEDGE_ADMIN_LABELS,
  pledgeDecisions,
  pledgeGoalTitle,
  pledgeGuestLines,
  pledgeQuery,
  qrUrlFrom,
  tidyUpiId,
  upiFrom,
  upiIdProblem,
  upiPatchFrom,
  uploadHeaders,
} from '@/lib/gifts-admin';
import {
  ENCODE_ATTEMPTS,
  fitWithin,
  needsShrink,
  QR_MAX_BYTES,
  type QrType,
  shrinkImage,
  sniffImageType,
} from '@/lib/image-resize';
import type { GiftGoal, GiftSummary, PledgeStatus } from '@/lib/types';

const goal: GiftGoal = {
  id: 'g1',
  celebrationId: 'c1',
  title: 'Honeymoon',
  description: null,
  imageUrl: null,
  targetPaise: 5_000_000,
  confirmedPaise: 1_200_000,
  status: 'active',
  progressDisplay: 'amount',
  order: 0,
  version: 3,
  createdAt: '2026-12-08T00:00:00Z',
  updatedAt: '2026-12-08T00:00:00Z',
};

describe('UPI settings', () => {
  it('checks the UPI ID format as the API does, in plain words', () => {
    expect(upiIdProblem('')).toBeNull();
    expect(upiIdProblem('aanya.kabir@okaxis')).toBeNull();
    expect(upiIdProblem('9820012345@ybl')).toBeNull();
    expect(upiIdProblem(' rohan @okaxis ')).toBeNull();
    expect(upiIdProblem('rohan')).toMatch(/@/);
    expect(upiIdProblem('r@okaxis')).toMatch(/too short/);
    expect(upiIdProblem('rohan@1bank')).toMatch(/bank or app/);
    expect(upiIdProblem('rohan@')).toMatch(/bank or app/);
    expect(upiIdProblem('rohan!@okaxis')).toMatch(/letters, numbers/);
    expect(tidyUpiId(' ro han@ok axis ')).toBe('rohan@okaxis');
  });

  it('shapes the form into upi {upiId, payeeName}, empty as null', () => {
    expect(checkUpiForm({ upiId: ' ak@okaxis ', payeeName: '  Aanya Sharma ' })).toEqual({ ok: true, upi: { upiId: 'ak@okaxis', payeeName: 'Aanya Sharma' } });
    expect(checkUpiForm({ upiId: '', payeeName: '' })).toEqual({ ok: true, upi: { upiId: null, payeeName: null } });
    const bad = checkUpiForm({ upiId: 'nope', payeeName: 'x'.repeat(81) });
    expect(bad.ok === false && Object.keys(bad.errors).sort()).toEqual(['payeeName', 'upiId']);
  });

  it('sends only what changed', () => {
    const current = { upiId: 'ak@okaxis', payeeName: null, qrMediaId: null };
    expect(upiPatchFrom({ upiId: 'ak@okaxis', payeeName: null }, current)).toEqual({});
    expect(upiPatchFrom({ upiId: null, payeeName: 'AK' }, current)).toEqual({ upiId: null, payeeName: 'AK' });
    expect(upiPatchFrom({ upiId: 'x@ybl', payeeName: null }, null)).toEqual({ upiId: 'x@ybl' });
  });

  it('allows money gifts only with a UPI ID or a QR', () => {
    expect(hasPayTarget(null)).toBe(false);
    expect(hasPayTarget({ upiId: null, payeeName: 'AK', qrMediaId: null })).toBe(false);
    expect(hasPayTarget({ upiId: 'ak@ybl', payeeName: null, qrMediaId: null })).toBe(true);
    expect(hasPayTarget({ upiId: null, payeeName: null, qrMediaId: 'm1' })).toBe(true);
  });

  it('reads the UPI settings from a celebration answer', () => {
    expect(upiFrom({ celebration: { upi: { upiId: 'ak@ybl', payeeName: '', qrMediaId: 'm', qrUrl: 'https://x/q' } } })).toEqual({
      upiId: 'ak@ybl',
      payeeName: null,
      qrMediaId: 'm',
      qrUrl: 'https://x/q',
    });
    expect(upiFrom({ upi: { qrMediaId: 'm2' } })?.qrMediaId).toBe('m2');
    // POST …/upi-qr/complete answers {celebration, qr: {mediaId, url, expiresAt}}.
    expect(
      upiFrom({ celebration: { upi: { upiId: null, payeeName: null, qrMediaId: 'm3' } }, qr: { mediaId: 'm3', url: 'https://r2/q?sig', expiresAt: 'x' } }),
    ).toEqual({ upiId: null, payeeName: null, qrMediaId: 'm3', qrUrl: 'https://r2/q?sig' });
    expect(qrUrlFrom({ qr: null })).toBeNull();
    expect(upiFrom({})).toBeNull();
    expect(upiFrom(undefined)).toBeNull();
  });
});

describe('the QR upload', () => {
  it('keeps the signed headers but leaves Content-Length and Host to fetch', () => {
    expect(
      uploadHeaders({ 'Content-Type': 'image/png', 'Content-Length': '123', Host: 'r2', 'x-amz-meta-x': '1', bad: 'a\r\nb', 'x y': 'z', n: 5 }, 'image/png'),
    ).toEqual({ 'content-type': 'image/png', 'x-amz-meta-x': '1' });
    expect(uploadHeaders(null, 'image/jpeg')).toEqual({ 'content-type': 'image/jpeg' });
  });

  it('PUTs only to https storage (plain http only outside production)', () => {
    expect(isUploadUrl('https://acc.r2.cloudflarestorage.com/b/k?X-Amz-Signature=1')).toBe(true);
    expect(isUploadUrl('http://localhost:8080/api/v1/_local-storage/object?key=k')).toBe(true);
    expect(isUploadUrl('http://192.168.1.5:8080/api/v1/_local-storage/object?key=k')).toBe(false);
    expect(isUploadUrl('http://192.168.1.5:8080/api/v1/_local-storage/object?key=k', true)).toBe(true);
    expect(isUploadUrl('https://user:pw@evil.example/')).toBe(false);
    expect(isUploadUrl('file:///etc/passwd', true)).toBe(false);
    expect(isUploadUrl(42)).toBe(false);
  });

  it('knows the API routes', () => {
    expect(giftsApi.qrUpload('c1')).toBe('/celebrations/c1/upi-qr/upload');
    expect(giftsApi.qrComplete('c1')).toBe('/celebrations/c1/upi-qr/complete');
    expect(giftsApi.exportCsv('c1')).toBe('/celebrations/c1/gifts/pledges/export.csv');
  });
});

describe('shrinking a QR picture in the browser', () => {
  /** A fake canvas: the encoded size grows with the pixels, JPEG at a third of PNG. */
  function fakeDeps(size: { width: number; height: number } | null, bytesPerPixel: { png: number; jpeg: number }) {
    const calls: Array<{ width: number; height: number; type: QrType; quality?: number }> = [];
    return {
      calls,
      deps: {
        measure: async () => size,
        encode: async (_file: Blob, s: { width: number; height: number }, type: QrType, quality?: number) => {
          calls.push({ ...s, type, quality });
          const per = type === 'image/png' ? bytesPerPixel.png : bytesPerPixel.jpeg * (quality ?? 1);
          return new Blob([new Uint8Array(Math.ceil(s.width * s.height * per))], { type });
        },
      },
    };
  }

  it('decides what needs redrawing: too big, or a type the API doesn’t take', () => {
    expect(needsShrink({ size: 300_000, type: 'image/png' })).toBe(false);
    expect(needsShrink({ size: QR_MAX_BYTES + 1, type: 'image/jpeg' })).toBe(true);
    expect(needsShrink({ size: 100, type: 'image/heic' })).toBe(true);
    expect(needsShrink({ size: 100, type: '' })).toBe(true);
  });

  it('scales down to fit, never up', () => {
    expect(fitWithin(1080, 2400, 1600)).toEqual({ width: 720, height: 1600 });
    expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(600, 600, 2048)).toEqual({ width: 600, height: 600 });
    expect(fitWithin(0, 10, 100)).toEqual({ width: 0, height: 0 });
  });

  it('uploads a small PNG as it is', async () => {
    const file = new Blob([new Uint8Array(1000)], { type: 'image/png' });
    const { deps, calls } = fakeDeps({ width: 500, height: 500 }, { png: 1, jpeg: 1 });
    const res = await shrinkImage(file, deps);
    expect(res).toMatchObject({ ok: true, changed: false, type: 'image/png', width: 500, height: 500 });
    expect(res.ok && res.blob).toBe(file);
    expect(calls).toHaveLength(0);
  });

  it('a big screenshot comes back as a smaller PNG when that fits', async () => {
    const file = new Blob([new Uint8Array(QR_MAX_BYTES + 10)], { type: 'image/png' });
    // 0.5 byte a pixel: 2048×… is too big? 1440×3200 → fits 2048 side: 922×2048 ≈ 0.94 MB.
    const { deps, calls } = fakeDeps({ width: 1440, height: 3200 }, { png: 0.5, jpeg: 0.2 });
    const res = await shrinkImage(file, deps);
    expect(res).toMatchObject({ ok: true, changed: true, type: 'image/png', width: 922, height: 2048 });
    expect(res.ok && res.blob.size).toBeLessThanOrEqual(QR_MAX_BYTES);
    expect(calls).toHaveLength(1);
  });

  it('falls back to JPEG, smaller and smaller, until it fits; a HEIC photo becomes JPEG', async () => {
    const file = new Blob([new Uint8Array(5000)], { type: 'image/heic' });
    const { deps, calls } = fakeDeps({ width: 4032, height: 3024 }, { png: 3, jpeg: 1.5 });
    const res = await shrinkImage(file, deps);
    expect(res.ok).toBe(true);
    expect(res.ok && res.type).toBe('image/jpeg');
    expect(res.ok && res.blob.size).toBeLessThanOrEqual(QR_MAX_BYTES);
    expect(calls[0].type).toBe('image/png');
    expect(calls.at(-1)!.type).toBe('image/jpeg');
    // It tries in the published order and stops at the first that fits.
    expect(calls.length).toBeLessThanOrEqual(ENCODE_ATTEMPTS.length);
  });

  it('gives up plainly when nothing fits, or the picture can’t be read', async () => {
    const huge = fakeDeps({ width: 4000, height: 4000 }, { png: 100, jpeg: 100 });
    expect(await shrinkImage(new Blob([new Uint8Array(10)], { type: 'image/heic' }), huge.deps)).toEqual({ ok: false, reason: 'too_big' });
    const unreadable = fakeDeps(null, { png: 1, jpeg: 1 });
    expect(await shrinkImage(new Blob([new Uint8Array(10)], { type: 'image/png' }), unreadable.deps)).toEqual({ ok: false, reason: 'unreadable' });
    const throws = { measure: async () => Promise.reject(new Error('decode')), encode: async () => null };
    expect(await shrinkImage(new Blob([new Uint8Array(10)], { type: 'image/png' }), throws)).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('recognises PNG, JPEG and WebP by their first bytes', () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)))))).toBe('image/webp');
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns='))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });
});

describe('goals', () => {
  it('checks the form: a name, a target of at least ₹1, https pictures, percent needs a target', () => {
    const empty = checkGoalForm(emptyGoalValues());
    expect(empty.ok === false && Object.keys(empty.errors)).toEqual(['title']);
    const ok = checkGoalForm({ ...emptyGoalValues(), title: ' Honeymoon ', target: '50,000', imageUrl: ' https://x.example/goa.jpg ', description: ' Goa ' });
    expect(ok).toEqual({
      ok: true,
      body: { title: 'Honeymoon', description: 'Goa', imageUrl: 'https://x.example/goa.jpg', targetPaise: 5_000_000, progressDisplay: 'amount', status: 'active' },
    });
    const percent = checkGoalForm({ ...emptyGoalValues(), title: 'Home', progressDisplay: 'percent' });
    expect(percent.ok === false && percent.errors.progressDisplay).toMatch(/needs a target/);
    const bad = checkGoalForm({ ...emptyGoalValues(), title: 'x', target: '0.5', imageUrl: 'http://x.example/a.jpg' });
    expect(bad.ok === false && bad.errors).toMatchObject({ target: expect.stringContaining('₹1'), imageUrl: expect.stringContaining('https') });
    const words = checkGoalForm({ ...emptyGoalValues(), title: 'x', target: 'lots' });
    expect(words.ok === false && words.errors.target).toBeTruthy();
  });

  it('edits only what changed', () => {
    const values = goalValues(goal);
    expect(values).toMatchObject({ title: 'Honeymoon', target: '50000', progressDisplay: 'amount' });
    const body = checkGoalForm({ ...values, title: 'Honeymoon in Goa', progressDisplay: 'percent' });
    expect(body.ok && goalPatchFrom(body.body, goal)).toEqual({ title: 'Honeymoon in Goa', progressDisplay: 'percent' });
  });

  it('tells the couple what guests see, which is only confirmed money', () => {
    expect(goalProgressLine(goal)).toBe('₹12,000 of ₹50,000 confirmed');
    expect(goalProgressLine({ confirmedPaise: 0, targetPaise: null })).toBe('₹0 confirmed');
    expect(guestSeesLine(goal)).toBe('Guests see ₹12,000 of ₹50,000.');
    expect(guestSeesLine({ ...goal, progressDisplay: 'percent' })).toBe('Guests see 24%.');
    expect(guestSeesLine({ ...goal, progressDisplay: 'percent', targetPaise: null })).toMatch(/no progress/);
    expect(guestSeesLine({ ...goal, progressDisplay: 'none' })).toBe('Guests see no progress.');
  });

  it('reads the goal list in any wrapper', () => {
    expect(goalsFrom({ goals: [goal, { nope: 1 }] })).toEqual([goal]);
    expect(goalsFrom({ items: [goal] })).toEqual([goal]);
    expect(goalsFrom([goal])).toEqual([goal]);
    expect(goalsFrom(null)).toEqual([]);
  });
});

describe('pledges on the dashboard', () => {
  it('offers the other decisions, and none for a withdrawn record', () => {
    expect(pledgeDecisions('pending')).toEqual(['received', 'rejected']);
    expect(pledgeDecisions('received')).toEqual(['rejected', 'pending']);
    expect(pledgeDecisions('rejected')).toEqual(['received', 'pending']);
    expect(pledgeDecisions('withdrawn')).toEqual([]);
    expect(DECISION_LABELS).toEqual({ received: 'Mark received', rejected: 'Mark rejected', pending: 'Back to pending' });
  });

  it('asks before each change, with the reminder to check first', () => {
    expect(CHECK_FIRST).toBe('Check your UPI app or bank statement before confirming.');
    expect(decisionQuestion('received', 210_000, 'Rohan')).toMatch(/^Did ₹2,100 from Rohan reach your account\?/);
    expect(decisionQuestion('rejected', 210_000, 'Rohan')).toMatch(/not received/);
    expect(decisionQuestion('pending', 210_000, 'Rohan')).toMatch(/back to waiting/);
  });

  it('labels statuses without implying Risaina received anything', () => {
    for (const s of ['pending', 'received', 'rejected', 'withdrawn'] as PledgeStatus[]) expect(PLEDGE_ADMIN_LABELS[s]).not.toMatch(/Risaina|paid/i);
    expect(PLEDGE_ADMIN_LABELS.pending).toBe('Waiting for you to confirm');
  });

  it('names the guest, or says they were removed', () => {
    expect(pledgeGuestLines({ id: 'g', name: 'Rohan', household: 'Mehta family', phone: '98200', email: null })).toEqual({ name: 'Rohan · Mehta family', contact: '98200' });
    expect(pledgeGuestLines(null).name).toMatch(/removed/);
    expect(pledgeGoalTitle({ goal: null })).toBe('General gift');
  });

  it('builds the list query: status, goal ("general" means none) and cursor', () => {
    expect(pledgeQuery({ status: 'pending', goalId: 'general', cursor: 'abc' })).toBe('limit=50&status=pending&goalId=general&cursor=abc');
    expect(pledgeQuery({ status: 'paid', goalId: null })).toBe('limit=50');
  });

  it('reads the list safely', () => {
    const page = normalizePledgePage({ items: [{ pledge: { id: 'p' }, goal: null, guest: null }, { nope: 1 }], nextCursor: 'n' });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('n');
    expect(normalizePledgePage(undefined)).toEqual({ items: [], nextCursor: null });
  });
});

describe('totals', () => {
  const base: GiftSummary = { confirmedPaise: 100_000, pendingCount: 2, pendingPaise: 300_000, receivedCount: 1, rejectedCount: 0 };

  it('moves money into "confirmed" only when marked received, and back out again', () => {
    const received = applyToSummary(base, 200_000, 'pending', 'received');
    expect(received).toEqual({ confirmedPaise: 300_000, pendingCount: 1, pendingPaise: 100_000, receivedCount: 2, rejectedCount: 0 });
    const back = applyToSummary(received, 200_000, 'received', 'pending');
    expect(back).toEqual(base);
    const rejected = applyToSummary(base, 200_000, 'pending', 'rejected');
    expect(rejected).toMatchObject({ confirmedPaise: 100_000, pendingCount: 1, rejectedCount: 1 });
    expect(applyToSummary(base, 5, 'pending', 'pending')).toBe(base);
  });

  it('changes a goal’s confirmed money the same way', () => {
    expect(applyToGoal(goal, 100_000, 'pending', 'received').confirmedPaise).toBe(1_300_000);
    expect(applyToGoal(goal, 100_000, 'received', 'rejected').confirmedPaise).toBe(1_100_000);
    expect(applyToGoal(goal, 100_000, 'pending', 'rejected').confirmedPaise).toBe(1_200_000);
    expect(applyToGoal({ ...goal, confirmedPaise: 0 }, 100_000, 'received', 'pending').confirmedPaise).toBe(0);
  });

  it('reads the summary answer, or null when it doesn’t look right', () => {
    expect(normalizeGiftSummary({ summary: base })).toEqual(base);
    expect(normalizeGiftSummary({ confirmedPaise: 1, pendingCount: 0, pendingPaise: 0, perGoal: [] })).toEqual({ ...base, confirmedPaise: 1, pendingCount: 0, pendingPaise: 0, receivedCount: 0 });
    expect(normalizeGiftSummary({ confirmedPaise: 'x' })).toBeNull();
  });
});

describe('Money gifts tab errors', () => {
  it('explains upi_missing for the switch and for removing the last way to pay', () => {
    expect(giftsAdminErrorMessage({ code: 'upi_missing' }, 409, 'toggle')).toMatch(/^Add your UPI ID or upload your UPI QR code first/);
    expect(giftsAdminErrorMessage({ code: 'upi_missing' }, 409, 'qr')).toMatch(/turn money gifts off first/);
  });

  it('offers Close or Hide when a goal with gifts can’t be deleted', () => {
    expect(giftsAdminErrorMessage({ code: 'has_pledges' }, 409, 'delete')).toMatch(/Close it .* hide it/);
  });

  it('maps the rest without raw server text', () => {
    expect(giftsAdminErrorMessage({ code: 'network_unavailable' }, 0, 'pledge')).toBe(WAKING_UP);
    expect(giftsAdminErrorMessage({ code: 'version_conflict' }, 409, 'update')).toMatch(/loaded the latest/);
    expect(giftsAdminErrorMessage({ code: 'limit_reached' }, 409, 'create')).toMatch(/50 goals/);
    expect(giftsAdminErrorMessage({ code: 'http_413' }, 413, 'qr')).toMatch(/2 MB/);
    expect(giftsAdminErrorMessage({ code: 'unsupported_media_type' }, 415, 'qr')).toMatch(/PNG, JPEG or WebP/);
    expect(giftsAdminErrorMessage({ code: 'pledge_withdrawn' }, 409, 'pledge')).toMatch(/withdrew/);
    expect(giftsAdminErrorMessage({ code: 'not_found' }, 404, 'pledge')).toMatch(/gift record/);
    expect(giftsAdminErrorMessage({ code: 'validation_failed', details: [{ path: 'upi/upiId' }] }, 400, 'upi')).toMatch(/UPI ID/);
    expect(giftsAdminErrorMessage({ code: 'validation_failed', details: [{ path: 'targetPaise' }] }, 400, 'create')).toMatch(/target/);
    expect(giftsAdminErrorMessage({ code: 'mystery' }, 500, 'goals')).toMatch(/our side/);
  });
});
