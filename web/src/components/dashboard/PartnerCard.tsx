'use client';

import { useState } from 'react';
import { cancelPartnerInvite, createPartnerInvite } from '@/app/dashboard/actions';
import { inviteShareText, joinUrl } from '@/lib/join';
import type { CreatedInvitation, CurrentInvitation } from '@/lib/types';
import { LocalTime } from '../LocalTime';
import { ShareButtons } from './ShareButtons';
import { SLOW_TEXT, usePendingAction } from './usePendingAction';
import styles from '@/app/dashboard/dashboard.module.css';

export interface PartnerCardProps {
  /** The partner's display name when paired. */
  partnerName: string | null;
  /** The open invite (never with its code: the API shows a code only once). */
  invitation: CurrentInvitation | null;
  /** My own first name, for the message that goes with the link. */
  myName: string | null;
  siteUrl: string;
  /** Set when the partner details couldn't be loaded (the API may be asleep). */
  loadError?: string | null;
  headingLevel?: 'h2' | 'h3';
}

/**
 * Partner pairing on the website (stage 2). It reuses the app's own couple pairing: one open invite at a time,
 * single use, 24 hours. There is deliberately no unlink here: unlinking deletes a couple's chat data in the app.
 */
export function PartnerCard({ partnerName, invitation, myName, siteUrl, loadError, headingLevel = 'h2' }: PartnerCardProps) {
  const { pending, slow, run } = usePendingAction();
  const [fresh, setFresh] = useState<CreatedInvitation | null>(null);
  const [cancelledId, setCancelledId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'create' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const Heading = headingLevel;

  const open = fresh ?? (invitation && invitation.id !== cancelledId ? invitation : null);

  function create() {
    setError(null);
    setNotice(null);
    setBusy('create');
    run(async () => {
      const res = await createPartnerInvite();
      if (res.ok) {
        setFresh(res.data);
        setCancelledId(null);
      } else setError(res.message);
      setBusy(null);
    });
  }

  function cancel(id: string) {
    setError(null);
    setNotice(null);
    setBusy('cancel');
    run(async () => {
      const res = await cancelPartnerInvite(id);
      if (res.ok) {
        setFresh(null);
        setCancelledId(id);
        setNotice('Invite cancelled. The old link no longer works.');
      } else setError(res.message);
      setBusy(null);
    });
  }

  const title = (
    <Heading id="partner-title" className="card-title">
      Your partner
    </Heading>
  );

  if (loadError) {
    return (
      <section className="card stack-sm" aria-labelledby="partner-title">
        {title}
        <div className="alert alert-error" role="alert">
          {loadError}
        </div>
      </section>
    );
  }

  if (partnerName) {
    return (
      <section className="card stack-sm" aria-labelledby="partner-title">
        {title}
        <p>
          <strong>{partnerName}</strong> can manage your wedding sites with you.
        </p>
        <p className="hint">To unlink, use Settings in the Risaina app.</p>
      </section>
    );
  }

  const url = fresh ? joinUrl(siteUrl, fresh.code) : null;

  return (
    <section className="card stack-sm" aria-labelledby="partner-title" aria-busy={pending}>
      {title}

      {fresh && url ? (
        <>
          <p>Send this link to your partner. When they open it and accept, you’ll plan together.</p>
          <div className={styles.linkBox}>
            <span className={styles.linkText}>{url.replace(/^https?:\/\//, '')}</span>
          </div>
          <ShareButtons
            url={url}
            text={inviteShareText(myName, url)}
            title="Plan our wedding together on Risaina"
            copyLabel="Copy invite link"
          />
          <p className="hint">
            Works once. Expires <LocalTime iso={fresh.expiresAt} />. Copy it now: for your privacy we can’t show it
            again.
          </p>
        </>
      ) : open ? (
        <>
          <p>
            <span className="badge">Invite sent</span> <span className="hint">· expires <LocalTime iso={open.expiresAt} /></span>
          </p>
          <p className="hint">
            For your privacy the link is shown only once. If you didn’t send it, make a new one: the old link stops
            working.
          </p>
        </>
      ) : (
        <p className="hint">
          Invite your partner with a private link, so you can edit and publish your wedding sites together. If you’re
          already paired in the Risaina app, you’re all set: your partner sees your sites with their own account.
        </p>
      )}

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      ) : null}

      <div className="row">
        {fresh ? null : (
          <button type="button" className={open ? 'btn btn-secondary' : 'btn btn-primary'} onClick={create} disabled={pending}>
            {busy === 'create' ? <span className="spinner" aria-hidden="true" /> : null}
            {busy === 'create' ? 'Making a link…' : open ? 'Make a new link' : 'Invite your partner'}
          </button>
        )}
        {open ? (
          <button type="button" className="btn btn-ghost" onClick={() => cancel(open.id)} disabled={pending}>
            {busy === 'cancel' ? <span className="spinner" aria-hidden="true" /> : null}
            {busy === 'cancel' ? 'Cancelling…' : 'Cancel invite'}
          </button>
        ) : null}
      </div>
      {slow ? (
        <p className="hint" role="status">
          {SLOW_TEXT}
        </p>
      ) : null}
    </section>
  );
}
