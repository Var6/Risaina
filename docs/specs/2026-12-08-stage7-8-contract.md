# Stages 7–8 contract: money gifts by UPI, pledges and the couple's confirmation

Owner decision D1 (final):
- Money gifts go **directly to the couple's own UPI**: their QR code and/or UPI ID.
- Risaina never processes, collects, stores or transfers money, and there is no payment gateway.
- A guest records a **pledge**, which starts as **Pending confirmation**. The couple marks it **Received** or **Rejected**.
  Only received pledges raise the collected amount. Nothing is ever marked paid automatically.
- Guests are told that payment happens directly between them and the couple.
- The couple can upload or replace their QR.
- The model stays extensible for a future gateway (`method`).

Owner decision D6 (privacy, enforced in the server):
- Other guests never see contributors' names, amounts or a list. Progress appears only after confirmation.
- The couple sees the full history.

## Server (additive)
**Celebration UPI settings**, `celebration.upi`:
- `upiId?` must match `^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,64}$`.
- `payeeName?` (≤ 80).
- `qrMediaId?`.
- Edited through the existing celebration PATCH (merged like `gifts`). Money gifts can be switched on only when `upiId` or `qrMediaId` is set: `409 upi_missing`.

**QR upload.** Reuse the existing R2 media flow (`backend/src/modules/media`, `services/storage`) or a small celebration-scoped variant:
- `POST /celebrations/:id/upi-qr/upload` `{contentType: image/png|image/jpeg|image/webp, size ≤ 2 MB}` → `{uploadUrl, mediaId, headers}`.
- The browser PUTs the file, then calls `POST /celebrations/:id/upi-qr/complete {mediaId}`. This checks the object exists and its size, then sets `upi.qrMediaId` and deletes the previous QR object.
- `DELETE /celebrations/:id/upi-qr` removes it.
- Store it in `celebrationMedia` (`album: upi_qr`) per the architecture spec, or reuse the existing media collection if it fits cleanly. Explain the choice.
- The public DTO carries `upi: {upiId, payeeName, qrUrl}`, where `qrUrl` is a 7-day signed GET URL. It's present only when money gifts are on and the site is published.

