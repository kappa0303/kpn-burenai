import type { HostSession, Ledger, Room, Tombstone } from './models';
import type { CaptionHead } from './caption-storage';
import { assertLocalEnvironment, local } from '../local-config';

export const maxTransactionWrites = 500;

export type Mutation<T> = { value: T; writes?: Record<string, object | null> };
export type TransactionReads = {
  get(keys: string[]): Promise<ReadonlyMap<string, unknown>>;
  page(collection: string, options: {
    limit: number; reverse?: boolean; finalSince?: number; snapshot?: { after: number; through: number }; keysOnly?: boolean;
  }): Promise<Map<string, unknown>>;
};
type Transaction<T> = (records: ReadonlyMap<string, unknown>, reads: TransactionReads) => Mutation<T> | Promise<Mutation<T>>;

type RetentionField = 'sessionDue' | 'deletionDue' | 'deletedAt' | 'retryDue' | 'leaseUntil';
type RetentionQuery = {
  collection: 'sessions' | 'ledgers';
  field: RetentionField;
  op: 'LESS_THAN_OR_EQUAL' | 'GREATER_THAN_OR_EQUAL' | 'GREATER_THAN';
  at: number;
};
function retentionFields(key: string, value: object): Partial<Record<RetentionField, number>> {
  if (key.startsWith('sessions/')) {
    const session = value as HostSession;
    return { sessionDue: session.revoked ? 0 : session.expires };
  }
  if (key.startsWith('ledgers/')) {
    const ledger = value as Ledger;
    if (ledger.deleted) return { deletedAt: (value as Tombstone).deletedAt ?? 0 };
    const due = ledger.requested ? ledger.requestedAt ?? ledger.nextAt : ledger.expires;
    return { deletionDue: due, ...(ledger.attempts > 0 && { retryDue: ledger.nextAt }),
      ...(ledger.lease && { leaseUntil: ledger.lease.until }) };
  }
  return {};
}
function matches(value: number, query: RetentionQuery) {
  if (query.op === 'GREATER_THAN') return value > query.at;
  return query.op === 'GREATER_THAN_OR_EQUAL' ? value >= query.at : value <= query.at;
}

export interface Store {
  dueSessions?(now: number, limit: number): Promise<string[]>;
  dueTombstones?(cutoff: number, limit: number): Promise<string[]>;
  listLegacySessions?(cursor?: string): Promise<{ keys: string[]; cursor?: string }>;
  countRetention?(query: RetentionQuery): Promise<number>;
  listLedgers?(cursor?: string): Promise<{ ids: string[]; cursor?: string; unindexed?: string[] }>;
  transact<T>(keys: string[], run: Transaction<T>): Promise<T>;
}

export function memoryStore(): Store {
  const records = new Map<string, unknown>();
  let tail: Promise<unknown> = Promise.resolve();
  function candidates(query: RetentionQuery) {
    return [...records.entries()].flatMap(([key, record]) => {
      if (!key.startsWith(query.collection + '/') || !record || typeof record !== 'object') return [];
      const value = retentionFields(key, record)[query.field];
      return value !== undefined && matches(value, query) ? [{ key, value }] : [];
    });
  }
  function due(collection: RetentionQuery['collection'], field: RetentionField, at: number, limit: number) {
    return candidates({ collection, field, op: 'LESS_THAN_OR_EQUAL', at })
      .sort((a, b) => a.value - b.value).slice(0, limit).map(({ key }) => key);
  }
  return {
    async dueSessions(now, limit) { return due('sessions', 'sessionDue', now, limit); },
    async dueTombstones(cutoff, limit) { return due('ledgers', 'deletedAt', cutoff, limit); },
    async countRetention(query) { return candidates(query).length; },
    async listLedgers(cursor) {
      const ids = [...records.keys()].filter(key => key.startsWith('ledgers/')).map(key => key.slice(8))
        .sort().filter(id => !cursor || id > cursor).slice(0, 50);
      return { ids, cursor: ids.length === 50 ? ids.at(-1) : undefined };
    },
    transact(keys, run) {
      const result = tail.then(async () => {
        const reviewed = new Set<string>();
        const get = async (requested: string[]) => new Map(requested.map(key => {
          reviewed.add(key);
          return [key, structuredClone(records.get(key))];
        }));
        const page: TransactionReads['page'] = async (collection, { limit, reverse, finalSince, snapshot, keysOnly }) => {
          let candidates = [...records.keys()].filter(key => key.startsWith(collection + '/'));
          const head = (key: string) => records.get(key) as CaptionHead;
          if (snapshot) {
            candidates = candidates.filter(key => key.startsWith(collection + '/line-') &&
              head(key).createdCursor > snapshot.after && head(key).createdCursor <= snapshot.through);
            candidates.sort((a, b) => head(a).createdCursor - head(b).createdCursor);
          } else if (finalSince !== undefined) {
            candidates = candidates.filter(key => key.startsWith(collection + '/line-') &&
              head(key).latest.state === 'final' && head(key).changeCursor > finalSince);
            candidates.sort((a, b) => head(a).changeCursor - head(b).changeCursor);
          } else candidates.sort();
          const selected = (reverse ? candidates.reverse() : candidates).slice(0, limit);
          if (!keysOnly) return get(selected);
          for (const key of selected) reviewed.add(key);
          return new Map(selected.map(key => [key, undefined]));
        };
        const { value, writes } = await run(await get(keys), { get, page });
        const changes = Object.entries(writes ?? {});
        if (changes.some(([key]) => !reviewed.has(key))) throw new Error('unread-write');
        for (const [key, record] of changes) {
          if (record === null) records.delete(key);
          else records.set(key, structuredClone(record));
        }
        return value;
      });
      tail = result.catch(() => undefined);
      return result;
    }
  };
}

