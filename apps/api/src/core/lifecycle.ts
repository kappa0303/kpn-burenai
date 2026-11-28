import type { Clock } from '@kpn/contracts';
import type { Ledger, RequestIdentity } from './models';
import { day, hostSession, aiKey, ledgerKey, minutesKey, roomKey, roomKeys, sessionKey } from './rooms';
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
        ledger.deleted = true;
        delete ledger.lease;
        return { value: { deleted: true }, writes: { [ledgerKey(roomId)]: ledger } };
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
    const counts = { complete: 0, queued: 0, failed: 0, leased: 0 };
    let cursor: string | undefined;
    do {
      const page = await store.listLedgers?.(cursor);
      if (!page) break;
      cursor = page.cursor;
      if (!page.ids.length) continue;
      const keys = page.ids.map(ledgerKey);
      await store.transact([...keys, sessionKey(actor.credential)], records => {
        const now = clock();
        operator(records, actor, now, false);
        // Compute a page in isolation because Firestore can rerun the transaction callback.
        const pageCounts = { complete: 0, queued: 0, failed: 0, leased: 0 };
        for (const key of keys) {
          const ledger = records.get(key) as Ledger | undefined;
          if (!ledger) continue;
          if (ledger.deleted) pageCounts.complete++;
          else if (ledger.requested || ledger.expires <= now) {
            pageCounts.queued++;
            if (ledger.attempts) pageCounts.failed++;
            if (ledger.lease && ledger.lease.until > now) pageCounts.leased++;
          }
        }
        return { value: pageCounts };
      }).then(pageCounts => {
        counts.complete += pageCounts.complete;
        counts.queued += pageCounts.queued;
        counts.failed += pageCounts.failed;
        counts.leased += pageCounts.leased;
      });
    } while (cursor);
    return { ...counts, worker: store.listLedgers ? 'enabled' : 'unavailable' };
  }

  return { budget, deleteRoom, report };
}
