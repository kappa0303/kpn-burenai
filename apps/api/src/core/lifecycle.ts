import type { Clock } from '@kpn/contracts';
import type { Ledger, RequestIdentity, Tombstone } from './models';
import { day, hostSession, aiKey, ledgerKey, minutesKey, roomKey, roomKeys, sessionKey, deletionOwnerProof } from './rooms';
import { reject, token } from './security';
import { captionCollection } from './caption-storage';
import type { Store } from './store';
import { budgetService } from './budget';

function operator(records: ReadonlyMap<string, unknown>, actor: RequestIdentity, now: number, write: boolean) {
  if (hostSession(records, actor, now, write).role !== 'operator') reject(403, 'forbidden');
}

export function lifecycleService(store: Store, clock: Clock) {
  const budget = budgetService(store, clock);

  async function deleteRoom(actor: RequestIdentity | undefined, roomId: string) {
    const keys = [...roomKeys(roomId), aiKey(roomId), minutesKey(roomId), ...(actor ? [sessionKey(actor.credential)] : [])];
    const lease = token();
    const approved = await store.transact(keys, records => {
      const now = clock();
      if (actor) operator(records, actor, now, true);
      const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
      if (!ledger) reject(404, 'not-found');
      if (ledger.deleted) return { value: false };
      if (!ledger.requested && !(Number.isFinite(ledger.expires) && now >= ledger.expires)) reject(409, 'conflict');
      if (now < ledger.nextAt || ledger.lease && now < ledger.lease.until) reject(429, 'limit');
      ledger.requestedAt ??= ledger.requested ? Math.min(now, ledger.nextAt) : ledger.expires;
      ledger.requested = true;
      ledger.lease = { id: lease, until: now + 30_000 };
      return { value: true, writes: { [ledgerKey(roomId)]: ledger } };
    });
    if (!approved) return { deleted: true };
    const bodyKeys = [roomKey(roomId), aiKey(roomId), minutesKey(roomId)];
    try {
      const collection = captionCollection(roomId);
      while (await store.transact([ledgerKey(roomId)], async (records, reads) => {
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (ledger?.lease?.id !== lease || ledger.lease.until <= clock()) reject(409, 'conflict');
        const page = await reads.page(collection, { limit: 100, keysOnly: true });
        if (!page.size) return { value: false };
        ledger.lease.until = clock() + 30_000;
        return { value: true, writes: { ...Object.fromEntries([...page.keys()].map(key => [key, null])),
          [ledgerKey(roomId)]: ledger } };
      })) { /* Query the first remaining page after each committed deletion. */ }
      await store.transact(keys, records => {
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (ledger?.lease?.id !== lease || ledger.lease.until <= clock()) reject(409, 'conflict');
        return { value: null, writes: Object.fromEntries(bodyKeys.map(key => [key, null])) };
      });
      return await store.transact(keys, async (records, reads) => {
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (ledger?.lease?.id !== lease || ledger.lease.until <= clock() || bodyKeys.some(key => records.has(key) && records.get(key) !== undefined)) {
          reject(503, 'unavailable');
        }
        if ((await reads.page(collection, { limit: 1, keysOnly: true })).size) reject(503, 'unavailable');
        const tombstone: Tombstone = { deleted: true, requested: true, deletedAt: clock(),
          generation: ledger.generation, ...(ledger.owner && { ownerProof: deletionOwnerProof(roomId, ledger.owner) }) };
        return { value: { deleted: true }, writes: { [ledgerKey(roomId)]: tombstone } };
      });
    } catch {
      await store.transact(keys, records => {
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (ledger?.lease?.id !== lease || ledger.deleted) return { value: null };
        ledger.attempts++;
        delete ledger.lease;
        ledger.nextAt = clock() + Math.min(day, 1000 * 2 ** Math.min(ledger.attempts, 16));
        return { value: null, writes: { [ledgerKey(roomId)]: ledger } };
      });
      reject(503, 'unavailable');
    }
  }

  async function report(actor: RequestIdentity) {
    await store.transact([sessionKey(actor.credential)], records => {
      operator(records, actor, clock(), false);
      return { value: null };
    });
    const now = clock();
    const count = store.countRetention?.bind(store);
    const [complete, queued, failed, leased, retry, credentialsDue, overdue] = count ? await Promise.all([
      count({ collection: 'ledgers', field: 'deletedAt', op: 'GREATER_THAN_OR_EQUAL', at: 0 }),
      count({ collection: 'ledgers', field: 'deletionDue', op: 'LESS_THAN_OR_EQUAL', at: now }),
      count({ collection: 'ledgers', field: 'retryDue', op: 'GREATER_THAN_OR_EQUAL', at: 0 }),
      count({ collection: 'ledgers', field: 'leaseUntil', op: 'GREATER_THAN', at: now }),
      count({ collection: 'ledgers', field: 'retryDue', op: 'GREATER_THAN', at: now }),
      count({ collection: 'sessions', field: 'sessionDue', op: 'LESS_THAN_OR_EQUAL', at: now }),
      count({ collection: 'ledgers', field: 'deletionDue', op: 'LESS_THAN_OR_EQUAL', at: now - day })
    ]) : [0, 0, 0, 0, 0, 0, 0];
    await store.transact([sessionKey(actor.credential)], records => {
      operator(records, actor, clock(), false);
      return { value: null };
    });
    return { complete, queued, failed, leased, retry, credentialsDue, overdue,
      worker: store.listLedgers && count ? 'enabled' : 'unavailable' };
  }

  return { budget, deleteRoom, report };
}
