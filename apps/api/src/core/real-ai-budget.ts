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
  const totalKey = `realAiBudget/${month}`;
  const key = (id: string) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('invalid-reservation');
    return `realAiReservations/${month}_${id}`;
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
