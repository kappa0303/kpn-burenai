import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryStore } from '../apps/api/src/core/store';
import { realAiBudget } from '../apps/api/src/core/real-ai-budget';

test('concurrent real AI reservations cannot exceed monthly limit', async () => {
  const ledger = realAiBudget(memoryStore(), '2026-12', 500);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => ledger.reserve(`r${i}`, 100)));
  assert.equal(results.filter(Boolean).length, 5);
  assert.equal(await ledger.reserve('r0', 1), false);
  await ledger.settle('r0', { kind: 'known', micros: 30 });
  assert.equal(await ledger.reserve('next', 70), true);
  assert.equal(await ledger.reserve('over', 1), false);
});
test('unknown cost holds reservation until exact reconciliation; duplicate settlements fail', async () => {
  const ledger = realAiBudget(memoryStore(), '2026-12', 100);
  assert.equal(await ledger.reserve('r', 100), true);
  await ledger.settle('r', { kind: 'unknown' });
  assert.equal(await ledger.reserve('other', 1), false);
  await assert.rejects(ledger.settle('r', { kind: 'known', micros: 101 }));
  await ledger.settle('r', { kind: 'known', micros: 70 });
  await assert.rejects(ledger.settle('r', { kind: 'known', micros: 0 }));
  assert.equal(await ledger.reserve('other', 30), true);
});
test('invalid configuration and changing a configured monthly limit fail closed', async () => {
  const store = memoryStore();
  assert.throws(() => realAiBudget(store, '2026-13', 100));
  assert.throws(() => realAiBudget(store, '2026-12', 500_000_001));
  assert.equal(await realAiBudget(store, '2026-12', 100).reserve('r', 20), true);
  await assert.rejects(realAiBudget(store, '2026-12', 200).reserve('other', 10));
});

test('rolling budget carries unresolved reservations across JST month changes and prevents replay', async () => {
  const { rollingRealAiBudget } = await import('../apps/api/src/core/real-ai-budget');
  let now = Date.parse('2026-12-31T14:59:00Z');
  const ledger = rollingRealAiBudget(memoryStore(), () => now, 100);
  assert.equal(await ledger.reserve('request', 80), true);
  now = Date.parse('2026-12-31T15:01:00Z');
  assert.equal(await ledger.reserve('request', 1), false);
  assert.equal(await ledger.reserve('other', 21), false);
  await ledger.settle('request', { kind: 'unknown' });
  assert.equal(await ledger.reserve('other', 21), false);
  await ledger.settle('request', { kind: 'known', micros: 70 });
  assert.equal(await ledger.reserve('other', 30), true);
  assert.equal(await ledger.reserve('overflow', 1), false);
});

test('minutes budget is separate from normal spending and carries uncertain costs across months', async () => {
  const { rollingRealAiBudget, realAiBudgetSummary } = await import('../apps/api/src/core/real-ai-budget');
  const store = memoryStore();
  let now = Date.parse('2026-12-31T14:59:00Z');
  const normal = rollingRealAiBudget(store, () => now, 200);
  const minutes = rollingRealAiBudget(store, () => now, 50, 'minutes');
  assert.equal(await normal.reserve('normal', 200), true);
  assert.equal(await normal.reserve('over', 1), false);
  assert.equal(await minutes.reserve('minutes', 50), true);
  await minutes.settle('minutes', { kind: 'unknown' });
  now = Date.parse('2026-12-31T15:01:00Z');
  assert.equal(await minutes.reserve('later', 1), false);
  assert.equal((await realAiBudgetSummary(store, () => now, 50, 'minutes')).held, 50);
  await minutes.settle('minutes', { kind: 'known', micros: 40 });
  assert.equal(await minutes.reserve('later', 10), true);
  assert.equal(await minutes.reserve('over', 1), false);
});

test('operator budget view exposes real estimates only to the operator', async () => {
  const { coreServer } = await import('../apps/api/src/core/http');
  const { phaseOneFixture, verifySynthetic } = await import('./p1-fixture');
  const fixture = await phaseOneFixture();
  const { rollingRealAiBudget } = await import('../apps/api/src/core/real-ai-budget');
  const ledger = rollingRealAiBudget(fixture.store, fixture.clock, 100);
  assert.equal(await ledger.reserve('request', 60), true);
  await ledger.settle('request', { kind: 'known', micros: 20 });
  const server = coreServer(fixture.store, { clock: fixture.clock, account: verifySynthetic,
    realBudgetLimit: 100, autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/admin/budget`;
    const read = (credential: string) => fetch(url, { headers: { Cookie: `kpn_local_session=${credential}` } });
    assert.equal((await read(fixture.host.credential)).status, 403);
    const result = await read(fixture.operator.credential);
    assert.equal(result.status, 200);
    const body = await result.json() as { realAi: { limit: number; held: number; estimatedSpent: number; remaining: number } };
    assert.deepEqual({ ...body.realAi, month: undefined }, { month: undefined, limit: 100, held: 0, estimatedSpent: 20, remaining: 80 });
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
