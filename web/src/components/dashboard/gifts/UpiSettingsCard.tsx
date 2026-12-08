'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { removeUpiQr, saveUpiSettings } from '@/app/dashboard/gifts-actions';
import { buildUpiUrl, GIFT_LIMITS, upiNote } from '@/lib/gifts';
import { checkUpiForm, giftsAdminErrorMessage, tidyUpiId, upiIdProblem, upiPatchFrom, upiValues, type UpiFieldErrors, type UpiFormValues } from '@/lib/gifts-admin';
import { browserShrink, needsShrink, QR_TYPES } from '@/lib/image-resize';
import { qrMatrix } from '@/lib/qr';
import { readRsvpResponse, sendWithRetry } from '@/lib/rsvp';
import type { UpiSettings } from '@/lib/types';
import { usePendingAction } from '../usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

type QrPhase = 'idle' | 'shrinking' | 'uploading' | 'removing' | 'confirm-remove';

/**
 * Where guests send money: the couple's UPI ID and payee name, and their own QR picture (upload, replace, remove, with
 * a preview). Pictures over 2 MB, or HEIC and other types, are redrawn smaller in the browser first.
 */
export function UpiSettingsCard({
  celebrationId,
  slug,
  couple,
  upi,
  moneyOn,
  onChange,
  onStatus,
}: {
  celebrationId: string;
  slug: string;
  couple: string;
  upi: UpiSettings | null;
  moneyOn: boolean;
  onChange: (upi: UpiSettings) => void;
  onStatus: (text: string) => void;
}) {
  const id = useId();
  const [values, setValues] = useState<UpiFormValues>(() => upiValues(upi));
  const [errors, setErrors] = useState<UpiFieldErrors>({});
  const [formMessage, setFormMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [qrPhase, setQrPhase] = useState<QrPhase>('idle');
  const [qrMessage, setQrMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [showCheck, setShowCheck] = useState(false);
  const { pending, run } = usePendingAction();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  useEffect(() => {
    if (qrPhase === 'confirm-remove') removeRef.current?.focus();
  }, [qrPhase]);

  const hasQr = !!upi?.qrMediaId || !!localPreview;
  const previewSrc = localPreview ?? upi?.qrUrl ?? null;
  const savedUpiId = upi?.upiId ?? null;
  const checkLink = useMemo(
    () => (savedUpiId ? buildUpiUrl({ upiId: savedUpiId, payeeName: upi?.payeeName || couple, amountPaise: null, note: upiNote(couple) }) : null),
    [savedUpiId, upi?.payeeName, couple],
  );
  const checkQr = useMemo(() => (showCheck && checkLink ? qrMatrix(checkLink) : null), [showCheck, checkLink]);

  function set<K extends keyof UpiFormValues>(key: K, value: UpiFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setFormMessage(null);
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    setFormMessage(null);
    const checked = checkUpiForm(values);
    if (!checked.ok) {
      setErrors(checked.errors);
      document.getElementById(`${id}-${checked.errors.upiId ? 'upiId' : 'payeeName'}`)?.focus();
      return;
    }
    const patch = upiPatchFrom(checked.upi, upi);
    if (Object.keys(patch).length === 0) {
      setFormMessage({ kind: 'success', text: 'Already saved.' });
      return;
    }
    run(async () => {
      const res = await saveUpiSettings(celebrationId, patch);
      if (res.ok) {
        const next: UpiSettings = {
          upiId: res.data.upi?.upiId ?? checked.upi.upiId,
          payeeName: res.data.upi?.payeeName ?? checked.upi.payeeName,
          qrMediaId: res.data.upi?.qrMediaId ?? upi?.qrMediaId ?? null,
          qrUrl: res.data.upi?.qrUrl ?? upi?.qrUrl ?? null,
        };
        onChange(next);
        setValues(upiValues(next));
        setFormMessage({ kind: 'success', text: 'Saved.' });
        onStatus('Your UPI details are saved.');
      } else {
        setFormMessage({ kind: 'error', text: res.message });
      }
    });
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setQrMessage(null);
    setQrPhase(needsShrink(file) ? 'shrinking' : 'uploading');
    const shrunk = await browserShrink(file);
    if (!shrunk.ok) {
      setQrPhase('idle');
      setQrMessage({
        kind: 'error',
        text:
          shrunk.reason === 'unreadable'
            ? 'We couldn’t read that picture. Please choose a PNG or JPEG screenshot of your QR code.'
            : 'That picture is too big even after shrinking. Please try a screenshot of just the QR code.',
      });
      return;
    }
    setQrPhase('uploading');
    const res = await sendWithRetry(async () =>
      readRsvpResponse<{ upi: UpiSettings | null }>(
        await fetch(`/dashboard/${celebrationId}/gifts/upi-qr`, {
          method: 'POST',
          headers: { 'content-type': shrunk.type, accept: 'application/json' },
          body: shrunk.blob,
          credentials: 'same-origin',
          cache: 'no-store',
        }),
      ),
    );
    setQrPhase('idle');
    if (fileRef.current) fileRef.current.value = '';
    if (!res.ok) {
      if (res.status === 401) {
        router.push(`/signin?next=${encodeURIComponent(`/dashboard/${celebrationId}/gifts`)}`);
        return;
      }
      setQrMessage({ kind: 'error', text: giftsAdminErrorMessage(res.error, res.status, 'qr') });
      return;
    }
    const url = URL.createObjectURL(shrunk.blob);
    setLocalPreview(url);
    setPreviewFailed(false);
    const fromServer = res.data.upi;
    onChange({
      upiId: fromServer?.upiId ?? upi?.upiId ?? null,
      payeeName: fromServer?.payeeName ?? upi?.payeeName ?? null,
      qrMediaId: fromServer?.qrMediaId ?? upi?.qrMediaId ?? 'uploaded',
      qrUrl: fromServer?.qrUrl ?? null,
    });
    const text = shrunk.changed
      ? `Your QR code is saved. We made the picture smaller (${shrunk.width} × ${shrunk.height}) so it uploads quickly.`
      : 'Your QR code is saved.';
    setQrMessage({ kind: 'success', text });
    onStatus(text);
  }

  function remove() {
    setQrMessage(null);
    setQrPhase('removing');
    run(async () => {
      const res = await removeUpiQr(celebrationId, slug);
      setQrPhase('idle');
      if (!res.ok) {
        setQrMessage({ kind: 'error', text: res.message });
        return;
      }
      setLocalPreview(null);
      onChange({ upiId: upi?.upiId ?? null, payeeName: upi?.payeeName ?? null, qrMediaId: null, qrUrl: null });
      setQrMessage({ kind: 'success', text: 'Your QR code is removed.' });
      onStatus('Your QR code is removed.');
    });
  }

  const busyQr = qrPhase === 'shrinking' || qrPhase === 'uploading' || qrPhase === 'removing';
  const liveProblem = upiIdProblem(values.upiId);

  return (
    <section className="card stack-sm" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="card-title">
        Your UPI
      </h2>
      <p className="hint">
        Guests pay these details from their own UPI app, straight into your account. Risaina only shows them; it never
        handles, holds or sees the money.
      </p>

      <form className="form" onSubmit={save} noValidate aria-busy={pending}>
        <div className="field">
          <label className="label" htmlFor={`${id}-upiId`}>
            UPI ID
          </label>
          <input
            id={`${id}-upiId`}
            className="input"
            value={values.upiId}
            maxLength={330}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="email"
            placeholder="yourname@okaxis"
            onChange={(e) => set('upiId', e.target.value)}
            onBlur={() => {
              const problem = upiIdProblem(values.upiId);
              if (problem) setErrors((er) => ({ ...er, upiId: problem }));
              else if (values.upiId !== tidyUpiId(values.upiId)) setValues((v) => ({ ...v, upiId: tidyUpiId(v.upiId) }));
            }}
            aria-invalid={errors.upiId ? true : undefined}
            aria-describedby={`${id}-upiId-hint${errors.upiId ? ` ${id}-upiId-error` : ''}`}
          />
          <p className="hint" id={`${id}-upiId-hint`}>
            Find it in your UPI app’s profile, like yourname@okaxis or 98200xxxxx@ybl.{' '}
            {!errors.upiId && values.upiId.trim() && !liveProblem ? 'Looks right.' : null}
          </p>
          {errors.upiId ? (
            <p className="field-error" id={`${id}-upiId-error`}>
              {errors.upiId}
            </p>
          ) : null}
        </div>

        <div className="field">
          <label className="label" htmlFor={`${id}-payeeName`}>
            Name on the account <span className="optional">(optional)</span>
          </label>
          <input
            id={`${id}-payeeName`}
            className="input"
            value={values.payeeName}
            maxLength={GIFT_LIMITS.payeeName}
            autoComplete="off"
            placeholder={couple}
            onChange={(e) => set('payeeName', e.target.value)}
            aria-invalid={errors.payeeName ? true : undefined}
            aria-describedby={`${id}-payeeName-hint${errors.payeeName ? ` ${id}-payeeName-error` : ''}`}
          />
          <p className="hint" id={`${id}-payeeName-hint`}>
            Guests’ UPI apps show this name, so they know it’s you. Empty means “{couple}”.
          </p>
          {errors.payeeName ? (
            <p className="field-error" id={`${id}-payeeName-error`}>
              {errors.payeeName}
            </p>
          ) : null}
        </div>

        {formMessage ? (
          <div className={`alert ${formMessage.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={formMessage.kind === 'error' ? 'alert' : 'status'}>
            {formMessage.text}
          </div>
        ) : null}

        <div className={styles.guestActions}>
          <button type="submit" className="btn btn-primary btn-small" disabled={pending}>
            {pending && qrPhase === 'idle' ? <span className="spinner" aria-hidden="true" /> : null}
            Save UPI details
          </button>
          {checkLink ? (
            <button type="button" className="btn btn-ghost btn-small" aria-expanded={showCheck} aria-controls={`${id}-check`} onClick={() => setShowCheck((v) => !v)}>
              {showCheck ? 'Hide the check' : 'Check it with your phone'}
            </button>
          ) : null}
        </div>
        <div id={`${id}-check`} hidden={!showCheck}>
          {checkQr ? (
            <div className={styles.preview}>
              <svg
                className={styles.previewImage}
                style={{ height: 120 }}
                viewBox={`-4 -4 ${checkQr.size + 8} ${checkQr.size + 8}`}
                shapeRendering="crispEdges"
                role="img"
                aria-label="A test QR code for your UPI ID"
              >
                <rect x={-4} y={-4} width={checkQr.size + 8} height={checkQr.size + 8} fill="#ffffff" />
                <path d={checkQr.path} fill="#1b111b" />
              </svg>
              <p className="hint">
                Scan this with your own UPI app, but don’t pay: it should open the payment screen with your name. Guests
                without your QR picture get one like it, with their amount filled in.
              </p>
            </div>
          ) : null}
        </div>
      </form>

      <fieldset className="fieldset" aria-busy={busyQr}>
        <legend>Your UPI QR code</legend>
        <p className="hint">
          The QR from your UPI or bank app (a screenshot is fine). Guests see it on the gifts page. Without one, they get a QR
          drawn from your UPI ID.
        </p>
        <div className={styles.preview}>
          {previewSrc && !previewFailed ? (
            // A short-lived signed link to the couple's own picture (or the file just picked): a plain <img>.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.previewImage} style={{ height: 120 }} src={previewSrc} alt="Your UPI QR code" referrerPolicy="no-referrer" onError={() => setPreviewFailed(true)} />
          ) : (
            <div className={styles.previewEmpty} style={{ height: 120 }} aria-hidden="true">
              {hasQr ? 'QR saved' : 'No QR yet'}
            </div>
          )}
          <div className="stack-sm">
            <p className="hint" aria-live="polite">
              {qrPhase === 'shrinking'
                ? 'Making the picture smaller…'
                : qrPhase === 'uploading'
                  ? 'Uploading…'
                  : qrPhase === 'removing'
                    ? 'Removing…'
                    : hasQr
                      ? 'Your QR code is saved.'
                      : 'PNG, JPEG or WebP. Bigger pictures are made smaller first.'}
            </p>
            <div className={styles.guestActions}>
              <label className={`btn btn-secondary btn-small ${styles.fileButton}`} aria-disabled={busyQr || undefined}>
                {hasQr ? 'Replace QR code' : 'Upload your QR code'}
                <input
                  ref={fileRef}
                  type="file"
                  className="visually-hidden"
                  accept={`${QR_TYPES.join(',')},image/heic,image/heif`}
                  disabled={busyQr}
                  onChange={(e) => void onFile(e.target.files?.[0])}
                />
              </label>
              {hasQr && qrPhase !== 'confirm-remove' ? (
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setQrPhase('confirm-remove')} disabled={busyQr}>
                  Remove
                </button>
              ) : null}
            </div>
            {qrPhase === 'confirm-remove' ? (
              <div className={styles.guestActions} role="group" aria-label="Remove your QR code?">
                <span className="hint">
                  Remove your QR code?{' '}
                  {moneyOn && !savedUpiId ? 'Without it or a UPI ID, guests have nowhere to send money.' : 'Guests will see the one drawn from your UPI ID.'}
                </span>
                <button ref={removeRef} type="button" className="btn btn-danger btn-small" onClick={remove}>
                  Remove it
                </button>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setQrPhase('idle')}>
                  Keep it
                </button>
              </div>
            ) : null}
          </div>
        </div>
        {qrMessage ? (
          <div className={`alert ${qrMessage.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={qrMessage.kind === 'error' ? 'alert' : 'status'}>
            {qrMessage.text}
          </div>
        ) : null}
      </fieldset>
    </section>
  );
}
