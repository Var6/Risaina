import type { ClientSession, MongoClient, TransactionOptions } from 'mongodb';

/**
 * Multi-document transactions (first used by the gift registry, stage 6).
 *
 * MongoDB runs transactions only on a replica set member or through mongos. Production is Atlas
 * (always a replica set, M0 included) and the test harness is a one-member replica set, so the work
 * runs in a real transaction there. A local standalone mongod (the backend README's development
 * setup) cannot run them: there the work runs without one (session undefined), and callers that
 * must undo a half-done write do so themselves (see RegistryService.reserve).
 */

export type TxSession = ClientSession | undefined;

/**
 * Every transaction reads from one snapshot and fails with a (retried) write conflict when another
 * transaction changed a document it writes, whatever the read concern; that conflict is what makes
 * the registry's conditional updates safe. 'local' (the driver's default) makes that snapshot the
 * newest data on the primary. 'snapshot' would make it the newest majority-committed data, which
 * can lag a moment behind a write made just before with w: 1, so a document written a moment
 * earlier could look missing. The commit itself waits for the majority.
 */
const TRANSACTION_OPTIONS: TransactionOptions = {
  readPreference: 'primary',
  readConcern: { level: 'local' },
  writeConcern: { w: 'majority' },
};

const support = new WeakMap<MongoClient, Promise<boolean>>();

/** Whether the deployment can run transactions (asked once per client, then remembered). */
export function supportsTransactions(client: MongoClient): Promise<boolean> {
  let known = support.get(client);
  if (!known) {
    known = client
      .db('admin')
      .command({ hello: 1 })
      .then((hello) => typeof hello.setName === 'string' || hello.msg === 'isdbgrid')
      .catch(() => {
        support.delete(client); // ask again next time
        return false;
      });
    support.set(client, known);
  }
  return known;
}

/**
 * Runs `work` in one transaction and returns its result. The driver retries the whole callback on
 * transient errors (a write conflict with a concurrent transaction, a primary step-down) and retries
 * the commit when its outcome is unknown, so `work` must be safe to run more than once: it should
 * only read and write through `session`, and decide everything from what it reads. An error thrown by
 * `work` (an AppError such as 409 not_enough_left) aborts the transaction and is rethrown as it is.
 */
export async function withTransaction<T>(
  client: MongoClient,
  work: (session: TxSession) => Promise<T>,
): Promise<T> {
  if (!(await supportsTransactions(client))) return work(undefined);
  const session = client.startSession();
  try {
    return await session.withTransaction(() => work(session), TRANSACTION_OPTIONS);
  } finally {
    await session.endSession();
  }
}
