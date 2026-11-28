import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { meetingSharedMock, meetingPrivateMock } from '@kpn/ai-mock';
import type { BudgetSummary, BudgetEvidence } from '@kpn/contracts';
import { budgetKey, budgetService, initialBudgetSettings, recordSyntheticBudgetEvidence, reservationKey, settleMock } from '../apps/api/src/core/budget';
import type { BudgetEntry } from '../apps/api/src/core/budget';
import { privateMeetingAi } from '../apps/api/src/core/ai-private';
import { sharedMeetingAi } from '../apps/api/src/core/ai-shared';
import { coreServer } from '../apps/api/src/core/http';
import { day } from '../apps/api/src/core/rooms';
import { memoryStore } from '../apps/api/src/core/store';
import type { Store } from '../apps/api/src/core/store';
import type { RequestIdentity } from '../apps/api/src/core/models';
import { phaseOneFixture, verifySynthetic } from './p1-fixture';

const nov = '2026-11';
const dec = '2026-12';
const rollover = Date.parse('2026-11-30T15:00:00.000Z');
const yen = 1_000_000;
const manual = (id: string, maximum = yen, purpose = 'support') => ({ id, maximum, purpose, rateVersion: 'synthetic' });
const known = (reservationId: string, actual: number, billingMonth: string | null = nov): BudgetEvidence => ({
  reservationId, actual, usageMonth: nov, billingMonth, reference: reservationId + '-' + (billingMonth ?? 'unknown'),
  kind: 'synthetic', rateVersion: 'synthetic', outcome: 'known'
});
const reconciliation = (proof: BudgetEvidence, operationId: string, outcome = proof.outcome as string) => ({
  id: proof.reservationId, operationId, outcome, actual: proof.outcome === 'known' ? proof.actual : null,
  evidenceKind: 'synthetic', evidenceRef: proof.reference, confirm: true
});
async function setup(store = memoryStore()) {
  const f = await phaseOneFixture(store, rollover - 600_000);
  return {
    ...f,
    reserve: (id: string, maximum?: number, purpose?: string) => f.lifecycle.budget(f.operator, 'reserve', manual(id, maximum, purpose)),
    summary: () => f.lifecycle.budget(f.operator, 'view') as Promise<BudgetSummary>,
    moveTo: (time: number) => f.advance(time - f.clock()),
    restartOperator: () => f.rooms.login({ email: 'operator@example.invalid', password: 'synthetic-password' })
  };
}

test('Q-02 active month supports more than 2,000 small reservations and fixed-size reads', async () => {
  const memory = memoryStore();
  const max = { entry: 0, aggregate: 0, header: 0, audit: 0, evidence: 0 };
  const stats: [number, number][] = [];
  const store: Store = { ...memory, transact: (keys, run) => memory.transact(keys, async (records, reads) => {
    let points = keys.length;
    const result = await run(records, { ...reads, get: async ids => {
      points += ids.length;
      return reads.get(ids);
    } });
    const writes = Object.entries(result.writes ?? {});
    stats.push([points, writes.length]);
    for (const [key, value] of writes) {
      const bytes = Buffer.byteLength(JSON.stringify(value));
      if (key === budgetKey) max.header = Math.max(max.header, bytes);
      if (key.startsWith('budgetmonths/')) max.aggregate = Math.max(max.aggregate, bytes);
      if (key.startsWith('budgetreservations/')) max.entry = Math.max(max.entry, bytes);
      if (key.startsWith('budgetoperations/')) max.audit = Math.max(max.audit, bytes);
      if (key.startsWith('budgetevidence/')) max.evidence = Math.max(max.evidence, bytes);
    }
    return result;
  }) };
  const f = await setup(store);
  for (let i = 0; i < 2050; i++) await f.reserve('small-' + i, 1);
  assert.deepEqual(stats.at(-1), [4, 3]);
  assert.equal((await f.summary()).reserved, 2050);
  assert.deepEqual(stats.at(-1), [3, 0]);
  const proof = known('small-0', 1);
  await recordSyntheticBudgetEvidence(f.store, proof);
  await f.lifecycle.budget(f.operator, 'settle', reconciliation(proof, 'small-settlement'));
  assert.deepEqual(stats.at(-1), [6, 4]);
  assert(Object.values(max).every(bytes => bytes < 1024));
  console.log('budget JSON payload bytes with 2,050 entries', max);
});