type FirestoreDocument = { name: string; fields?: { payload?: { stringValue?: string }; sessionDue?: { integerValue?: string }; deletionDue?: { integerValue?: string }; deletedAt?: { integerValue?: string } } };
function decode(document: FirestoreDocument): unknown {
  const encoded = document.fields?.payload?.stringValue;
  if (typeof encoded !== 'string') throw new Error('invalid-record');
  return JSON.parse(encoded);
}
type ReadResult = { found?: FirestoreDocument; missing?: string };
class StorageError extends Error {
  constructor(readonly retryable: boolean) { super('storage-failure'); }
}

type FirestoreTransport = (path: string, init: RequestInit) => Promise<Response>;

export function firestoreStore(): Store {
  assertLocalEnvironment(process.env);
  return makeFirestoreStore(local.projectId, (path, init) => fetch(`http://${local.firestoreHost}/v1/${path}`, {
    ...init, headers: { ...init.headers, Authorization: 'Bearer owner' }
  }));
}

// Cloud access is opt-in; no production credentials are read by the emulator.
// The caller must obtain a narrowly scoped OAuth token from its runtime identity.
export function cloudFirestoreStore(options: { projectId: string; accessToken: () => Promise<string>; transport?: typeof fetch }): Store {
  if (options.projectId !== 'kpn-burenai') throw new Error('invalid-firestore-project');
  const transport = options.transport ?? fetch;
  return makeFirestoreStore(options.projectId, async (path, init) => {
    const token = await options.accessToken();
    if (!token || /[\r\n]/.test(token)) throw new Error('invalid-firestore-credential');
    return transport(`https://firestore.googleapis.com/v1/${path}`, {
      ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }
    });
  });
}