**giftGoals**:
- `celebrationId`, `title` (1–120), `description?` (≤ 1000), `imageUrl?` (https), `targetPaise?` (≥ 100);
- `confirmedPaise` (the sum of received pledges, changed only inside the transaction that changes a pledge's status);
- `status`: `active|closed|hidden`;
- `progressDisplay`: `amount|percent|none` (what guests see);
- `order`, `version`.
- At most 50 per celebration. Pledges with no goal are "General gift" (`goalId: null`).

**contributions** (pledges):
- `celebrationId`, `goalId|null`, `guestId`;
- `amountPaise` (100 to 10,00,000 rupees, i.e. 100–100000000 paise);
- `message?` (≤ 500), `guestReference?` (≤ 40, for example the last 4–6 digits of the UPI reference);
- `method: 'upi_direct'` (later `gateway`), `status: pending|received|rejected|withdrawn`;
- `decidedBy?` (userId), `decidedAt?`;
- `idempotencyKey` (uuid, unique per celebration), `manageTokenHash` (unique), `via` (`personal|public`), `createdAt`, `updatedAt`.
- Indexes: `{celebrationId, createdAt}`, `{goalId, status}`, `{guestId}`.

**Status changes.**
- The couple can move a pledge between `pending`, `received` and `rejected`. `received` gets `$inc confirmedPaise +amount`; leaving `received` gets `-amount`. Both happen in one transaction with `withTransaction` (`backend/src/db/transactions.ts`).
- The guest can withdraw only while the pledge is `pending`, using the manage token.
- `withdrawn` is final.
- **No code path sets `received` except the couple's PATCH.**

Public routes:
- Rate-limited per IP, honeypot `website`, `Cache-Control: private, no-store`.
- 404 unless the site is published and `gifts.money` is on.
- Guest identity comes from the personal token, or name plus phone/email plus `responseToken`, exactly like the stage 6 registry. Reuse that helper.

| Method & path | Body | Response |
|---|---|---|
| GET `/public/c/:slug/gifts` | – | `{upi: {upiId, payeeName, qrUrl}, goals: [{id, title, description, imageUrl, targetPaise?, progress}]}`. `progress` follows `progressDisplay`: `{confirmedPaise, targetPaise}`, `{percent}` (an integer from 0 to 100, rounded down), or null. Hidden goals are left out; closed goals show with `closed: true`. **Never** pledge counts, names, amounts or pending sums. |
| POST `/public/gifts/pledge` | `{slug, goalId?, amountPaise, message?, guestReference?, idempotencyKey, token?, name?, phone?, email?, responseToken?, website?}` | 201 `{pledge: {id, goalTitle, amountPaise, status: 'pending', createdAt}, manageToken, responseToken}`. A repeat key returns 200 with the original and null tokens. A closed goal answers `409 goal_closed`. |
| GET `/public/gifts/mine?slug=&manageTokens=&token=&responseToken=` | – | the visitor's own pledges, all statuses, so a guest can see "Received by the couple ✓" |
| POST `/public/gifts/withdraw` | `{manageToken}` | 200 `{pledge}`, only while pending (`409 pledge_not_pending`) |

Owner routes (`CelebrationAccess`; the per-user write limit applies):
- goals CRUD, reorder;
- `GET …/gifts/pledges?status=&goalId=&cursor=` returns `{items: [{pledge, goal: {id,title}|null, guest: {id,name,phone,email,household}|null}], nextCursor}`;
- `PATCH …/gifts/pledges/:id {status: received|rejected|pending, expectedVersion?}`;
- `GET …/gifts/summary` returns `{confirmedPaise, pendingCount, pendingPaise, receivedCount, rejectedCount, perGoal: [...]}` (owner only);
- `GET …/gifts/pledges/export.csv` uses the stage 5 CSV rules: BOM, quoting, the formula guard.

Cascades and export:
- A goal delete is refused while it has pledges (`409 has_pledges`); offer `closed`/`hidden` instead. Money history is never deleted silently.
- A guest delete keeps their pledges with `guestId` set to null. The couple's money history survives, and names are removed.
- Celebration and account deletion remove everything.
- `/me/export` includes goals and pledges (no hashes).

**Privacy tests (D6).** Assert that public responses never contain another guest's name, amount, message or reference,
or pending totals. Assert that progress changes only after a pledge is marked received, and goes back down when it's moved away from received.

## Website
- **Public `/{slug}/gifts`**, with a "Send a gift" link on the site and personal pages when money gifts are on:
  - Pick a goal or "General gift", then enter an amount (quick picks ₹501, ₹1,100, ₹2,100, ₹5,100 plus a custom amount; Indian grouping).
  - **Pay step:**
    - the couple's QR. Use the uploaded one when present; otherwise draw one on the device from
      `upi://pay?pa={upiId}&pn={payeeName}&am={amount}&cu=INR&tn={note}` with the existing `qrcode-generator`;
    - the UPI ID with Copy;
    - on phones, an "Open UPI app" button using that `upi://` link;
    - the line "Your payment goes straight to {couple}'s UPI. Risaina never handles the money."
  - **Record step:** "I've sent it", with an optional reference and message, creates the pledge with an idempotency key and one safe retry.
  - Confirmation: "Thank you! {couple} will confirm when it reaches them." The pledge shows as "Waiting for {couple} to confirm".
  - "Your gifts" (manage tokens in localStorage) shows each status and offers Withdraw while it's pending.
  - Never claim that a payment happened.
  - Progress bars follow the goal's `progressDisplay`.
- **Dashboard → Money gifts tab:**
  - UPI settings: UPI ID, payee name, QR upload, replace and remove, with a preview. The browser resizes images over 2 MB
    before upload, using a canvas without a library.
  - the money switch, with an explanation;
  - goals CRUD and reorder, with progress display options;
  - pledges, filtered by status and goal, with **Mark received** / **Mark rejected** / **Back to pending** (with confirmation,
    and a reminder to "Check your UPI app or bank statement before confirming");
  - summary cards (confirmed, pending count and sum), and CSV export;
  - copy that never implies Risaina received money.
- Tests: building the UPI URL (encoding, amount formatting to 2 decimals), amount parsing and limits, the pledge payload and
  idempotency, status labels, and that the public view never shows pending amounts.

## Android
None.

## Legal
- Add a short paragraph to the terms (backend/public/legal): money gifts are paid directly between guest and couple; Risaina
  doesn't process payments, isn't a party to them and can't refund them; pledges are records only.
- Add to the privacy policy: pledge records (amount, message, reference) are visible only to the couple.
- Run sync-legal for the website. The owner reviews it before launch.
