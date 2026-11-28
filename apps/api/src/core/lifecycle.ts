import { z } from 'zod';
import { billingMonth, id, moneyMicroyen } from '@kpn/contracts';
import type { Clock } from '@kpn/contracts';
import type { Ledger, RequestIdentity } from './models';
import { day, hostSession, aiKey, ledgerKey, roomKey, roomKeys, schema, sessionKey } from './rooms';
import { reject } from './security';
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
  return { value: { month, ...current, warning: current.actual + current.retained >= warning,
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

  async function deleteRoom(actor: RequestIdentity, roomId: string) {
    const keys = [...roomKeys(roomId), aiKey(roomId), sessionKey(actor.credential)];
    const approved = await store.transact(keys, records => {
      const now = clock();
      operator(records, actor, now, true);
      const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
      if (!ledger) reject(404, 'not-found');
      if (ledger.deleted) return { value: false };
      if (!ledger.requested && !(Number.isFinite(ledger.expires) && now >= ledger.expires)) reject(409, 'conflict');
      if (now < ledger.nextAt) reject(429, 'limit');
      ledger.requested = true;
      return { value: true, writes: { [ledgerKey(roomId)]: ledger } };
    });
    if (!approved) return { deleted: true };
    try {
      await store.transact(keys, records => {
        operator(records, actor, clock(), true);
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (!ledger?.requested) reject(409, 'conflict');
        return { value: true, writes: { [roomKey(roomId)]: null, [aiKey(roomId)]: null } };
      });
    } catch {
      await store.transact(keys, records => {
        operator(records, actor, clock(), true);
        const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
        if (!ledger?.requested || ledger.deleted) return { value: null };
        ledger.attempts++;
        ledger.nextAt = clock() + Math.min(day, 1000 * 2 ** Math.min(ledger.attempts, 16));
        return { value: null, writes: { [ledgerKey(roomId)]: ledger } };
      });
      reject(503, 'unavailable');
    }
    return store.transact(keys, records => {
      operator(records, actor, clock(), true);
      const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
      if (!ledger?.requested || (records.get(roomKey(roomId)) || records.get(aiKey(roomId)))) reject(503, 'unavailable');
      ledger.deleted = true;
      return { value: { deleted: true }, writes: { [ledgerKey(roomId)]: ledger } };
    });
  }
  return { budget, deleteRoom };
}
