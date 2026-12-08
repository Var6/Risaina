'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSlowFlag } from '@/components/useSlowFlag';
import {
  buildPledgeBody,
  canPick,
  checkChoice,
  checkRecord,
  createPledgeTokenStore,
  emptyPledgeValues,
  GENERAL_GIFT,
  GENERAL_GOAL,
  GIFT_LIMITS,
  giftsErrorMessage,
  normalizeMyPledges,
  normalizePublicGifts,
  parseStoredPledges,
  PLEDGE_SLOW_TEXT,
  pledgeErrorOrder,
  pledgeFrom,
  pledgeKey,
  pledgeLine,
  pledgeStatusLabel,
  type PledgeErrors,
  type PledgeFormValues,
  QUICK_AMOUNTS_PAISE,
} from '@/lib/gifts';
import type { InvitationMoneyView } from '@/lib/invitation';
import { formatRupees } from '@/lib/money';
import { browserSessionStorage, createPersonalStore, keepKeyAfter, MINE_MAX_TOKENS, newIdempotencyKey, parsePersonal, personalKey } from '@/lib/registry';
import {
  browserStorage,
  createTokenStore,
  getJson,
  postJson,
  RSVP_LIMITS,
  RSVP_SLOW_MS,
  RSVP_TOKEN_PATTERN,
  type RsvpSendResult,
  sendWithRetry,
  tokenKey,
} from '@/lib/rsvp';
import type { PledgeResult, PublicGifts, PublicGoal, PublicPledge } from '@/lib/types';
import registry from '../registry/registry.module.css';
import { notifyStoredValues, useHydrated, useStoredValue } from '../registry/useStoredValue';
import { GoalProgressBar } from './GoalProgressBar';
import styles from './gifts.module.css';
import { UpiPay } from './UpiPay';

/**
 * Money gifts (stages 7–8), placed by the template on /{slug}/gifts. The page around it stays ISR; the couple's UPI
 * details and goals load live from the website's route handler. Steps: choose a goal or a general gift and an
 * amount → pay the couple's UPI in your own app → tell the couple ("I've sent it") → thank you.
 *
 * Risaina never handles the money and can't see whether a payment happened, so nothing here says it did: a pledge
 * waits for the couple to confirm it. Other guests see only confirmed progress, never names or amounts (D6).
 * Colours and fonts follow the template through the registry section's CSS variables.
 */

const pledgeTokens = createPledgeTokenStore(browserStorage);
const personalStore = createPersonalStore(browserSessionStorage);
const responseTokens = createTokenStore(browserStorage);

type Step = 'choose' | 'pay' | 'record' | 'done';
type Live = { phase: 'loading' | 'ready' | 'error'; data: PublicGifts | null; error: string | null };
type Who = Pick<PledgeFormValues, 'name' | 'phone' | 'email'>;

const STEP_NUMBER: Record<Exclude<Step, 'done'>, number> = { choose: 1, pay: 2, record: 3 };

