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

export interface Store {
  listLedgers?(cursor?: string): Promise<{ ids: string[]; cursor?: string }>;
  transact<T>(keys: string[], run: Transaction<T>): Promise<T>;
}

export function memoryStore(): Store {
  const records = new Map<string, unknown>();
  let tail: Promise<unknown> = Promise.resolve();
  return {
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

const database = `projects/${local.projectId}/databases/(default)/documents`;
type FirestoreDocument = { name: string; fields?: { payload?: { stringValue?: string } } };
function decode(document: FirestoreDocument): unknown {
  const encoded = document.fields?.payload?.stringValue;
  if (typeof encoded !== 'string') throw new Error('invalid-record');
  return JSON.parse(encoded);
}
type ReadResult = { found?: FirestoreDocument; missing?: string };
class StorageError extends Error {
  constructor(readonly retryable: boolean) { super('storage-failure'); }
}

async function rpc(operation: string, body: object, parent = database) {
  const response = await fetch(`http://${local.firestoreHost}/v1/${parent}:${operation}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: { status?: string } } | null;
    throw new StorageError(error?.error?.status === 'ABORTED');
  }
  return response.json();
}

export function firestoreStore(): Store {
  assertLocalEnvironment(process.env);
  return {
    async listLedgers(cursor) {
      const query = new URLSearchParams({ pageSize: '50' });
      query.set('mask.fieldPaths', 'placeholder');
      if (cursor) query.set('pageToken', cursor);
      const response = await fetch(`http://${local.firestoreHost}/v1/${database}/ledgers?${query}`, {
        redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Authorization: 'Bearer owner' }
      });
      if (!response.ok) throw new StorageError(false);
      const page = await response.json() as { documents?: FirestoreDocument[]; nextPageToken?: string };
      return { ids: (page.documents ?? []).map(doc => doc.name.split('/').at(-1)!), cursor: page.nextPageToken };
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
          const { value, writes } = await run(await get(keys), { get, page });
          const mutations = Object.entries(writes ?? {}).map(([key, record]) => {
            if (!reviewed.has(key)) throw new Error('unread-write');
            const name = `${database}/${key}`;
            if (record === null) return { delete: name };
            const payload = JSON.stringify(record);
            if (Buffer.byteLength(payload) > 750_000) throw new Error('record-limit');
            const head = key.includes('/captionsplit/line-') ? record as CaptionHead : undefined;
            return { update: { name, fields: { payload: { stringValue: payload },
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