function makeFirestoreStore(projectId: string, request: FirestoreTransport): Store {
  const database = `projects/${projectId}/databases/(default)/documents`;
  async function rpc(operation: string, body: object, parent = database) {
    const response = await request(`${parent}:${operation}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: { status?: string } } | null;
      throw new StorageError(error?.error?.status === 'ABORTED');
    }
    return response.json();
  }
  function queryFor({ collection, field, op, at }: RetentionQuery) {
    return { from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: field }, op, value: { integerValue: String(at) } } } };
  }
  async function due(collection: RetentionQuery['collection'], field: RetentionField, at: number, limit: number) {
    const results = await rpc('runQuery', { structuredQuery: {
      ...queryFor({ collection, field, op: 'LESS_THAN_OR_EQUAL', at }),
      select: { fields: [{ fieldPath: '__name__' }] }, orderBy: [{ field: { fieldPath: field } }], limit
    } }) as { document?: FirestoreDocument }[];
    return results.flatMap(({ document }) => document ? [document.name.slice(database.length + 1)] : []);
  }
  async function list(collection: 'ledgers' | 'sessions', cursor?: string) {
    const query = new URLSearchParams({ pageSize: '50' });
    if (collection === 'sessions') query.append('mask.fieldPaths', 'sessionDue');
    else for (const field of ['deletedAt', 'deletionDue']) query.append('mask.fieldPaths', field);
    if (cursor) query.set('pageToken', cursor);
    const response = await request(`${database}/${collection}?${query}`, {
      redirect: 'error', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new StorageError(false);
    const page = await response.json() as { documents?: FirestoreDocument[]; nextPageToken?: string };
    return { documents: page.documents ?? [], cursor: page.nextPageToken };
  }
  return {
    dueSessions: (now, limit) => due('sessions', 'sessionDue', now, limit),
    dueTombstones: (cutoff, limit) => due('ledgers', 'deletedAt', cutoff, limit),
    async countRetention(query) {
      const result = await rpc('runAggregationQuery', { structuredAggregationQuery: {
        structuredQuery: queryFor(query), aggregations: [{ alias: 'total', count: {} }]
      } }) as { result?: { aggregateFields?: { total?: { integerValue?: string } } } }[];
      const total = Number(result.find(item => item.result)?.result?.aggregateFields?.total?.integerValue);
      if (!Number.isSafeInteger(total) || total < 0) throw new StorageError(false);
      return total;
    },
    async listLegacySessions(cursor) {
      const page = await list('sessions', cursor);
      return { keys: page.documents.filter(doc => !doc.fields?.sessionDue)
        .map(doc => doc.name.slice(database.length + 1)), cursor: page.cursor };
    },
    async listLedgers(cursor) {
      const page = await list('ledgers', cursor);
      const active = page.documents.filter(doc => !doc.fields?.deletedAt?.integerValue ||
        doc.fields.deletedAt.integerValue === '0');
      const id = (doc: FirestoreDocument) => doc.name.split('/').at(-1)!;
      return { ids: active.map(id), cursor: page.cursor,
        unindexed: active.filter(doc => !doc.fields?.deletionDue).map(id) };
    },
    async transact<T>(keys: string[], run: Transaction<T>) {
      for (let attempt = 0; attempt < 5; attempt++) {
        let transaction: string | undefined;
        try {
          const reviewed = new Set<string>();
          ({ transaction } = await rpc('beginTransaction', { options: { readWrite: {} } }));
          if (!transaction) throw new Error('missing-transaction');
          const get = async (keys: string[]) => {
            const names = new Map(keys.map(key => {
              if (!/^[a-z]+\/[a-zA-Z0-9_-]{1,128}(?:\/[a-z]+\/[a-zA-Z0-9_-]{1,128})?$/.test(key)) {
                throw new Error('invalid-storage-key');
              }
              return [`${database}/${key}`, key];
            }));
            const records = new Map<string, unknown>();
            if (!names.size) return records;
            const results = await rpc('batchGet', { documents: [...names.keys()], transaction }) as ReadResult[];
            for (const result of results) {
              const key = names.get(result.found?.name ?? result.missing ?? '');
              if (!key || records.has(key)) throw new Error('invalid-store-response');
              records.set(key, result.found && decode(result.found));
              reviewed.add(key);
            }
            if (records.size !== names.size) throw new Error('incomplete-read');
            return records;
          };
          const page: TransactionReads['page'] = async (collection, { limit, reverse, finalSince, snapshot, keysOnly }) => {
            const split = collection.lastIndexOf('/');
            const integer = (value: number) => ({ integerValue: String(value) });
            const field = { fieldPath: snapshot ? 'createdCursor' : finalSince === undefined ? '__name__' : 'captionCursor' };
            const filter = snapshot ? { field, op: 'LESS_THAN_OR_EQUAL', value: integer(snapshot.through) } :
              finalSince === undefined ? undefined : { field, op: 'GREATER_THAN', value: integer(finalSince) };
            const results = await rpc('runQuery', { transaction, structuredQuery: {
              from: [{ collectionId: collection.slice(split + 1) }],
              orderBy: [{ field, direction: reverse ? 'DESCENDING' : 'ASCENDING' }],
              ...(filter && { where: { fieldFilter: filter } }),
              ...(snapshot && { startAt: { values: [integer(snapshot.after)], before: false } }),
              ...(keysOnly && { select: { fields: [{ fieldPath: '__name__' }] } }), limit
            } }, split < 0 ? database : `${database}/${collection.slice(0, split)}`) as { document?: FirestoreDocument }[];
            return new Map(results.flatMap(({ document }) => {
              if (!document) return [];
              const key = document.name.slice(database.length + 1);
              reviewed.add(key);
              return [[key, keysOnly ? undefined : decode(document)]];
            }));
          };
          const initial = await get(keys);
          const { value, writes } = await run(initial, { get, page });
          // A room cannot be ended after its current ledger expiry: before end,
          // expiry + 7 days is therefore a conservative upper bound on the
          // eventual end + 7 days. Never TTL the independent ledger itself.
          const roomIds = new Set(Object.entries(writes ?? {}).flatMap(([key, record]) => {
            if (record === null) return [];
            const match = /^(?:rooms|meetingai|minutes)\/([A-Za-z0-9_-]{1,128})(?:\/captionsplit\/[A-Za-z0-9_-]{1,128})?$/.exec(key);
            return match ? [match[1]!] : [];
          }));
          const needed = [...roomIds].flatMap(id => [`rooms/${id}`, `ledgers/${id}`])
            .filter(key => !initial.has(key) && !(key in (writes ?? {})));
          const additional = await get(needed);
          const data = (key: string) => key in (writes ?? {}) ? writes![key] : initial.has(key) ? initial.get(key) : additional.get(key);
          const expiryByRoom = new Map<string, number>();
          for (const id of roomIds) {
            const room = data(`rooms/${id}`) as Room | undefined | null;
            const ledger = data(`ledgers/${id}`) as Ledger | undefined | null;
            if (!room || !ledger || ledger.deleted || !Number.isSafeInteger(ledger.expires) || ledger.expires <= 0) continue;
            const expires = ledger.expires + (room.state === 'ended' ? 0 : 7 * 24 * 60 * 60 * 1000);
            if (Number.isSafeInteger(expires) && expires <= 253402300799999) expiryByRoom.set(id, expires);
          }
          const mutations = Object.entries(writes ?? {}).map(([key, record]) => {
            if (!reviewed.has(key)) throw new Error('unread-write');
            const name = `${database}/${key}`;
            if (record === null) return { delete: name };
            const payload = JSON.stringify(record);
            if (Buffer.byteLength(payload) > 750_000) throw new Error('record-limit');
            const head = key.includes('/captionsplit/line-') ? record as CaptionHead : undefined;
            const roomId = /^(?:rooms|meetingai|minutes)\/([A-Za-z0-9_-]{1,128})(?:\/captionsplit\/[A-Za-z0-9_-]{1,128})?$/.exec(key)?.[1];
            const expiry = key.startsWith('sessions/') ? (record as HostSession).expires : roomId ? expiryByRoom.get(roomId) : undefined;
            const sessionTtl = Number.isSafeInteger(expiry) && expiry! > 0 && expiry! <= 253402300799999
              ? { timestampValue: new Date(expiry!).toISOString() } : undefined;
            return { update: { name, fields: { payload: { stringValue: payload },
              ...(sessionTtl && { ttlExpireAt: sessionTtl }),
              ...Object.fromEntries(Object.entries(retentionFields(key, record))
                .filter(([, value]) => Number.isSafeInteger(value))
                .map(([field, value]) => [field, { integerValue: String(value) }])),
              ...(head && { createdCursor: { integerValue: String(head.createdCursor) } }),
              ...(head?.latest.state === 'final' && { captionCursor: { integerValue: String(head.changeCursor) } })
            } } };
          });
          const commit = { transaction, writes: mutations };
          if (mutations.length > maxTransactionWrites || Buffer.byteLength(JSON.stringify(commit)) > 8_000_000) throw new Error('transaction-limit');
          if (mutations.length) await rpc('commit', commit);
          else await rpc('rollback', { transaction });
          return value;
        } catch (error) {
          if (transaction) await rpc('rollback', { transaction }).catch(() => undefined);
          if (!(error instanceof StorageError) || !error.retryable || attempt === 4) throw error;
          await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
        }
      }
      throw new Error('transaction-retries-exhausted');
    }
  };
}
