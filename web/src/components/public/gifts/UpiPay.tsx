'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { CopyButton } from '@/components/dashboard/CopyButton';
import { buildUpiUrl, upiNote } from '@/lib/gifts';
import { formatRupees } from '@/lib/money';
import { qrMatrix } from '@/lib/qr';
import type { PublicUpi } from '@/lib/types';
import styles from './gifts.module.css';

/** Phones and tablets (a finger, not a mouse): where a `upi://` link can open a UPI app. */
function subscribeCoarse(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia('(pointer: coarse)');
  query.addEventListener?.('change', listener);
  return () => query.removeEventListener?.('change', listener);
}

function useTouchDevice(): boolean {
  return useSyncExternalStore(
    subscribeCoarse,
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    () => false,
  );
}

/**
 * The pay step: the couple's own QR (or one drawn on this device with the amount filled in), their UPI ID with Copy,
 * and on phones "Open UPI app". Money goes from the guest's UPI app to the couple's; Risaina is never in between,
 * and nothing here can tell whether a payment happened.
 */
export function UpiPay({
  upi,
  couple,
  amountPaise,
  goalTitle,
}: {
  upi: PublicUpi;
  couple: string;
  amountPaise: number;
  goalTitle: string | null;
}) {
  const touch = useTouchDevice();
  const [uploadedFailed, setUploadedFailed] = useState(false);
  const amount = formatRupees(amountPaise);
  const payee = upi.payeeName || couple;
  const link = useMemo(
    () => buildUpiUrl({ upiId: upi.upiId, payeeName: payee, amountPaise, note: upiNote(couple, goalTitle) }),
    [upi.upiId, payee, amountPaise, couple, goalTitle],
  );
  const useUploaded = !!upi.qrUrl && !(uploadedFailed && link);
  const qr = useMemo(() => (link && !useUploaded ? qrMatrix(link) : null), [link, useUploaded]);

  return (
    <div className={styles.pay}>
      {useUploaded ? (
        <figure className={styles.qr}>
          {/* The couple's own QR picture, from a short-lived signed link: a plain <img>, no referrer. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={styles.qrPicture}
            src={upi.qrUrl!}
            alt={`${couple}’s UPI QR code`}
            referrerPolicy="no-referrer"
            onError={() => setUploadedFailed(true)}
          />
          <figcaption className={styles.qrCaption}>
            Scan with any UPI app, then enter <strong>{amount}</strong>.
          </figcaption>
        </figure>
      ) : qr ? (
        <figure className={styles.qr}>
          <svg
            className={styles.qrImage}
            viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
            shapeRendering="crispEdges"
            role="img"
            aria-label={`UPI QR code to pay ${amount} to ${payee}`}
          >
            <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#ffffff" />
            <path d={qr.path} fill="#1b111b" />
          </svg>
          <figcaption className={styles.qrCaption}>
            Scan with any UPI app (Google Pay, PhonePe, Paytm, BHIM…). {amount} is filled in; check it and the name
            before you pay.
          </figcaption>
        </figure>
      ) : (
        <p className={styles.note}>{couple} haven’t added a QR code. Use the UPI ID below in your UPI app.</p>
      )}

      {upi.upiId ? (
        <div className={styles.upiRow}>
          <p className={styles.upiId}>
            <span className={styles.upiLabel}>UPI ID</span>
            <span className={styles.upiValue}>{upi.upiId}</span>
          </p>
          <CopyButton text={upi.upiId} label="Copy UPI ID" copiedText="UPI ID copied" />
        </div>
      ) : null}

      {touch && link ? (
        <a className={`btn btn-primary ${styles.openApp}`} href={link}>
          Open UPI app
          <span className="visually-hidden"> to pay {amount} to {payee}</span>
        </a>
      ) : null}

      <p className={styles.straight}>
        Your payment goes straight to {couple}’s UPI. Risaina never handles the money.
      </p>
    </div>
  );
}
