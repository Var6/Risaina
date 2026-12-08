'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  createGoal,
  deleteGoal,
  getGiftSummary,
  listGoals,
  listPledges,
  reorderGoals,
  setMoneyGifts,
  setPledgeStatus,
  updateGoal,
} from '@/app/dashboard/gifts-actions';
import { GIFT_LIMITS, giftsPath } from '@/lib/gifts';
import {
  applyToGoal,
  applyToSummary,
  CHECK_FIRST,
  DECISION_LABELS,
  decisionQuestion,
  emptyGoalValues,
  GENERAL_FILTER,
  GOAL_STATUS_LABELS,
  type GoalBody,
  goalPatchFrom,
  goalProgressLine,
  goalValues,
  guestSeesLine,
  hasPayTarget,
  PLEDGE_ADMIN_LABELS,
  PLEDGE_FILTER_OPTIONS,
  type PledgeDecision,
  pledgeDecisions,
  pledgeGoalTitle,
  pledgeGuestLines,
} from '@/lib/gifts-admin';
import { formatRupees } from '@/lib/money';
import { applyOrder, moveId, sortItems } from '@/lib/registry-admin';
import { coupleNames } from '@/lib/share';
import { formatShortDate } from '@/lib/time';
import type { Celebration, GiftGoal, GiftSummary, GoalStatus, PledgeListItem, PledgePage, PledgeStatus, UpiSettings } from '@/lib/types';
import { dropImageClear, type OwnerMedia, picturesByOwner } from '@/lib/media-admin';
import { CopyButton } from '../CopyButton';
import type { PictureSlot } from '../photos/PictureUpload';
import { SLOW_TEXT, usePendingAction } from '../usePendingAction';
import { GoalForm } from './GoalForm';
import { UpiSettingsCard } from './UpiSettingsCard';
import styles from '@/app/dashboard/dashboard.module.css';

const fmt = (n: number) => n.toLocaleString('en-IN');

type GoalConfirm = { goalId: string; kind: 'delete' | 'has_pledges' } | null;

/**
 * Dashboard → Money gifts (stages 7–8): the switch, the couple's UPI, the totals, the goals and every gift guests
 * recorded. Guests pay the couple's UPI directly; the couple checks their UPI app or bank and marks each record
 * received or not. Nothing here says Risaina received or holds money.
 */
