import type { Store } from './store';
import type { RealAiBudget } from './gemini-provider';

type Total = { limit: number; held: number; spent: number };
type Reservation = { maximum: number; state: 'held' | 'unknown' | 'settled'; actual?: number };
const validAmount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
// A separate ledger from synthetic/mock accounting. Month must be selected by
// trusted server code, never by the client; all amounts are millionths of yen.
export function realAiBudget(store: Store, month: string, limit: number): RealAiBudget {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !validAmount(limit) || limit > 500_000_000) {
    throw new Error('invalid-budget-configuration');
  }
  const totalKey = `realaibudget/${month}`;
  const key = (id: string) => {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) throw new Error('invalid-reservation');
    return `realaireservations/${month}_${id}`;
  };
  function checked(value: unknown): Total {
    const total = (value ?? { limit, held: 0, spent: 0 }) as Total;
    if (!validAmount(total.limit) || total.limit !== limit || !validAmount(total.held) || !validAmount(total.spent) ||
        !Number.isSafeInteger(total.held + total.spent) || total.held + total.spent > limit) throw new Error('invalid-budget-state');
    return total;
  }
  return {
    async reserve(id, maximum) {
      if (!validAmount(maximum) || maximum === 0) return false;
      const reservationKey = key(id);
      return store.transact([totalKey, reservationKey], records => {
        const total = checked(records.get(totalKey));
        if (records.has(reservationKey) && records.get(reservationKey) !== undefined || maximum > limit - total.held - total.spent) return { value: false };
        return { value: true, writes: { [totalKey]: { ...total, held: total.held + maximum },
          [reservationKey]: { maximum, state: 'held' } satisfies Reservation } };
      });
    },
    async settle(id, outcome) {
      const reservationKey = key(id);
      await store.transact([totalKey, reservationKey], records => {
        const total = checked(records.get(totalKey));
        const reservation = records.get(reservationKey) as Reservation | undefined;
        if (!reservation || !validAmount(reservation.maximum) || !['held', 'unknown'].includes(reservation.state) ||
            total.held < reservation.maximum) throw new Error('invalid-reservation-state');
        if (outcome.kind === 'unknown') return { value: undefined, writes: { [reservationKey]: { ...reservation, state: 'unknown' } } };
        if (!validAmount(outcome.micros) || outcome.micros > reservation.maximum) throw new Error('invalid-settlement');
        return { value: undefined, writes: { [totalKey]: { ...total, held: total.held - reservation.maximum,
          spent: total.spent + outcome.micros }, [reservationKey]: { ...reservation, state: 'settled', actual: outcome.micros } } };
      });
    }
  };
}

// Reservations are globally indexed so a request cannot be replayed after a
// JST month boundary. Unsettled amounts remain held across month boundaries.
export function rollingRealAiBudget(store: Store, clock: () => number, limit: number, bucket: 'normal' | 'minutes' = 'normal'): RealAiBudget {
  if (!validAmount(limit) || limit === 0 || limit > 500_000_000) throw new Error('invalid-budget-configuration');
  const monthAt = () => {
    const time = clock();
    if (!Number.isFinite(time)) throw new Error('invalid-clock');
    return new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(time));
  };
  const prefix = bucket === 'normal' ? 'realai' : 'realaiminutes';
  const globalKey = `${prefix}global/current`;
  const reservationKey = (id: string) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('invalid-reservation');
    return `${prefix}index/${id}`;
  };
  const monthKey = (month: string) => `${prefix}months/${month}`;
  const readGlobal = (value: unknown) => {
    const global = (value ?? { held: 0, limit }) as { held: number; limit: number };
    if (!validAmount(global.held) || global.limit !== limit || global.held > limit) throw new Error('invalid-budget-state');
    return global;
  };
  const readMonth = (value: unknown) => {
    const month = (value ?? { spent: 0 }) as { spent: number };
    if (!validAmount(month.spent) || month.spent > limit) throw new Error('invalid-budget-state');
    return month;
  };
  return {
    async reserve(id, maximum) {
      if (!validAmount(maximum) || !maximum) return false;
      const month = monthAt(), index = reservationKey(id), period = monthKey(month);
      return store.transact([globalKey, index, period], records => {
        const global = readGlobal(records.get(globalKey));
        const current = readMonth(records.get(period));
        if (records.get(index) !== undefined || maximum > limit - current.spent - global.held) return { value: false };
        return { value: true, writes: { [globalKey]: { ...global, held: global.held + maximum },
          [index]: { month, maximum, state: 'held' } } };
      });
    },
    async settle(id, outcome) {
      const index = reservationKey(id), currentMonth = monthAt();
      // The index is immutable with respect to the reservation month; the
      // transaction below rechecks it before making any accounting changes.
      const origin = await store.transact([index], records => ({ value: records.get(index) as { month?: unknown } | undefined }));
      if (typeof origin?.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(origin.month) || origin.month > currentMonth) {
        throw new Error('invalid-reservation-state');
      }
      const originalKey = monthKey(origin.month), currentKey = monthKey(currentMonth);
      await store.transact([globalKey, index, originalKey, currentKey], records => {
        const global = readGlobal(records.get(globalKey));
        const reservation = records.get(index) as { month: string; maximum: number; state: string } | undefined;
        if (!reservation || reservation.month !== origin.month || !validAmount(reservation.maximum) ||
            !['held', 'unknown'].includes(reservation.state) || global.held < reservation.maximum) throw new Error('invalid-reservation-state');
        if (outcome.kind === 'unknown') return { value: undefined, writes: { [index]: { ...reservation, state: 'unknown' } } };
        if (!validAmount(outcome.micros) || outcome.micros > reservation.maximum) throw new Error('invalid-settlement');
        const original = readMonth(records.get(originalKey)), current = readMonth(records.get(currentKey));
        if (original.spent + outcome.micros > limit || current.spent + outcome.micros > limit) throw new Error('invalid-settlement');
        const writes: Record<string, object> = { [globalKey]: { ...global, held: global.held - reservation.maximum },
          [originalKey]: { spent: original.spent + outcome.micros },
          [index]: { ...reservation, state: 'settled', actual: outcome.micros } };
        // Charge both months conservatively if the provider's billing month is uncertain.
        if (currentKey !== originalKey) writes[currentKey] = { spent: current.spent + outcome.micros };
        return { value: undefined, writes };
      });
    }
  };
}

// Read-only operator view; amounts are conservative application estimates,
// not a replacement for the provider and Cloud Billing invoices.
export async function realAiBudgetSummary(store: Store, clock: () => number, limit: number, bucket: 'normal' | 'minutes' = 'normal') {
  if (!validAmount(limit) || limit === 0 || limit > 300_000_000) throw new Error('invalid-budget-configuration');
  const time = clock();
  if (!Number.isFinite(time)) throw new Error('invalid-clock');
  const month = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(time));
  const prefix = bucket === 'normal' ? 'realai' : 'realaiminutes';
  const globalKey = `${prefix}global/current`, monthKey = `${prefix}months/${month}`;
  return store.transact([globalKey, monthKey], records => {
    const global = (records.get(globalKey) ?? { held: 0, limit }) as { held: number; limit: number };
    const current = (records.get(monthKey) ?? { spent: 0 }) as { spent: number };
    if (global.limit !== limit || !validAmount(global.held) || !validAmount(current.spent) ||
        global.held + current.spent > limit) throw new Error('invalid-budget-state');
    return { value: { month, limit, held: global.held, estimatedSpent: current.spent,
      remaining: limit - global.held - current.spent } };
  });
}
