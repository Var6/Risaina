import { existsSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

const SYSTEM_MONGOD = '/opt/homebrew/bin/mongod';

/**
 * Starts ONE in-memory mongod for the whole run and hands its URI to every test file via
 * `inject('mongoUri')`; each file uses its own database name so files run in parallel.
 * The system binary is used when present so nothing is downloaded.
 *
 * It is a single-member replica set, not a standalone server, because the gift registry reserves
 * units in a multi-document transaction (stage 6), and MongoDB only runs transactions on a replica
 * set member (production is Atlas, which always is one). One member keeps start-up to about a second
 * and adds no replication work to the other tests.
 */
export default async function globalSetup(project: TestProject): Promise<() => Promise<void>> {
  if (existsSync(SYSTEM_MONGOD)) {
    process.env.MONGOMS_SYSTEM_BINARY = SYSTEM_MONGOD;
    process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK = 'false';
  }
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  // A replica set defaults to w: 'majority' (journaled) for every write, a standalone to w: 1. Keep
  // the standalone default so the other tests do not wait on the journal; transactions still commit
  // with w: 'majority' (db/transactions.ts asks for it explicitly).
  const client = new MongoClient(replSet.getUri());
  try {
    await client.db('admin').command({ setDefaultRWConcern: 1, defaultWriteConcern: { w: 1 } });
  } finally {
    await client.close();
  }
  project.provide('mongoUri', replSet.getUri());
  return async () => {
    await replSet.stop({ doCleanup: true, force: true });
  };
}