export function MoneyGiftsManager({
  celebration,
  initialGoals,
  initialSummary,
  initialPledges,
  pledgesError,
  siteUrl,
  initialPictures = null,
}: {
  celebration: Celebration;
  initialGoals: GiftGoal[];
  /** Null when the totals couldn't load. */
  initialSummary: GiftSummary | null;
  initialPledges: PledgePage;
  pledgesError: string | null;
  siteUrl: string;
  /** Stage 10: the goals' uploaded pictures; null on a server without uploads (the upload button stays hidden). */
  initialPictures?: OwnerMedia[] | null;
}) {
  const [pictures, setPictures] = useState<Record<string, OwnerMedia>>(() => picturesByOwner(initialPictures ?? []));

  function pictureSlot(goalId: string | null): PictureSlot | undefined {
    if (initialPictures === null) return undefined;
    return {
      celebrationId: celebration.id,
      slug: celebration.slug,
      album: 'goal',
      ownerRef: goalId,
      current: goalId ? (pictures[goalId] ?? null) : null,
      onChange: (media) => {
        if (!goalId) return;
        setPictures((all) => {
          const next = { ...all };
          if (media) next[goalId] = media;
          else delete next[goalId];
          return next;
        });
        // The upload replaced the goal's link on the server (and may have moved its version on): take the fresh copy,
        // so the open form's Save doesn't clash with it. The form ignores a change to the link alone.
        void listGoals(celebration.id).then((res) => {
          const fresh = res.ok ? res.data.find((g) => g.id === goalId) : undefined;
          if (fresh) setGoals((list) => list.map((g) => (g.id === goalId ? fresh : g)));
        });
      },
    };
  }

  const id = useId();
  const couple = coupleNames(celebration.partnerNames) || celebration.title;
  const published = celebration.status === 'published';
  const publicUrl = `${siteUrl.replace(/\/+$/, '')}${giftsPath(celebration.slug)}`;

  const [money, setMoney] = useState(celebration.gifts.money);
  const [upi, setUpi] = useState<UpiSettings | null>(celebration.upi ?? null);
  const [switchMessage, setSwitchMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [status, setStatus] = useState('');
  const [goals, setGoals] = useState<GiftGoal[]>(() => sortItems(initialGoals));
  const [summary, setSummary] = useState<GiftSummary | null>(initialSummary);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictBase, setConflictBase] = useState<GiftGoal | null>(null);
  const [goalConfirm, setGoalConfirm] = useState<GoalConfirm>(null);
  const [goalError, setGoalError] = useState<{ goalId: string; message: string } | null>(null);
  const [filterStatus, setFilterStatus] = useState<'' | PledgeStatus>('');
  const [filterGoal, setFilterGoal] = useState('');
  const [pledges, setPledges] = useState<PledgeListItem[]>(initialPledges.items);
  const [cursor, setCursor] = useState<string | null>(initialPledges.nextCursor);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(pledgesError);
  const [asking, setAsking] = useState<{ pledgeId: string; next: PledgeDecision } | null>(null);
  const [pledgeError, setPledgeError] = useState<{ pledgeId: string; message: string } | null>(null);
  const { pending, slow, run } = usePendingAction();
  const moveRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const askRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) askRef.current?.focus();
  }, [asking]);

  const canTurnOn = hasPayTarget(upi);

  // --- the switch -----------------------------------------------------------------------------------

  function toggleMoney(on: boolean) {
    const previous = money;
    setSwitchMessage(null);
    if (on && !canTurnOn) {
      setSwitchMessage({
        kind: 'error',
        text: 'Add your UPI ID or upload your UPI QR code first (just below), so guests know where to send money. Then turn money gifts on.',
      });
      return;
    }
    setMoney(on);
    run(async () => {
      const res = await setMoneyGifts(celebration.id, on);
      if (res.ok) {
        setMoney(res.data.gifts.money);
        const text = on
          ? published
            ? 'Money gifts are on. Your invitation now shows “Send a gift”.'
            : 'Money gifts are on. Guests see them once you publish your site.'
          : 'Money gifts are off. Guests can’t see the gifts page; everything recorded so far is kept.';
        setSwitchMessage({ kind: 'info', text });
        setStatus(text);
      } else {
        setMoney(previous);
        setSwitchMessage({ kind: 'error', text: res.message });
      }
    });
  }

  // --- goals ----------------------------------------------------------------------------------------

  function replaceGoal(updated: GiftGoal) {
    setGoals((list) => list.map((g) => (g.id === updated.id ? updated : g)));
  }

  function submitNew(body: GoalBody) {
    setFormError(null);
    run(async () => {
      const res = await createGoal(celebration.id, { ...body, status: 'active' });
      if (res.ok) {
        setGoals((list) => [...list, res.data]);
        setEditing(null);
        setStatus(`${res.data.title} was added.`);
      } else {
        setFormError(res.message);
      }
    });
  }

  function submitEdit(goal: GiftGoal, body: GoalBody) {
    setFormError(null);
    const base = conflictBase ?? goal;
    const patch = dropImageClear(goalPatchFrom({ ...body, status: base.status }, base), !!pictures[goal.id]);
    if (Object.keys(patch).length === 0) {
      setEditing(null);
      return;
    }
    run(async () => {
      const res = await updateGoal(celebration.id, goal.id, patch, base.version);
      if (res.ok) {
        replaceGoal(res.data);
        // A new picture link replaces an uploaded picture (the API deletes it).
        if (res.data.imageUrl && pictures[goal.id]) {
          setPictures((all) => {
            const next = { ...all };
            delete next[goal.id];
            return next;
          });
        }
        setEditing(null);
        setConflictBase(null);
        setStatus(`${res.data.title} was saved.`);
        return;
      }
      if (res.code === 'version_conflict' && res.latest) {
        replaceGoal(res.latest);
        setConflictBase(res.latest);
      }
      if (res.code === 'not_found') {
        setGoals((list) => list.filter((g) => g.id !== goal.id));
        setEditing(null);
        setStatus(res.message);
        return;
      }
      setFormError(res.message);
    });
  }

  function setGoalStatus(goal: GiftGoal, next: GoalStatus) {
    setGoalError(null);
    run(async () => {
      const res = await updateGoal(celebration.id, goal.id, { status: next }, goal.version);
      if (res.ok) {
        replaceGoal(res.data);
        setGoalConfirm(null);
        setStatus(
          next === 'closed'
            ? `${goal.title} is closed. Guests still see it, marked “Closed”, but can’t choose it.`
            : next === 'hidden'
              ? `${goal.title} is hidden from guests.`
              : `${goal.title} is open to guests again.`,
        );
        return;
      }
      if (res.code === 'version_conflict' && res.latest) replaceGoal(res.latest);
      if (res.code === 'not_found') setGoals((list) => list.filter((g) => g.id !== goal.id));
      setGoalError({ goalId: goal.id, message: res.message });
    });
  }

  function removeGoal(goal: GiftGoal) {
    setGoalError(null);
    run(async () => {
      const res = await deleteGoal(celebration.id, goal.id);
      if (res.ok) {
        setGoals((list) => list.filter((g) => g.id !== goal.id));
        setGoalConfirm(null);
        setStatus(`${goal.title} was deleted.`);
        return;
      }
      if (res.code === 'has_pledges') {
        // Money history is never deleted: offer closing or hiding instead.
        setGoalConfirm({ goalId: goal.id, kind: 'has_pledges' });
        return;
      }
      setGoalConfirm(null);
      setGoalError({ goalId: goal.id, message: res.message });
    });
  }

  function move(goal: GiftGoal, direction: -1 | 1) {
    const before = goals;
    const ids = moveId(
      before.map((g) => g.id),
      goal.id,
      direction,
    );
    if (!ids || pending) return;
    setGoalError(null);
    setGoals(applyOrder(before, ids));
    setStatus(`${goal.title} moved ${direction < 0 ? 'up' : 'down'}: ${ids.indexOf(goal.id) + 1} of ${ids.length}.`);
    requestAnimationFrame(() => {
      const pressed = moveRefs.current[`${goal.id}:${direction}`];
      if (pressed?.disabled) moveRefs.current[`${goal.id}:${-direction}`]?.focus();
    });
    run(async () => {
      const res = await reorderGoals(celebration.id, ids);
      if (!res.ok) {
        setGoals(before);
        setGoalError({ goalId: goal.id, message: res.message });
      } else if (res.data) {
        setGoals(sortItems(res.data));
      }
    });
  }

  // --- pledges --------------------------------------------------------------------------------------

  async function loadPledges(next: { status: '' | PledgeStatus; goalId: string }, after: string | null) {
    setListLoading(true);
    setListError(null);
    const res = await listPledges(celebration.id, { status: next.status || null, goalId: next.goalId || null, cursor: after });
    setListLoading(false);
    if (!res.ok) {
      setListError(res.message);
      return;
    }
    setPledges((list) => (after ? [...list, ...res.data.items.filter((n) => !list.some((x) => x.pledge.id === n.pledge.id))] : res.data.items));
    setCursor(res.data.nextCursor);
  }

  function changeFilter(next: { status: '' | PledgeStatus; goalId: string }) {
    setFilterStatus(next.status);
    setFilterGoal(next.goalId);
    setAsking(null);
    void loadPledges(next, null);
  }

  function decide(entry: PledgeListItem, next: PledgeDecision) {
    setPledgeError(null);
    const from = entry.pledge.status;
    run(async () => {
      const res = await setPledgeStatus(celebration.id, entry.pledge.id, next, entry.pledge.version);
      setAsking(null);
      if (!res.ok) {
        setPledgeError({ pledgeId: entry.pledge.id, message: res.message });
        void loadPledges({ status: filterStatus, goalId: filterGoal }, null);
        return;
      }
      const amount = entry.pledge.amountPaise;
      setPledges((list) =>
        list.map((x) => (x.pledge.id === entry.pledge.id ? { ...x, pledge: { ...x.pledge, ...(res.data ?? {}), status: next } } : x)),
      );
      setSummary((s) => (s ? applyToSummary(s, amount, from, next) : s));
      if (entry.pledge.goalId) setGoals((list) => list.map((g) => (g.id === entry.pledge.goalId ? applyToGoal(g, amount, from, next) : g)));
      const who = entry.guest?.name ?? 'the guest';
      setStatus(
        next === 'received'
          ? `Marked received: ${formatRupees(amount)} from ${who}.`
          : next === 'rejected'
            ? `Marked not received: ${formatRupees(amount)} from ${who}.`
            : `Back to waiting: ${formatRupees(amount)} from ${who}.`,
      );
      // The server's totals are the truth; refresh them quietly.
      const fresh = await getGiftSummary(celebration.id);
      if (fresh.ok && fresh.data) setSummary(fresh.data);
    });
  }

  const goalById = new Map(goals.map((g) => [g.id, g]));

  return (
    <div className="stack">
      <p className="visually-hidden" aria-live="polite">
        {status}
      </p>

      <section className="card stack-sm" aria-labelledby={`${id}-switch`}>
        <h2 id={`${id}-switch`} className="card-title">
          Money gifts
        </h2>
        <label className="check">
          <input type="checkbox" checked={money} disabled={pending} onChange={(e) => toggleMoney(e.target.checked)} aria-describedby={`${id}-switch-hint`} />
          <span className="check-text">
            <strong>Let guests send money gifts by UPI</strong>
            <span className="hint" id={`${id}-switch-hint`}>
              Guests see a “Send a gift” page with your UPI QR code and ID. They pay you straight from their own UPI app:
              Risaina never handles, holds or sees the money. Each guest then records their gift here, and it waits until
              you check your UPI app or bank statement and mark it received. Other guests never see who gave or how much.
            </span>
          </span>
        </label>
        {!money && !canTurnOn ? <p className="hint">To turn this on, first add your UPI ID or QR code below.</p> : null}
        {money && !canTurnOn ? (
          <div className="alert alert-warning" role="status">
            Money gifts are on, but guests can’t send anything until you add your UPI ID or QR code below.
          </div>
        ) : null}
        {switchMessage ? (
          <div className={`alert ${switchMessage.kind === 'error' ? 'alert-error' : 'alert-success'}`} role={switchMessage.kind === 'error' ? 'alert' : 'status'}>
            {switchMessage.text}
          </div>
        ) : (
          <p className="hint">
            {money
              ? published
                ? 'On: your invitation shows “Send a gift”.'
                : 'On, but your site is a draft. Guests see the gifts page once you publish.'
              : 'Off: guests don’t see a gifts page. Anything recorded so far is kept.'}
          </p>
        )}
        {money && published ? (
          <div className={styles.guestActions}>
            <span className={styles.freshUrl}>{publicUrl}</span>
            <CopyButton text={publicUrl} />
          </div>
        ) : null}
      </section>

      <UpiSettingsCard
        celebrationId={celebration.id}
        slug={celebration.slug}
        couple={couple}
        upi={upi}
        moneyOn={money}
        onChange={(next) => {
          setUpi(next);
          if (switchMessage?.kind === 'error' && hasPayTarget(next)) setSwitchMessage(null);
        }}
        onStatus={setStatus}
      />

      <section className="card stack-sm" aria-labelledby={`${id}-summary`}>
        <h2 id={`${id}-summary`} className="card-title">
          At a glance
        </h2>
        {summary ? (
        <dl className={styles.statNumbers} style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(150px, 100%), 1fr))' }}>
          <div>
            <dt>confirmed by you</dt>
            <dd>{formatRupees(summary.confirmedPaise)}</dd>
          </div>
          <div>
            <dt>{summary.pendingCount === 1 ? 'gift waiting for you to check' : 'gifts waiting for you to check'}</dt>
            <dd>{fmt(summary.pendingCount)}</dd>
          </div>
          <div>
            <dt>waiting, in total</dt>
            <dd>{formatRupees(summary.pendingPaise)}</dd>
          </div>
          <div>
            <dt>marked not received</dt>
            <dd>{fmt(summary.rejectedCount)}</dd>
          </div>
        </dl>
        ) : (
          <p className="hint" role="status">
            We couldn’t load the totals just now. Reload the page to try again.
          </p>
        )}
        <p className="hint">
          “Confirmed” is what you’ve marked received after checking your UPI app or bank. Waiting gifts are guests’ own
          records and may not have reached you yet.
        </p>
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-goals`}>
        <div className="row-between">
          <h2 id={`${id}-goals`} className="card-title">
            Goals
          </h2>
          {editing !== 'new' && goals.length < GIFT_LIMITS.goals ? (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                setEditing('new');
                setFormError(null);
                setConflictBase(null);
                setGoalConfirm(null);
              }}
            >
              Add a goal
            </button>
          ) : null}
        </div>
        <p className="hint">
          Optional: things guests can give towards, like a honeymoon or a first home. Guests can always send a general gift
          too.
        </p>

        {editing === 'new' ? (
          <div className={styles.guest}>
            <h3 className={styles.guestName}>New goal</h3>
            <GoalForm
              initial={emptyGoalValues()}
              submitLabel="Add goal"
              pending={pending}
              error={formError}
              onSubmit={submitNew}
              onCancel={() => setEditing(null)}
              picture={pictureSlot(null)}
            />
          </div>
        ) : null}

        {goals.length === 0 && editing !== 'new' ? (
          <p className="muted" style={{ textAlign: 'center', padding: '12px 8px', margin: 0 }}>
            No goals yet. Guests will see a general gift only.
          </p>
        ) : (
          <ul className={styles.guests} aria-busy={pending}>
            {goals.map((goal, index) => {
              const confirm = goalConfirm?.goalId === goal.id ? goalConfirm : null;
              return (
                <li key={goal.id} className={styles.guest}>
                  {editing === goal.id ? (
                    <>
                      <h3 className={styles.guestName}>Edit {goal.title}</h3>
                      <GoalForm
                        initial={goalValues(conflictBase ?? goal)}
                        submitLabel="Save goal"
                        pending={pending}
                        error={formError}
                        onSubmit={(body) => submitEdit(goal, body)}
                        onCancel={() => {
                          setEditing(null);
                          setConflictBase(null);
                        }}
                        picture={pictureSlot(goal.id)}
                      />
                    </>
                  ) : (
                    <>
                      <div className={styles.regTitleRow}>
                        <h3 className={styles.guestName}>{goal.title}</h3>
                        {goal.status !== 'active' ? <span className={`badge ${styles.hiddenBadge}`}>{GOAL_STATUS_LABELS[goal.status]}</span> : null}
                      </div>
                      <p className={styles.guestMeta}>{goalProgressLine(goal)}</p>
                      <p className={styles.guestMeta}>
                        {goal.status === 'hidden' ? 'Hidden: guests don’t see this goal.' : guestSeesLine(goal)}
                        {goal.status === 'closed' ? ' Marked “Closed”; guests can’t choose it.' : null}
                      </p>

                      {goalError?.goalId === goal.id ? (
                        <div className="alert alert-error" role="alert">
                          {goalError.message}
                        </div>
                      ) : null}

                      {confirm?.kind === 'has_pledges' ? (
                        <div className="alert alert-warning" role="alert">
                          <p>
                            Guests have recorded gifts for {goal.title}, so it can’t be deleted: the record of who gave stays
                            with you. Close it to stop new gifts (guests still see it, marked “Closed”), or hide it from
                            guests altogether.
                          </p>
                          <div className={styles.guestActions}>
                            {goal.status !== 'closed' ? (
                              <button type="button" className="btn btn-secondary btn-small" onClick={() => setGoalStatus(goal, 'closed')} disabled={pending}>
                                Close it
                              </button>
                            ) : null}
                            {goal.status !== 'hidden' ? (
                              <button type="button" className="btn btn-secondary btn-small" onClick={() => setGoalStatus(goal, 'hidden')} disabled={pending}>
                                Hide it
                              </button>
                            ) : null}
                            <button type="button" className="btn btn-ghost btn-small" onClick={() => setGoalConfirm(null)}>
                              Leave it as it is
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className={styles.guestActions}>
                          {confirm?.kind === 'delete' ? (
                            <>
                              <span className="hint">Delete {goal.title}?</span>
                              <button type="button" className="btn btn-danger btn-small" onClick={() => removeGoal(goal)} disabled={pending}>
                                Delete
                              </button>
                              <button type="button" className="btn btn-ghost btn-small" onClick={() => setGoalConfirm(null)}>
                                Keep
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                ref={(el) => {
                                  moveRefs.current[`${goal.id}:-1`] = el;
                                }}
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => move(goal, -1)}
                                disabled={index === 0}
                                aria-label={`Move ${goal.title} up`}
                              >
                                ↑
                              </button>
                              <button
                                ref={(el) => {
                                  moveRefs.current[`${goal.id}:1`] = el;
                                }}
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => move(goal, 1)}
                                disabled={index === goals.length - 1}
                                aria-label={`Move ${goal.title} down`}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => {
                                  setEditing(goal.id);
                                  setFormError(null);
                                  setConflictBase(null);
                                  setGoalConfirm(null);
                                }}
                                disabled={pending}
                              >
                                Edit<span className="visually-hidden"> {goal.title}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => setGoalStatus(goal, goal.status === 'closed' ? 'active' : 'closed')}
                                disabled={pending}
                              >
                                {goal.status === 'closed' ? 'Reopen' : 'Close'}
                                <span className="visually-hidden"> {goal.title}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => setGoalStatus(goal, goal.status === 'hidden' ? 'active' : 'hidden')}
                                disabled={pending}
                              >
                                {goal.status === 'hidden' ? 'Show to guests' : 'Hide'}
                                <span className="visually-hidden"> {goal.title}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-small"
                                onClick={() => setGoalConfirm({ goalId: goal.id, kind: 'delete' })}
                                disabled={pending}
                              >
                                Delete<span className="visually-hidden"> {goal.title}</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card stack-sm" aria-labelledby={`${id}-pledges`}>
        <div className="row-between">
          <h2 id={`${id}-pledges`} className="card-title">
            Gifts guests recorded
          </h2>
          <a className="btn btn-secondary btn-small" href={`/dashboard/${celebration.id}/gifts/export.csv`}>
            Export CSV<span className="visually-hidden"> (downloads a spreadsheet of every recorded gift)</span>
          </a>
        </div>
        <p className="hint">
          A guest records a gift after paying your UPI. A record isn’t proof that money arrived, so check your UPI app or
          bank statement before marking it received.
        </p>

        <div className={styles.filters}>
          <div className="field">
            <label className="label" htmlFor={`${id}-fstatus`}>
              Show
            </label>
            <select
              id={`${id}-fstatus`}
              className="select"
              value={filterStatus}
              onChange={(e) => changeFilter({ status: e.target.value as '' | PledgeStatus, goalId: filterGoal })}
            >
              {PLEDGE_FILTER_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor={`${id}-fgoal`}>
              For
            </label>
            <select id={`${id}-fgoal`} className="select" value={filterGoal} onChange={(e) => changeFilter({ status: filterStatus, goalId: e.target.value })}>
              <option value="">Every goal</option>
              <option value={GENERAL_FILTER}>General gift</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {listError ? (
          <div className="alert alert-error" role="alert">
            <p>{listError}</p>
            <p>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => void loadPledges({ status: filterStatus, goalId: filterGoal }, null)}>
                Try again
              </button>
            </p>
          </div>
        ) : null}

        {listLoading && pledges.length === 0 ? (
          <p className="hint" role="status">
            Loading…
          </p>
        ) : pledges.length === 0 && !listError ? (
          <p className="muted" style={{ textAlign: 'center', padding: '12px 8px', margin: 0 }}>
            {filterStatus || filterGoal ? 'Nothing matches these filters.' : 'No gifts recorded yet.'}
          </p>
        ) : (
          <ul className={styles.reservations} aria-busy={listLoading || pending}>
            {pledges.map((entry) => {
              const p = entry.pledge;
              const { name, contact } = pledgeGuestLines(entry.guest);
              const goalTitle = entry.goal?.title ?? (p.goalId ? (goalById.get(p.goalId)?.title ?? null) : null);
              const question = asking?.pledgeId === p.id ? asking : null;
              return (
                <li key={p.id} className={styles.reservation}>
                  <div className={styles.pledgeHead}>
                    <p className={styles.amountBig}>{formatRupees(p.amountPaise)}</p>
                    <span className={p.status === 'pending' ? styles.statusPending : p.status === 'received' ? styles.statusReceived : styles.statusMuted}>
                      {PLEDGE_ADMIN_LABELS[p.status]}
                    </span>
                  </div>
                  <p>
                    <strong>{name}</strong> · {goalTitle ?? pledgeGoalTitle(entry)}
                  </p>
                  {contact ? <p className={styles.guestMeta}>{contact}</p> : null}
                  <p className={styles.guestMeta}>
                    {[
                      p.createdAt ? `Recorded ${formatShortDate(p.createdAt, celebration.timeZone)}` : null,
                      p.via === 'personal' ? 'from their personal link' : 'from the public page',
                      p.guestReference ? `UPI reference: ${p.guestReference}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {p.message ? <p className={styles.quote}>{p.message}</p> : null}

                  {pledgeError?.pledgeId === p.id ? (
                    <div className="alert alert-error" role="alert">
                      {pledgeError.message}
                    </div>
                  ) : null}

                  {question ? (
                    <div className={styles.confirmBox} role="group" aria-label={`${DECISION_LABELS[question.next]}: ${formatRupees(p.amountPaise)} from ${name}`}>
                      <p>
                        <strong>{CHECK_FIRST}</strong>
                      </p>
                      <p>{decisionQuestion(question.next, p.amountPaise, entry.guest?.name ?? 'this guest')}</p>
                      <div className={styles.guestActions}>
                        <button
                          ref={askRef}
                          type="button"
                          className={`btn btn-small ${question.next === 'rejected' ? 'btn-danger' : 'btn-primary'}`}
                          onClick={() => decide(entry, question.next)}
                          disabled={pending}
                        >
                          {pending ? <span className="spinner" aria-hidden="true" /> : null}
                          {question.next === 'received' ? 'Yes, it reached me' : question.next === 'rejected' ? 'Yes, mark not received' : 'Yes, back to waiting'}
                        </button>
                        <button type="button" className="btn btn-ghost btn-small" onClick={() => setAsking(null)} disabled={pending}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : pledgeDecisions(p.status).length > 0 ? (
                    <div className={styles.guestActions}>
                      {pledgeDecisions(p.status).map((next) => (
                        <button
                          key={next}
                          type="button"
                          className={`btn btn-small ${next === 'received' ? 'btn-secondary' : 'btn-ghost'}`}
                          onClick={() => {
                            setPledgeError(null);
                            setAsking({ pledgeId: p.id, next });
                          }}
                          disabled={pending}
                        >
                          {DECISION_LABELS[next]}
                          <span className="visually-hidden">
                            : {formatRupees(p.amountPaise)} from {name}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {cursor ? (
          <div>
            <button type="button" className="btn btn-secondary btn-small" disabled={listLoading} onClick={() => void loadPledges({ status: filterStatus, goalId: filterGoal }, cursor)}>
              {listLoading ? 'Loading…' : 'Show more'}
            </button>
          </div>
        ) : null}
        {slow ? (
          <p className="hint" role="status">
            {SLOW_TEXT}
          </p>
        ) : null}
      </section>
    </div>
  );
}