test('month-end concurrent reservations and settlements retain exposure across JST rollover', async () => {
  const f = await setup();
  f.moveTo(rollover - 20);
  const race = await Promise.allSettled([f.reserve('a', 200 * yen), f.reserve('b', 200 * yen)]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  const [first] = race.flatMap(result => result.status === 'fulfilled' ? [result.value as BudgetEntry] : []);
  assert.equal(first?.month, nov);
  await f.reserve('other', 170 * yen);
  const a = known(first!.id, 150 * yen);
  const b = known('other', 80 * yen, dec);
  await Promise.all([recordSyntheticBudgetEvidence(f.store, a), recordSyntheticBudgetEvidence(f.store, b)]);
  await Promise.all([
    f.lifecycle.budget(f.operator, 'settle', reconciliation(a, 'late-nov')),
    Promise.resolve().then(() => {
      f.moveTo(rollover);
      return f.lifecycle.budget(f.operator, 'settle', reconciliation(b, 'late-dec'));
    })
  ]);
  const current = await f.summary();
  assert.deepEqual([current.month, current.actual, current.usageActual, current.retained, current.carryover], [dec, 80 * yen, 0, 0, 0]);
  const prior = await budgetService(f.store, () => rollover - 1)(f.operator, 'view') as BudgetSummary;
  assert.deepEqual([prior.actual, prior.usageActual], [150 * yen, 230 * yen]);
});

test('known cost without billing month remains as debt and later posts once to the billed month', async () => {
  const f = await setup();
  await f.reserve('unbilled', 12 * yen);
  const proof = { ...known('unbilled', 10 * yen, null), input: 6 * yen, output: 4 * yen };
  await recordSyntheticBudgetEvidence(f.store, proof);
  const request = reconciliation(proof, 'known-unbilled');
  const first = await f.lifecycle.budget(f.operator, 'settle', request);
  assert.deepEqual(await f.lifecycle.budget(f.operator, 'settle', request), first);
  f.moveTo(rollover);
  const { actual, pending, carryover, reconciliationCount } = await f.summary();
  assert.deepEqual([actual, pending, carryover, reconciliationCount], [0, 10 * yen, 10 * yen, 1]);
  const bill = known('unbilled', 10 * yen, dec);
  await recordSyntheticBudgetEvidence(f.store, bill);
  await f.lifecycle.budget(f.operator, 'settle', reconciliation(bill, 'billed-later'));
  const billed = await f.summary();
  assert.deepEqual([billed.actual, billed.carryover, billed.reconciliationCount, billed.aiInput, billed.aiOutput], [10 * yen, 0, 0, 6 * yen, 4 * yen]);
  await assert.rejects(f.lifecycle.budget(f.operator, 'settle', reconciliation(bill, 'repost')), { status: 409 });
});

test('reservation and reconciliation replay reject changes to amount, purpose, rate or operation', async () => {
  const f = await setup();
  const first = await f.reserve('stable');
  assert.deepEqual(await f.reserve('stable'), first);
  for (const altered of [{ maximum: 2 }, { purpose: 'minutes' }, { rateVersion: 'different' }]) {
    await assert.rejects(f.lifecycle.budget(f.operator, 'reserve', { ...manual('stable'), ...altered }), { status: 409 });
  }
  const proof = known('stable', yen);
  await recordSyntheticBudgetEvidence(f.store, proof);
  const command = reconciliation(proof, 'settle-stable');
  const results = await Promise.all([f.lifecycle.budget(f.operator, 'settle', command), f.lifecycle.budget(f.operator, 'settle', command)]);
  assert.deepEqual(results[0], results[1]);
  await assert.rejects(f.lifecycle.budget(f.operator, 'settle', { ...command, actual: 2 }), { status: 409 });
  f.moveTo(rollover);
  assert.equal((await f.reserve('stable') as BudgetEntry).status, 'settled');
  assert.equal((await f.summary()).actual, 0);
});

test('S-02 HTTP rejects missing, mismatched, unconfirmed or unauthorized operation and arbitrary release', async () => {
  const f = await setup();
  await f.reserve('proof-target');
  await f.reserve('other-target');
  const proof = known('proof-target', yen);
  const command = reconciliation(proof, 'confirmed-1');
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, autoMaintenance: false, log: () => {} });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api';
  const send = (actor: RequestIdentity, body: object) => fetch(base + '/admin/budget/settle', {
    method: 'POST', headers: {
      'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173',
      Cookie: 'kpn_local_session=' + actor.credential, 'X-CSRF-Token': actor.csrf ?? ''
    }, body: JSON.stringify(body)
  });
  try {
    assert.equal((await send(f.operator, command)).status, 409);
    await recordSyntheticBudgetEvidence(f.store, proof);
    assert.equal((await send(f.operator, { ...command, confirm: false })).status, 400);
    assert.equal((await send(f.operator, { ...command, evidenceKind: 'invoice' })).status, 400);
    assert.equal((await send(f.operator, { ...command, actual: yen + 1 })).status, 409);
    assert.equal((await send(f.operator, { ...command, id: 'other-target' })).status, 409);
    assert.equal((await send(f.operator, { ...command, outcome: 'not-dispatched', actual: null })).status, 409);
    assert.equal((await send(f.host, command)).status, 403);
    assert.equal((await send({ credential: f.operator.credential }, command)).status, 403);
    assert.equal((await send(f.operator, command)).status, 200);
    assert.equal((await send(f.operator, command)).status, 200);
    assert.equal((await f.summary()).actual, yen);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('synthetic Provider overrun keeps its actual and stops new dispatch until verified acknowledgment', async () => {
  const f = await setup();
  await f.prepare();
  let calls = 0;
  let reservationId = '';
  const mock = meetingSharedMock();
  const shared = sharedMeetingAi(f.store, f.clock, { async generateShared(input, signal) {
    calls++;
    reservationId = input.reservationId;
    const output = await mock.generateShared(input, signal) as object;
    return { ...output, usage: 3 * yen, usageReceipt: {
      reservationId, rateVersion: input.rateVersion, reference: 'mock-overrun', input: yen, output: 2 * yen
    } };
  } });
  const run = (requestId: string) => shared.execute(f.roomId, f.host, 'support', { requestId, function: 'recap' });
  assert.equal((await run('overrun') as { status: string }).status, 'failed');
  const summary = await f.summary();
  assert.deepEqual([summary.actual, summary.aiInput, summary.aiOutput, summary.reconciliationCount,
    summary.warning, summary.stopped], [3 * yen, yen, 2 * yen, 1, true, true]);
  await assert.rejects(run('next'), { status: 429 });
  assert.equal(calls, 1);
  const proof = { ...known(reservationId, 3 * yen), rateVersion: initialBudgetSettings.rateVersion };
  await recordSyntheticBudgetEvidence(f.store, proof);
  const command = reconciliation(proof, 'overrun-confirmed', 'acknowledge');
  await f.lifecycle.budget(f.operator, 'settle', command);
  await f.lifecycle.budget(f.operator, 'settle', command);
  const confirmed = await f.summary();
  assert.deepEqual([confirmed.actual, confirmed.reconciliationCount, confirmed.stopped], [3 * yen, 0, false]);
});

test('Provider reply after midnight posts to its dispatch month while unresolved usage remains through rollover', async () => {
  const f = await setup();
  f.moveTo(rollover - 1000);
  const host = await f.rooms.login({ email: 'host@example.invalid', password: 'synthetic-password' });
  const operator = await f.restartOperator();
  await f.operate(host, 'designate', { memberId: null });
  const version = (await f.status(host)).consentVersion;
  await f.operate(host, 'consent', { version, accept: true });
  await f.operate(host, 'explain', { version, confirmed: true });
  await f.operate(host, 'state', { action: 'start' });
  const mock = meetingPrivateMock();
  const inputId: string[] = [];
  const service = privateMeetingAi(f.store, f.clock, { async generatePrivate(input, signal) {
    inputId.push(input.reservationId);
    if (input.requestId === 'late') {
      f.advance(1000);
      const held = await f.lifecycle.budget(operator, 'view') as BudgetSummary;
      assert.deepEqual([held.month, held.carryover], [dec, 250_000]);
      return { ...await mock.generatePrivate(input, signal) as object, usage: 20_000, usageReceipt: {
        reservationId: input.reservationId, rateVersion: input.rateVersion, reference: 'late-mock',
        input: 5_000, output: 15_000
      } };
    }
    return { ...await mock.generatePrivate(input, signal) as object, usage: 100, usageReceipt: {
      reservationId: 'misbound', rateVersion: input.rateVersion, reference: 'bad-link', input: 100, output: 0
    } };
  } });
  await service(f.roomId, host, { requestId: 'late', question: '本文の合成カナリア' });
  await assert.rejects(service(f.roomId, host, { requestId: 'unknown', question: '別の合成カナリア' }), { status: 503 });
  const entry = await f.lifecycle.budget(operator, 'lookup', inputId[0]!) as BudgetEntry;
  assert.deepEqual([entry.usageMonth, entry.billingMonth, entry.actual], [nov, nov, 20_000]);
  f.advance(32 * day);
  const later = await f.lifecycle.budget(await f.restartOperator(), 'view') as BudgetSummary;
  assert.deepEqual([later.actual, later.carryover, later.pending, later.reconciliationCount], [0, 250_000, 250_000, 1]);
  const restarted = privateMeetingAi(f.store, () => rollover + 1, { generatePrivate() {
    throw new Error('replay must not reach provider');
  } });
  await assert.rejects(restarted(f.roomId, host, { requestId: 'late', question: '本文の合成カナリア' }), { status: 409 });
});

test('migration resumes after failed commit and lost response, retaining debt and old IDs', async () => {
  const memory = memoryStore();
  let failure = '';
  const store: Store = { ...memory, async transact(keys, run) {
    const result = await memory.transact(keys, async (records, reads) => {
      const mutation = await run(records, reads);
      if (failure === 'before' && mutation.writes?.['control/budgetmigration']) throw new Error('failed-commit');
      return mutation;
    });
    if (failure === 'after') throw new Error('lost-response');
    return result;
  } };
  const f = await setup(store);
  const reservations = Array.from({ length: 201 }, (_, i) => ({
    ...manual('legacy-' + i, 1), month: '2026-10', status: i < 2 ? ['pending', 'reserved'][i] : 'settled',
    actual: i < 2 ? null : 1
  }));
  await store.transact([budgetKey], () => ({ value: null, writes: { [budgetKey]: { reservations } } }));
  assert.equal((await f.summary()).stopped, true);
  failure = 'before';
  await assert.rejects(f.lifecycle.budget(f.operator, 'migrate'), /failed-commit/);
  failure = 'after';
  await assert.rejects(f.lifecycle.budget(f.operator, 'migrate'), /lost-response/);
  failure = '';
  const restarted = budgetService(store, f.clock);
  assert.deepEqual(await restarted(f.operator, 'migrate'), { complete: false, migrated: 200 });
  assert.deepEqual(await restarted(f.operator, 'migrate'), { complete: true, migrated: 201 });
  assert.deepEqual(await restarted(f.operator, 'migrate'), { complete: true });
  const view = await f.summary();
  assert.deepEqual([view.migrating, view.pending, view.carryover, view.reconciliationCount], [false, 2, 2, 2]);
  await assert.rejects(restarted(f.operator, 'settle', {
    ...reconciliation({ ...manual('legacy-0'), reservationId: 'legacy-0', kind: 'synthetic',
      reference: 'unproved', outcome: 'not-dispatched' }, 'no-release')
  }), { status: 409 });
  const entry = await f.reserve('legacy-200', 1) as BudgetEntry;
  assert.equal(entry.actual, 1);
  assert.equal(entry.status, 'settled');
});

test('projected costs trigger warning at ¥400 and stop at ¥450 while protecting minutes and deletion', async () => {
  const f = await setup();
  await f.prepare();
  const ai = sharedMeetingAi(f.store, f.clock);
  await f.reserve('pre-warning', 355 * yen - 1);
  assert.equal((await f.summary()).warning, false);
  await f.reserve('at-warning', 1);
  assert.equal((await f.summary()).warning, true);
  const preStop = await f.summary();
  assert.deepEqual([preStop.infrastructureEstimate, preStop.contingency, preStop.safetyFund,
    preStop.remaining, preStop.minutesRemaining], [15 * yen, 15 * yen, 15 * yen, 35 * yen, 50 * yen]);
  await assert.rejects(f.reserve('too-much-with-infra', preStop.remaining + 1), { status: 429 });
  await f.reserve('normal-exact', preStop.remaining);
  let view = await f.summary();
  assert.deepEqual([view.remaining, view.stopped, view.minutesRemaining, view.minutesStopped], [0, true, 15 * yen, false]);
  assert.equal((await ai.read(f.roomId, f.host, 'ai-limits') as { stopped: boolean }).stopped, view.stopped);
  await assert.rejects(ai.execute(f.roomId, f.host, 'support', { requestId: 'unavailable', function: 'recap' }), { status: 429 });
  await f.reserve('minutes-exact', 15 * yen, 'minutes');
  view = await f.summary();
  assert.deepEqual([view.ceiling, view.target, view.minutesRemaining, view.minutesStopped], [450 * yen, 500 * yen, 0, true]);
  await f.operate(f.host, 'state', { action: 'end' });
  await f.rooms.view(f.roomId, f.host, 'snapshot');
  await f.operate(f.host, 'delete', {});
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
});

test('new budget settings are versioned and admitted work keeps its original rate', async () => {
  const f = await setup();
  const before = await f.summary();
  const command = { expectedVersion: before.settings.version, settings: {
    ...before.settings, version: 'changed', rateVersion: 'mock-rate-2', estimateVersion: 'synthetic-high',
    infrastructure: { ...before.settings.infrastructure, 'cloud-run': 300 * yen }
  } };
  await f.lifecycle.budget(f.operator, 'settings', command);
  await f.lifecycle.budget(f.operator, 'settings', command);
  await assert.rejects(f.lifecycle.budget(f.operator, 'settings', { ...command, settings: { ...command.settings, stopAt: 490 * yen } }), { status: 409 });
  await assert.rejects(f.lifecycle.budget(f.operator, 'settings', {
    expectedVersion: command.settings.version, settings: { ...command.settings, version: initialBudgetSettings.version }
  }), { status: 409 });
  await f.prepare();
  let reserved = '';
  const mock = meetingPrivateMock();
  const privateAsk = privateMeetingAi(f.store, f.clock, { async generatePrivate(input, signal) {
    reserved = input.reservationId;
    assert.equal(input.rateVersion, 'mock-rate-2');
    return mock.generatePrivate(input, signal);
  } });
  await privateAsk(f.roomId, f.host, { requestId: 'new-rate', question: '合成質問' });
  const booked = await f.lifecycle.budget(f.operator, 'lookup', reserved) as BudgetEntry;
  assert.deepEqual([booked.rateVersion, booked.settingsVersion], ['mock-rate-2', 'changed']);
});

test('trusted pending and release transitions are idempotent and require evidence for operator release', async () => {
  const f = await setup();
  await f.prepare();
  let id = '';
  const mock = meetingPrivateMock('unknown-usage');
  const ask = privateMeetingAi(f.store, f.clock, { generatePrivate(input, signal) {
    id = input.reservationId;
    return mock.generatePrivate(input, signal);
  } });
  await ask(f.roomId, f.host, { requestId: 'unknown', question: '合成質問' });
  const settle = (result: 'unknown' | 'not-dispatched') =>
    f.store.transact([budgetKey, reservationKey(id)], (records, reads) => settleMock(records, reads, id, result));
  assert.equal((await settle('unknown')).status, 'pending');
  await assert.rejects(settle('not-dispatched'), { status: 409 });
  const evidence: BudgetEvidence = { reservationId: id, reference: 'unsent-proof', outcome: 'not-dispatched', kind: 'synthetic',
    rateVersion: initialBudgetSettings.rateVersion };
  const command = reconciliation(evidence, 'release');
  await assert.rejects(f.lifecycle.budget(f.operator, 'settle', command), { status: 409 });
  await recordSyntheticBudgetEvidence(f.store, evidence);
  const released = await f.lifecycle.budget(f.operator, 'settle', command) as BudgetEntry;
  assert.equal(released.status, 'released');
  assert.deepEqual(await f.lifecycle.budget(f.operator, 'settle', command), released);
  assert.equal((await f.summary()).retained, 0);
});

test('operator can record a documented overrun but cannot resize or overwrite it', async () => {
  const f = await setup();
  await f.reserve('manual-overrun', 10);
  const proof = known('manual-overrun', 20);
  const cmd = reconciliation(proof, 'overrun-op');
  await recordSyntheticBudgetEvidence(f.store, proof);
  await f.lifecycle.budget(f.operator, 'settle', cmd);
  assert.equal((await f.summary()).actual, 20);
  assert.equal((await f.summary()).stopped, true);
  await assert.rejects(f.lifecycle.budget(f.operator, 'settle', { ...cmd, operationId: 'rewrite', actual: 10 }), { status: 409 });
});

test('a reservation and dispatch claim made before midnight can incur new-month usage', async () => {
  const memory = memoryStore();
  const crossMidnight = () => f.advance(1);
  const store: Store = { ...memory, async transact(keys, run) {
    let claimed = false;
    const result = await memory.transact(keys, async (records, reads) => {
      const mutation = await run(records, reads);
      claimed = Object.entries(mutation.writes ?? {}).some(([key, value]) => key.startsWith('budgetreservations/') &&
        !!(value as BudgetEntry | null)?.claimMonth && !(records.get(key) as BudgetEntry | undefined)?.claimMonth);
      return mutation;
    });
    if (claimed) crossMidnight();
    return result;
  } };
  const f = await setup(store);
  f.moveTo(rollover - 1);
  await f.prepare();
  const mock = meetingPrivateMock();
  let reservationId = '';
  const service = privateMeetingAi(store, f.clock, { async generatePrivate(input, signal) {
    reservationId = input.reservationId;
    return { ...await mock.generatePrivate(input, signal) as object, usage: 1,
      usageReceipt: { reservationId, rateVersion: input.rateVersion, reference: 'midnight', input: 1, output: 0 } };
  } });
  await service(f.roomId, f.host, { requestId: 'new-month-dispatch', question: '合成質問' });
  const entry = await f.lifecycle.budget(f.operator, 'lookup', reservationId) as BudgetEntry;
  assert.deepEqual([entry.month, entry.claimMonth, entry.usageMonth, entry.billingMonth], [nov, nov, dec, dec]);
  assert.deepEqual([(await f.summary()).actual, (await f.summary()).carryover], [1, 0]);
});
