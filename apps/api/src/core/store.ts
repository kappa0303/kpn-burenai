import { assertLocalEnvironment, local } from '../local-config';

export type Mutation<T> = { value: T; writes?: Record<string, object | null> };
export interface Store {
  listLedgers?(cursor?: string): Promise<{ ids: string[]; cursor?: string }>;
  transact<T>(keys: string[], run: (records: ReadonlyMap<string, unknown>) => Mutation<T>): Promise<T>;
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
      const result = tail.then(() => {
        const { value, writes } = run(new Map(keys.map(key => [key, structuredClone(records.get(key))])));
        const changes = Object.entries(writes ?? {});
        if (changes.some(([key]) => !keys.includes(key))) throw new Error('unread-write');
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
type ReadResult = { found?: FirestoreDocument; missing?: string };
class StorageError extends Error {
  constructor(readonly retryable: boolean) { super('storage-failure'); }
}

async function rpc(operation: string, body: object) {
  const response = await fetch(`http://${local.firestoreHost}/v1/${database}:${operation}`, {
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
    async transact<T>(keys: string[], run: (records: ReadonlyMap<string, unknown>) => Mutation<T>) {
      for (let attempt = 0; attempt < 5; attempt++) {
        let transaction: string | undefined;
        try {
          const names = new Map(keys.map(key => {
            if (!/^[a-z]+\/[a-zA-Z0-9_-]{1,128}$/.test(key)) throw new Error('invalid-storage-key');
            return [`${database}/${key}`, key];
          }));
          ({ transaction } = await rpc('beginTransaction', { options: { readWrite: {} } }));
          if (!transaction) throw new Error('missing-transaction');
          const results = await rpc('batchGet', { documents: [...names.keys()], transaction }) as ReadResult[];
          const records = new Map<string, unknown>();
          for (const result of results) {
            const key = names.get(result.found?.name ?? result.missing ?? '');
            if (!key || records.has(key)) throw new Error('invalid-store-response');
            const encoded = result.found?.fields?.payload?.stringValue;
            if (result.found && typeof encoded !== 'string') throw new Error('invalid-record');
            records.set(key, encoded === undefined ? undefined : JSON.parse(encoded));
          }
          if (records.size !== names.size) throw new Error('incomplete-read');
          const { value, writes } = run(records);
          const mutations = Object.entries(writes ?? {}).map(([key, record]) => {
            if (!keys.includes(key)) throw new Error('unread-write');
            const name = `${database}/${key}`;
            if (record === null) return { delete: name };
            const payload = JSON.stringify(record);
            if (Buffer.byteLength(payload) > 750_000) throw new Error('record-limit');
            return { update: { name, fields: { payload: { stringValue: payload } } } };
          });
          if (mutations.length) await rpc('commit', { transaction, writes: mutations });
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