export function MoneyGiftsSection({ gifts }: { gifts: InvitationMoneyView }) {
  const id = useId();
  const slug = gifts.slug;
  const couple = gifts.coupleLine || 'the couple';
  const Couple = `${couple[0].toUpperCase()}${couple.slice(1)}`;
  const hydrated = useHydrated();

  const [live, setLive] = useState<Live>({ phase: 'loading', data: null, error: null });
  const [step, setStep] = useState<Step>('choose');
  const [values, setValues] = useState<PledgeFormValues>(() => emptyPledgeValues());
  const [amountPaise, setAmountPaise] = useState<number | null>(null);
  const [errors, setErrors] = useState<PledgeErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // One key per gift being recorded, kept for the single retry and after a failure where the pledge may exist.
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [done, setDone] = useState<PublicPledge | null>(null);
  const [who, setWho] = useState<Who>({ name: '', phone: '', email: '' });
  const [mine, setMine] = useState<PublicPledge[]>([]);
  const [mineNonce, setMineNonce] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<{ pledgeId: string; message: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const slow = useSlowFlag(pending, RSVP_SLOW_MS);
  const loadingSlow = useSlowFlag(live.phase === 'loading', RSVP_SLOW_MS);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const movedRef = useRef(false);

  const personalRaw = useStoredValue(browserSessionStorage, gifts.preview ? null : personalKey(slug));
  const responseToken = useStoredValue(browserStorage, gifts.preview ? null : tokenKey(slug));
  const pledgeRaw = useStoredValue(browserStorage, gifts.preview ? null : pledgeKey(slug));
  const personal = useMemo(() => parsePersonal(personalRaw), [personalRaw]);
  const stored = useMemo(() => parseStoredPledges(pledgeRaw), [pledgeRaw]);
  const validResponseToken = responseToken && RSVP_TOKEN_PATTERN.test(responseToken) ? responseToken : null;

  const announce = useCallback((text: string) => {
    setAnnouncement('');
    requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  const fetchLive = useCallback(() => sendWithRetry(() => getJson<unknown>(`/api/gifts/goals?slug=${encodeURIComponent(slug)}`)), [slug]);

  const refreshLive = useCallback(async () => {
    setLive((l) => (l.phase === 'ready' ? l : { phase: 'loading', data: null, error: null }));
    const res = await fetchLive();
    if (res.ok) setLive({ phase: 'ready', data: normalizePublicGifts(res.data), error: null });
    else setLive((l) => ({ phase: l.data ? 'ready' : 'error', data: l.data, error: giftsErrorMessage(res.error, res.status, 'list', { couple }) }));
  }, [fetchLive, couple]);

  useEffect(() => {
    if (gifts.preview) return;
    let cancelled = false;
    fetchLive().then((res) => {
      if (cancelled) return;
      if (res.ok) setLive({ phase: 'ready', data: normalizePublicGifts(res.data), error: null });
      else setLive({ phase: 'error', data: null, error: giftsErrorMessage(res.error, res.status, 'list', { couple }) });
    });
    return () => {
      cancelled = true;
    };
  }, [fetchLive, gifts.preview, couple]);

  // "Your gifts": by the manage tokens kept here, and every pledge of the personal or RSVP guest.
  const mineKey = JSON.stringify([personal?.token ?? null, validResponseToken, stored.map((s) => s.token), mineNonce]);
  useEffect(() => {
    if (!hydrated || gifts.preview) return;
    const [token, rt, manageTokens] = JSON.parse(mineKey) as [string | null, string | null, string[]];
    if (!token && !rt && manageTokens.length === 0) return;
    let cancelled = false;
    const body: Record<string, unknown> = { slug };
    const asked = manageTokens.slice(-MINE_MAX_TOKENS);
    if (asked.length > 0) body.manageTokens = asked;
    if (token) body.token = token;
    else if (rt) body.responseToken = rt;
    sendWithRetry(() => postJson<unknown>('/api/gifts/mine', body)).then((res) => {
      if (cancelled) return;
      if (res.ok) setMine(normalizeMyPledges(res.data));
      else if (res.status === 404 && token) {
        // The personal link was replaced or removed: carry on as a guest of the public page.
        personalStore.clear(slug);
        notifyStoredValues();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hydrated, mineKey, slug, gifts.preview]);

  // Each new step takes focus at its heading, so keyboard and screen reader users start at the top of it.
  useEffect(() => {
    if (!movedRef.current) return;
    headingRef.current?.focus();
  }, [step]);

  function go(next: Step) {
    movedRef.current = true;
    setFailure(null);
    setStep(next);
  }

  function set<K extends keyof PledgeFormValues>(key: K, value: PledgeFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    const keys: string[] =
      key === 'phone' || key === 'email' ? ['contact', key] : key === 'amountChoice' || key === 'customAmount' ? ['amount'] : key === 'goalId' ? ['goal'] : [key];
    setErrors((e) => {
      if (!keys.some((k) => e[k])) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  }

  function showErrors(next: PledgeErrors) {
    setErrors(next);
    requestAnimationFrame(() => summaryRef.current?.focus());
  }

  const data = live.data;
  const goals = data?.goals ?? [];
  const chosenGoal = values.goalId === GENERAL_GOAL ? null : (goals.find((g) => g.id === values.goalId) ?? null);
  const goalTitle = chosenGoal?.title ?? null;

  function toPay(event: React.FormEvent) {
    event.preventDefault();
    const checked = checkChoice(values, goals);
    if (!checked.ok) {
      showErrors(checked.errors);
      return;
    }
    setErrors({});
    setAmountPaise(checked.amountPaise);
    go('pay');
  }

  async function record(event: React.FormEvent) {
    event.preventDefault();
    if (pending || amountPaise === null) return;
    setFailure(null);
    const problems = checkRecord(values, { personal: !!personal });
    if (Object.keys(problems).length > 0) {
      showErrors(problems);
      return;
    }
    setErrors({});
    setPending(true);
    // Built once: the retry sends this very body, with the same idempotencyKey, so the gift is never recorded twice.
    const body = buildPledgeBody(values, amountPaise, {
      slug,
      idempotencyKey,
      personalToken: personal?.token ?? null,
      responseToken: validResponseToken,
    });
    const res: RsvpSendResult<PledgeResult> = await sendWithRetry(() => postJson<PledgeResult>('/api/gifts/pledge', body));
    setPending(false);
    if (!keepKeyAfter(res)) setIdempotencyKey(newIdempotencyKey());
    if (res.ok) {
      onRecorded(res.data);
      return;
    }
    const message = giftsErrorMessage(res.error, res.status, 'pledge', { personal: !!personal, couple });
    // The API checks the goal before the guest, so a 404 with a goal chosen means the goal went away.
    const goalGone = res.error.code === 'not_found' && (!personal || values.goalId !== GENERAL_GOAL);
    if (res.error.code === 'goal_closed' || goalGone) {
      // The goal closed or went away meanwhile: back to choosing, with the list as it is now.
      void refreshLive();
      setErrors({ goal: goalGone ? giftsErrorMessage(res.error, res.status, 'pledge', { couple }) : message });
      go('choose');
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    if (res.error.code === 'not_found' && personal) {
      personalStore.clear(slug);
      notifyStoredValues();
    }
    setFailure(message);
    requestAnimationFrame(() => failureRef.current?.focus());
  }

  function onRecorded(result: PledgeResult) {
    const pledge = pledgeFrom(result) ?? {
      id: idempotencyKey,
      goalTitle,
      amountPaise: amountPaise ?? 0,
      status: 'pending' as const,
      createdAt: null,
    };
    const shown: PublicPledge = { ...pledge, goalTitle: pledge.goalTitle ?? goalTitle };
    if (result.manageToken) pledgeTokens.add(slug, { token: result.manageToken, pledgeId: shown.id });
    if (result.responseToken) responseTokens.set(slug, result.responseToken);
    notifyStoredValues();
    if (!personal) setWho({ name: values.name.trim(), phone: values.phone.trim(), email: values.email.trim() });
    setMine((m) => [shown, ...m.filter((p) => p.id !== shown.id)]);
    setDone(shown);
    go('done');
    announce(`Thank you! ${Couple} will confirm when it reaches them.`);
    setMineNonce((n) => n + 1);
  }

  function another() {
    setValues(emptyPledgeValues(who));
    setAmountPaise(null);
    setDone(null);
    setErrors({});
    void refreshLive();
    go('choose');
  }

  async function withdraw(pledge: PublicPledge, token: string) {
    setWithdrawing(pledge.id);
    setWithdrawError(null);
    const res = await sendWithRetry(() => postJson<unknown>('/api/gifts/withdraw', { manageToken: token }));
    setWithdrawing(null);
    setConfirming(null);
    if (res.ok) {
      const updated = pledgeFrom(res.data);
      setMine((m) => m.map((p) => (p.id === pledge.id ? { ...p, ...(updated ?? {}), goalTitle: p.goalTitle, status: 'withdrawn' } : p)));
      announce(`Your gift record of ${pledgeLine(pledge)} is withdrawn.`);
      return;
    }
    setWithdrawError({ pledgeId: pledge.id, message: giftsErrorMessage(res.error, res.status, 'withdraw', { couple }) });
    if (res.error.code === 'pledge_not_pending' || res.status === 404) setMineNonce((n) => n + 1);
  }

  function forgetPersonal() {
    personalStore.clear(slug);
    notifyStoredValues();
    setMine([]);
    announce('You’re now sending as a guest of the public page.');
  }

  const headingId = `${id}-gifts`;
  const fid = (key: string) => `${id}-${key}`;
  const order = pledgeErrorOrder(errors);
  const fieldFor = (key: string) => (key === 'contact' ? fid('phone') : key === 'goal' ? `${fid('goal')}-general` : key === 'amount' ? fid('amount-first') : fid(key));
  const invalid = (key: string) => (errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${fid(key)}-error` } : {});
  const errorText = (key: string) =>
    errors[key] ? (
      <p className="field-error" id={`${fid(key)}-error`}>
        {errors[key]}
      </p>
    ) : null;
  const tokenFor = (pledgeId: string) => stored.find((s) => s.pledgeId === pledgeId)?.token ?? null;

  const summary =
    order.length > 0 ? (
      <div className={`alert alert-error ${registry.errors}`} role="alert" tabIndex={-1} ref={summaryRef}>
        <p>Please check {order.length === 1 ? 'this' : 'these'}:</p>
        <ul>
          {order.map((key) => (
            <li key={key}>
              <a
                href={`#${fieldFor(key)}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(fieldFor(key))?.focus();
                }}
              >
                {errors[key]}
              </a>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  const stepHeading = (text: string, current: Exclude<Step, 'done'>) => (
    <div className={styles.stepHead}>
      <p className={styles.stepCount}>Step {STEP_NUMBER[current]} of 3</p>
      <h3 ref={headingRef} tabIndex={-1} className={styles.stepTitle}>
        {text}
      </h3>
    </div>
  );

  return (
    <section className={registry.registry} aria-labelledby={headingId}>
      <h2 id={headingId} className={registry.heading}>
        Send a gift
      </h2>
      <p className={registry.lead}>
        Your blessings are the real gift. If you’d like to give money too, it goes straight from your UPI app to {couple}’s.
      </p>

      <p className="visually-hidden" aria-live="polite" role="status">
        {announcement}
      </p>

      {personal ? (
        <p className={registry.as}>
          Sending as <strong>{personal.name || 'you'}</strong>.{' '}
          <button type="button" className={registry.linkButton} onClick={forgetPersonal}>
            Not {personal.name || 'you'}?
          </button>
        </p>
      ) : null}

      {mine.length > 0 ? (
        <section className={registry.mine} aria-labelledby={`${id}-mine`}>
          <h3 id={`${id}-mine`} className={registry.mineTitle}>
            Your gifts
          </h3>
          <ul className={registry.mineList}>
            {mine.map((p) => {
              const token = tokenFor(p.id);
              return (
                <li key={p.id} className={`${registry.mineItem} ${styles.mineItem}`}>
                  <span>{pledgeLine(p)}</span>
                  <span className={`${styles.status} ${styles[`status_${p.status}`] ?? ''}`}>{pledgeStatusLabel(p.status, couple)}</span>
                  {p.status === 'pending' && token ? (
                    <WithdrawControl
                      pledge={p}
                      couple={couple}
                      confirming={confirming === p.id}
                      busy={withdrawing === p.id}
                      error={withdrawError?.pledgeId === p.id ? withdrawError.message : null}
                      onAsk={() => {
                        setWithdrawError(null);
                        setConfirming(p.id);
                      }}
                      onKeep={() => setConfirming(null)}
                      onConfirm={() => withdraw(p, token)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {gifts.preview ? (
        <p className={registry.note}>Guests can send gifts once your site is published.</p>
      ) : live.phase === 'loading' ? (
        <p className={registry.note} role="status">
          {loadingSlow ? 'Loading… the first visit can take up to a minute.' : 'Loading…'}
        </p>
      ) : live.phase === 'error' || !data ? (
        <div className={registry.problem} role="alert">
          <p>{live.error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void refreshLive()}>
            Try again
          </button>
        </div>
      ) : !data.upi ? (
        <p className={registry.note}>{Couple} haven’t added their UPI details yet. Please check back soon.</p>
      ) : (
        <div className={styles.flow}>
          {live.error ? (
            <div className={registry.problem} role="alert">
              <p>{live.error} What you see may be out of date.</p>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => void refreshLive()}>
                Try again
              </button>
            </div>
          ) : null}

          {step === 'choose' ? (
            <form className={styles.card} onSubmit={toPay} noValidate>
              {stepHeading('Choose your gift', 'choose')}
              {summary}

              {goals.length > 0 ? (
                <fieldset className={styles.fieldset} aria-describedby={errors.goal ? `${fid('goal')}-error` : undefined}>
                  <legend className={styles.legend}>What is it for?</legend>
                  <ul className={styles.goals}>
                    {goals.map((goal) => (
                      <GoalOption
                        key={goal.id}
                        goal={goal}
                        inputId={`${fid('goal')}-${goal.id}`}
                        name={fid('goal')}
                        checked={values.goalId === goal.id}
                        onPick={() => set('goalId', goal.id)}
                      />
                    ))}
                    <li>
                      <label className={styles.option}>
                        <input
                          id={`${fid('goal')}-general`}
                          className={styles.radio}
                          type="radio"
                          name={fid('goal')}
                          checked={values.goalId === GENERAL_GOAL}
                          onChange={() => set('goalId', GENERAL_GOAL)}
                        />
                        <span className={styles.optionBody}>
                          <span className={styles.optionTitle}>{GENERAL_GIFT}</span>
                          <span className={styles.optionText}>For {couple} to use as they wish.</span>
                        </span>
                      </label>
                    </li>
                  </ul>
                  {errorText('goal')}
                </fieldset>
              ) : null}

              <fieldset className={styles.fieldset} aria-describedby={[`${fid('amount')}-hint`, errors.amount ? `${fid('amount')}-error` : null].filter(Boolean).join(' ')}>
                <legend className={styles.legend}>How much?</legend>
                <div className={styles.amounts}>
                  {QUICK_AMOUNTS_PAISE.map((paise, i) => (
                    <label key={paise} className={styles.amount}>
                      <input
                        id={i === 0 ? fid('amount-first') : undefined}
                        className={styles.radio}
                        type="radio"
                        name={fid('amount')}
                        value={String(paise)}
                        checked={values.amountChoice === String(paise)}
                        onChange={() => {
                          set('amountChoice', String(paise));
                          // One amount at a time: a quick pick clears what was typed.
                          setValues((v) => ({ ...v, customAmount: '' }));
                        }}
                      />
                      <span>{formatRupees(paise)}</span>
                    </label>
                  ))}
                </div>
                <div className="field">
                  <label className="label" htmlFor={fid('custom')}>
                    Or another amount, in rupees
                  </label>
                  <div className={styles.rupeeInput}>
                    <span aria-hidden="true">₹</span>
                    <input
                      id={fid('custom')}
                      className="input"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={16}
                      value={values.customAmount}
                      placeholder="1,500"
                      onChange={(e) => {
                        setValues((v) => ({ ...v, customAmount: e.target.value, amountChoice: 'custom' }));
                        setErrors((er) => {
                          if (!er.amount) return er;
                          const next = { ...er };
                          delete next.amount;
                          return next;
                        });
                      }}
                      {...invalid('amount')}
                    />
                  </div>
                  <p className="hint" id={`${fid('amount')}-hint`}>
                    From {formatRupees(GIFT_LIMITS.minPaise)} to {formatRupees(GIFT_LIMITS.maxPaise)}.
                  </p>
                  {errorText('amount')}
                </div>
              </fieldset>

              <div className={registry.formActions}>
                <button type="submit" className="btn btn-primary">
                  Continue
                </button>
              </div>
            </form>
          ) : step === 'pay' && amountPaise !== null ? (
            <div className={styles.card}>
              {stepHeading(`Pay ${formatRupees(amountPaise)} by UPI`, 'pay')}
              <p className={styles.forLine}>For: {goalTitle ?? GENERAL_GIFT}</p>
              <UpiPay upi={data.upi} couple={couple} amountPaise={amountPaise} goalTitle={goalTitle} />
              <p className={styles.small}>Nothing is recorded until you tell {couple} on the next step.</p>
              <div className={registry.formActions}>
                <button type="button" className="btn btn-primary" onClick={() => go('record')}>
                  Next: let {couple} know
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => go('choose')}>
                  Back
                </button>
              </div>
            </div>
          ) : step === 'record' && amountPaise !== null ? (
            <form className={styles.card} onSubmit={record} noValidate aria-busy={pending}>
              {stepHeading(`Let ${couple} know`, 'record')}
              <p className={styles.forLine}>{pledgeLine({ amountPaise, goalTitle })}</p>
              <p className={styles.small}>
                This only tells {couple} about your gift so they can look for it in their UPI app. It shows as waiting until
                they confirm it reached them.
              </p>
              {summary}

              {personal ? null : (
                <>
                  <div className="field">
                    <label className="label" htmlFor={fid('name')}>
                      Your name
                    </label>
                    <input
                      id={fid('name')}
                      className="input"
                      value={values.name}
                      maxLength={RSVP_LIMITS.name}
                      autoComplete="name"
                      onChange={(e) => set('name', e.target.value)}
                      {...invalid('name')}
                    />
                    {errorText('name')}
                  </div>
                  <fieldset className={registry.group} aria-describedby={`${fid('contact')}-hint`}>
                    <legend className={registry.groupLegend}>How can {couple} reach you?</legend>
                    <p className="hint" id={`${fid('contact')}-hint`}>
                      A phone number or an email is enough. Only {couple} will see it.
                    </p>
                    <div className={registry.pair}>
                      <div className="field">
                        <label className="label" htmlFor={fid('phone')}>
                          Phone <span className="optional">(or email)</span>
                        </label>
                        <input
                          id={fid('phone')}
                          className="input"
                          type="tel"
                          inputMode="tel"
                          value={values.phone}
                          maxLength={RSVP_LIMITS.phone}
                          autoComplete="tel"
                          onChange={(e) => set('phone', e.target.value)}
                          {...invalid(errors.phone ? 'phone' : 'contact')}
                        />
                        {errorText('phone')}
                      </div>
                      <div className="field">
                        <label className="label" htmlFor={fid('email')}>
                          Email <span className="optional">(or phone)</span>
                        </label>
                        <input
                          id={fid('email')}
                          className="input"
                          type="email"
                          inputMode="email"
                          value={values.email}
                          maxLength={RSVP_LIMITS.email}
                          autoComplete="email"
                          onChange={(e) => set('email', e.target.value)}
                          {...invalid(errors.email ? 'email' : 'contact')}
                        />
                        {errorText('email')}
                      </div>
                    </div>
                    {errorText('contact')}
                  </fieldset>
                </>
              )}

              <div className="field">
                <label className="label" htmlFor={fid('reference')}>
                  UPI reference <span className="optional">(optional)</span>
                </label>
                <input
                  id={fid('reference')}
                  className={`input ${styles.reference}`}
                  value={values.reference}
                  maxLength={GIFT_LIMITS.reference}
                  autoComplete="off"
                  inputMode="text"
                  onChange={(e) => set('reference', e.target.value)}
                  aria-describedby={[`${fid('reference')}-hint`, errors.reference ? `${fid('reference')}-error` : null].filter(Boolean).join(' ')}
                  aria-invalid={errors.reference ? true : undefined}
                />
                <p className="hint" id={`${fid('reference')}-hint`}>
                  The last 4 to 6 digits of the UPI reference (UTR) in your payment app help {couple} find it.
                </p>
                {errorText('reference')}
              </div>

              <div className="field">
                <label className="label" htmlFor={fid('message')}>
                  A message for {couple} <span className="optional">(optional)</span>
                </label>
                <textarea
                  id={fid('message')}
                  className="textarea"
                  rows={3}
                  value={values.message}
                  maxLength={GIFT_LIMITS.message}
                  onChange={(e) => set('message', e.target.value)}
                  {...invalid('message')}
                />
                {errorText('message')}
              </div>

              {/* For bots only: people never see this field, and anything typed in it means the request is ignored. */}
              {personal ? null : (
                <div className={registry.trap} aria-hidden="true">
                  <label htmlFor={fid('website')}>Website</label>
                  <input
                    id={fid('website')}
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={values.website}
                    onChange={(e) => setValues((v) => ({ ...v, website: e.target.value }))}
                  />
                </div>
              )}

              {failure ? (
                <div className="alert alert-error" role="alert" tabIndex={-1} ref={failureRef}>
                  {failure}
                </div>
              ) : null}

              <div className={registry.formActions}>
                <button type="submit" className="btn btn-primary" disabled={pending}>
                  {pending ? <span className="spinner" aria-hidden="true" /> : null}
                  {pending ? (slow ? PLEDGE_SLOW_TEXT : 'Saving…') : 'I’ve sent it'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => go('pay')} disabled={pending}>
                  Back
                </button>
              </div>
              <p className="visually-hidden" aria-live="polite">
                {pending ? (slow ? PLEDGE_SLOW_TEXT : 'Saving') : ''}
              </p>
            </form>
          ) : step === 'done' && done ? (
            <div className={`${styles.card} ${styles.done}`}>
              <h3 ref={headingRef} tabIndex={-1} className={styles.stepTitle}>
                Thank you! {Couple} will confirm when it reaches them.
              </h3>
              <p className={styles.doneLine}>
                <span>{pledgeLine(done)}</span>
                <span className={`${styles.status} ${styles.status_pending}`}>{pledgeStatusLabel(done.status, couple)}</span>
              </p>
              <p className={styles.small}>
                You’ll find it under “Your gifts” on this page, in this browser. If the payment didn’t go through, you can
                withdraw it there while it’s waiting.
              </p>
              <div className={registry.formActions}>
                <button type="button" className="btn btn-secondary" onClick={another}>
                  Send another gift
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function GoalOption({
  goal,
  inputId,
  name,
  checked,
  onPick,
}: {
  goal: PublicGoal;
  inputId: string;
  name: string;
  checked: boolean;
  onPick: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const pickable = canPick(goal);
  return (
    <li>
      <label className={`${styles.option} ${pickable ? '' : styles.optionClosed}`}>
        <input
          id={inputId}
          className={styles.radio}
          type="radio"
          name={name}
          checked={checked}
          disabled={!pickable}
          onChange={onPick}
        />
        {goal.imageUrl && !broken ? (
          // The couple's external picture link: a plain <img>, no referrer.
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.goalImage} src={goal.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        ) : null}
        <span className={styles.optionBody}>
          <span className={styles.optionTitle}>
            {goal.title}
            {goal.closed ? <span className={styles.closed}>Closed</span> : null}
          </span>
          {goal.description ? <span className={styles.optionText}>{goal.description}</span> : null}
          <GoalProgressBar progress={goal.progress} />
        </span>
      </label>
    </li>
  );
}

function WithdrawControl({
  pledge,
  couple,
  confirming,
  busy,
  error,
  onAsk,
  onKeep,
  onConfirm,
}: {
  pledge: PublicPledge;
  couple: string;
  confirming: boolean;
  busy: boolean;
  error: string | null;
  onAsk: () => void;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  const line = pledgeLine(pledge);
  return (
    <div className={registry.cancel}>
      {confirming ? (
        <div className={registry.confirm} role="group" aria-label={`Withdraw your gift record of ${line}?`}>
          <p className={registry.confirmText}>
            Withdraw your record of {line}? This only takes back the note to {couple}. If money already left your account,
            please talk to {couple} directly.
          </p>
          <div className={registry.confirmButtons}>
            <button ref={confirmRef} type="button" className="btn btn-danger btn-small" onClick={onConfirm} disabled={busy}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              {busy ? 'Withdrawing…' : 'Yes, withdraw it'}
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={onKeep} disabled={busy}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={registry.linkButton} onClick={onAsk}>
          Withdraw<span className="visually-hidden">: {line}</span>
        </button>
      )}
      {error ? (
        <p className={registry.stale} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
