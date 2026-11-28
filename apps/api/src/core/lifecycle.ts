import { z } from 'zod';
import { billingMonth, id, moneyMicroyen } from '@kpn/contracts';
import type { Clock } from '@kpn/contracts';
import type { Ledger, RequestIdentity } from './models';
import { day, hostSession, aiKey, ledgerKey, minutesKey, roomKey, roomKeys, schema, sessionKey } from './rooms';
import { reject, token } from './security';
import { captionCollection } from './caption-storage';
import type { Store } from './store';

export const budgetKey = 'control/budget';
const warning = 400_000_000;
const ceiling = 450_000_000;
const minutesFund = 15_000_000;
const budgetInput = z.strictObject({ id, maximum: moneyMicroyen.positive().max(ceiling),
  purpose: z.enum(['minutes', 'support']), rateVersion: id });
const settlement = z.strictObject({ id, outcome: z.enum(['known', 'unknown', 'not-dispatched']), actual: moneyMicroyen.max(1_000_000_000).nullable() });
export type Entry = z.output<typeof budgetInput> & {
  month: string; status: 'reserved' | 'pending' | 'settled' | 'released'; actual: number | null
};
export type Budget = { reservations: Entry[] };

function operator(records: ReadonlyMap<string, unknown>, actor: RequestIdentity, now: number, write: boolean) {
  if (hostSession(records, actor, now, write).role !== 'operator') reject(403, 'forbidden');
}

function amounts(budget: Budget, month: string) {
  let actual = 0;
  let retained = 0;
  let minutes = 0;
  for (const entry of budget.reservations) {
    if (entry.status === 'settled' && entry.month === month) {
      actual += entry.actual!;
      if (entry.purpose === 'minutes') minutes += entry.actual!;
    }
    if (entry.status === 'reserved' || entry.status === 'pending') {
      retained += entry.maximum;
      if (entry.purpose === 'minutes' && entry.month === month) minutes += entry.maximum;
    }
  }
  return { actual, retained, minutes, earmarked: Math.max(0, minutesFund - minutes) };
}

export function updateBudget(ledger: Budget, month: string,
  reserve: z.output<typeof budgetInput> | null = null, settle: z.output<typeof settlement> | null = null) {
  if (reserve) {
    const existing = ledger.reservations.find(entry => entry.id === reserve.id);
    if (existing) {
      if (existing.maximum !== reserve.maximum || existing.purpose !== reserve.purpose ||
          existing.rateVersion !== reserve.rateVersion) reject(409, 'conflict');
      return { value: existing };
    }
    const current = amounts(ledger, month);
    if (ledger.reservations.length >= 2000 || current.actual + current.retained + reserve.maximum +
        (reserve.purpose === 'minutes' ? Math.max(0, current.earmarked - reserve.maximum) : current.earmarked) > ceiling) {
      reject(429, 'limit');
    }
    const entry: Entry = { ...reserve, month, status: 'reserved', actual: null };
    ledger.reservations.push(entry);
    return { value: entry, writes: { [budgetKey]: ledger } };
  }
  if (settle) {
    const entry = ledger.reservations.find(value => value.id === settle.id);
    if (!entry) reject(404, 'not-found');
    if ((settle.outcome === 'known') !== (settle.actual !== null)) reject(400, 'invalid-input');
    const status = settle.outcome === 'known' ? 'settled' : settle.outcome === 'unknown' ? 'pending' : 'released';
    if (entry.status === status && entry.actual === settle.actual) return { value: entry };
    if (entry.status === 'settled' || entry.status === 'released' ||
        entry.status === 'pending' && status === 'released') reject(409, 'conflict');
    entry.status = status;
    entry.actual = settle.actual;
    return { value: entry, writes: { [budgetKey]: ledger } };
  }
  const current = amounts(ledger, month);
  const pending = ledger.reservations.filter(entry => entry.status === 'pending').reduce((sum, entry) => sum + entry.maximum, 0);
  const counts: Record<string, number> = Object.create(null);
  for (const entry of ledger.reservations) {
    if (entry.month !== month || !entry.rateVersion.startsWith('mock-p3-')) continue;
    const feature = entry.rateVersion.slice('mock-p3-'.length);
    counts[feature] = (counts[feature] ?? 0) + 1;
  }
  return { value: { month, ...current, pending, reserved: current.retained - pending, counts,
    target: 500_000_000, remaining: Math.max(0, ceiling - current.actual - current.retained - current.earmarked), warning: current.actual + current.retained >= warning,
    stopped: current.actual + current.retained + current.earmarked >= ceiling, ceiling } };
}

export function aiBudgetPolicy(ledger: Budget, now: number) {
  const totals = amounts(ledger, billingMonth(() => now));
  const used = totals.actual + totals.retained;
  return { periodicSeconds: used >= warning ? 240 : 120,
    maxPerMinute: used >= warning ? 2 : 8, highLoadAllowed: used < warning,
    regenerationAllowed: used < warning, stopped: used + totals.earmarked >= ceiling };
}

export function lifecycleService(store: Store, clock: Clock) {
  function budget(actor: RequestIdentity, action: 'view' | 'reserve' | 'settle', raw?: unknown) {
    const reserve = action === 'reserve' ? schema(budgetInput, raw) : null;
    const settle = action === 'settle' ? schema(settlement, raw) : null;
    return store.transact<object>([budgetKey, sessionKey(actor.credential)], records => {
      const now = clock();
      operator(records, actor, now, action !== 'view');
      const ledger = (records.get(budgetKey) as Budget | undefined) ?? { reservations: [] };
      const month = billingMonth(() => now);
      return updateBudget(ledger, month, reserve, settle);
    });
  }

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
