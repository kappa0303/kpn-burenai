import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BudgetSummary } from '@kpn/contracts';
import { budgetKey, budgetService, recordSyntheticBudgetEvidence } from '../apps/api/src/core/budget';
import { firestoreStore } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

test('Firestore budget migration restarts, serializes month-end reservations and settles idempotently', async () => {
  const rollover = Date.parse('2026-11-30T15:00:00.000Z');
  const initial = firestoreStore();
  const f = await phaseOneFixture(initial, rollover - 100);
  const yen = 1_000_000;
  const reserve = (id: string, maximum: number) => ({ id, maximum, purpose: 'support', rateVersion: 'synthetic' });
  const reservations = Array.from({ length: 101 }, (_, i) => ({
    ...reserve('firestore-legacy-' + i, 1), month: '2026-10', status: i ? 'settled' : 'pending', actual: i ? 1 : null
  }));
  await initial.transact([budgetKey], () => ({ value: null, writes: { [budgetKey]: { reservations } } }));
  assert.deepEqual(await f.lifecycle.budget(f.operator, 'migrate'), { complete: false, migrated: 100 });
  const reopened = firestoreStore();
  const budget = budgetService(reopened, f.clock);
  assert.deepEqual(await budget(f.operator, 'migrate'), { complete: true, migrated: 101 });
  const fetchEmulator = globalThis.fetch;
  let aborts = 0;
  const started = performance.now();
  globalThis.fetch = async (...args) => {
    const response = await fetchEmulator(...args);
    if (!response.ok) {
      const body = await response.clone().json().catch(() => null) as { error?: { status?: string } } | null;
      if (body?.error?.status === 'ABORTED') aborts++;
    }
    return response;
  };
  let attempts;
  try {
    attempts = await Promise.allSettled([
      f.lifecycle.budget(f.operator, 'reserve', reserve('firestore-a', 200 * yen)),
      budget(f.operator, 'reserve', reserve('firestore-b', 200 * yen))
    ]);
  } finally {
    globalThis.fetch = fetchEmulator;
  }
  console.log('Firestore concurrent budget admission', { aborts, elapsedMs: Math.round(performance.now() - started) });
  const winner = attempts.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }> | undefined;
  assert(winner);
  const failed = attempts.find(result => result.status === 'rejected');
  assert(failed?.status === 'rejected');
  assert.equal(failed.reason.status, 429);
  f.advance(100);
  const before = await budget(f.operator, 'view') as BudgetSummary;
  assert.deepEqual([before.month, before.actual, before.carryover], ['2026-12', 0, 200 * yen + 1]);
  const proof = {
    reservationId: winner.value.id, rateVersion: 'synthetic', reference: 'firestore-usage', kind: 'synthetic',
    outcome: 'known', actual: 10 * yen, usageMonth: '2026-11', billingMonth: '2026-11'
  };
  await recordSyntheticBudgetEvidence(reopened, proof);
  const operation = { id: proof.reservationId, actual: proof.actual, outcome: proof.outcome, confirm: true,
    evidenceKind: proof.kind, evidenceRef: proof.reference, operationId: 'firestore-settle' };
  const [one, two] = await Promise.all([
    budget(f.operator, 'settle', operation), f.lifecycle.budget(f.operator, 'settle', operation)
  ]);
  assert.deepEqual(one, two);
  const after = await budget(f.operator, 'view') as BudgetSummary;
  assert.deepEqual([after.actual, after.carryover, after.reconciliationCount], [0, 1, 1]);
});
