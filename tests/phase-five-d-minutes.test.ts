import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetingSharedMock } from '@kpn/ai-mock';
import type { MeetingSharedProvider, MeetingSharedRequest } from '@kpn/contracts';
import { budgetKey, reservationKey, settleMock } from '../apps/api/src/core/budget';
import type { BudgetEntry } from '../apps/api/src/core/budget';
import { minutesService } from '../apps/api/src/core/minutes';
import type { Ledger, Room } from '../apps/api/src/core/models';
import { aiKey, ledgerKey, minutesKey, roomKey } from '../apps/api/src/core/rooms';
import { memoryStore } from '../apps/api/src/core/store';
import type { Store } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

type Stage = 'reserved' | 'context' | 'dispatching' | 'received';
const syntheticText = '会場は検討中です。宿題は合成の見積もりです。';

async function setup(generate?: MeetingSharedProvider['generateShared']) {
  const memory = memoryStore();
  const calls: MeetingSharedRequest[] = [];
  let failPublication = false;
  let interrupt: { stage: Stage; run: () => Promise<unknown> } | undefined;
  const store: Store = { ...memory, async transact<T>(...args: Parameters<typeof memory.transact<T>>) {
    let stage: Stage | undefined;
    const result = await memory.transact(args[0], async (records, reads) => {
      const mutation = await args[1](records, reads);
      const key = args[0].find(value => value.startsWith('minutes/'));
      if (key && args[0].includes(budgetKey) && args[0].includes(aiKey(key.slice('minutes/'.length)))) {
        const record = mutation.writes?.[key] as { job?: { stage: Stage } } | undefined;
        stage = record?.job?.stage;
        if (typeof mutation.value === 'object' && mutation.value && 'input' in mutation.value) stage = 'context';
        if (!mutation.writes && mutation.value === true && calls.length) stage = 'received';
      }
      if (failPublication && key && Object.entries(mutation.writes ?? {}).some(([storage, value]) =>
        storage.startsWith('budgetreservations/') && (value as BudgetEntry | null)?.status === 'settled')) {
        throw new Error('synthetic-atomic-commit-failure');
      }
      return mutation;
    });
    if (interrupt && stage === interrupt.stage) {
      const { run } = interrupt;
      interrupt = undefined;
      await run();
    }
    return result;
  } };
  const fixture = await phaseOneFixture(store);
  const { host, roomId, clock } = fixture;
  const provider: MeetingSharedProvider = {
    generateShared(input, signal) {
      calls.push(structuredClone(input));
      return (generate ?? meetingSharedMock().generateShared)(input, signal);
    }
  };
  const service = minutesService(store, clock, provider);
  const read = () => service.access(roomId, host, 'read') as Promise<{
    version: number; state: string; aiStatus?: string; text?: string; source?: string
  }>;
  const end = () => fixture.operate(host, 'state', { action: 'end' });
  const revoke = async () => fixture.operate(host, 'consent', { version: (await fixture.status()).consentVersion, accept: false });
  const entries = () => store.transact([], async (_records, reads) => ({
    value: [...(await reads.page('budgetreservations', { limit: 100 })).values()]
      .map(entry => entry as BudgetEntry).filter(entry => entry.purpose === 'minutes')
  }));
  const process = () => service.process(roomId);
  const update = <T extends object>(key: string, change: (record: T) => void) =>
    store.transact([key], records => {
      const record = records.get(key) as T;
      change(record);
      return { value: null, writes: { [key]: record } };
    });

  await fixture.prepare();
  const capture = await fixture.pair();
  await capture.send([capture.event({ text: syntheticText, state: 'final', finalReason: 'idle' })]);
  return { ...fixture, calls, read, end, revoke, entries, process, service, provider, update,
    interruptAt(stage: Stage, run: () => Promise<unknown>) { interrupt = { stage, run }; },
    injectPublicationFailure() { failPublication = true; },
    assertReached() { assert.equal(interrupt, undefined); }
  };
}

test('R09/R15 ended minutes reserve once, generate once and settle once across workers and retry', async () => {
  const f = await setup();
  await f.end();
  const restarted = minutesService(f.store, f.clock, f.provider);
  await Promise.all([f.process(), restarted.process(f.roomId)]);
  const published = await f.read();
  await restarted.process(f.roomId);
  assert.deepEqual(await f.read(), published);
  assert.equal(published.source, 'mock');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.purpose, 'minutes');
  assert.equal(f.calls[0]?.context[0]?.text, syntheticText);
  const entries = await f.entries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.id, f.calls[0]?.reservationId);
  assert.equal(entries[0]?.status, 'settled');
});

test('R09/R10/R12 withdrawal before end keeps shared viewing, manual minutes and deletion', async () => {
  const f = await setup();
  await f.revoke();
  await f.end();
  await f.process();
  const refused = await f.read();
  assert.equal(refused.aiStatus, 'refused');
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await f.entries(), []);
  assert.match(JSON.stringify(await f.rooms.view(f.roomId, f.host, 'snapshot')), /会場は検討中/);
  await assert.rejects(f.service.access(f.roomId, f.host, 'regenerate', { expectedVersion: refused.version }), { status: 403 });
  await f.service.access(f.roomId, f.host, 'edit', { expectedVersion: refused.version, text: '# 合成手動議事録', confirmed: true });
  assert.equal((await f.read()).aiStatus, 'manual');
  assert.equal((await f.read()).text, '# 合成手動議事録');
  await f.operate(f.host, 'delete', {});
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  await assert.rejects(f.read, { status: 404 });
});

test('R16 renewed consent allows only the new capture generation into the provider', async () => {
  const f = await setup();
  await f.revoke();
  await f.prepare('resume');
  const capture = await f.pair();
  await capture.send([capture.event({ text: '合成の新世代', state: 'final', finalReason: 'idle' })]);
  await f.end();
  await f.process();
  assert.deepEqual(f.calls[0]?.context.map(line => line.text), ['合成の新世代']);
});

type Setup = Awaited<ReturnType<typeof setup>>;
const preDispatch: { name: string; stage: Stage; change: (f: Setup) => Promise<unknown>; inaccessible?: boolean }[] = [
  { name: 'withdrawal after reservation', stage: 'reserved', change: f => f.revoke() },
  { name: 'consent version change after context', stage: 'context',
    change: f => f.update<Room>(roomKey(f.roomId), room => { room.consentVersion++; }) },
  { name: 'quarantine immediately before provider', stage: 'dispatching', inaccessible: true,
    change: f => f.update<Room>(roomKey(f.roomId), room => { room.state = 'quarantined'; }) },
  { name: 'retention deadline before provider', stage: 'dispatching', inaccessible: true,
    change: async f => {
      await f.update<Ledger>(ledgerKey(f.roomId), ledger => { ledger.expires = f.clock() + 1; });
      f.advance(1);
    } },
  { name: 'deletion before provider', stage: 'dispatching', inaccessible: true,
    change: async f => { await f.operate(f.host, 'delete', {}); await f.lifecycle.deleteRoom(f.operator, f.roomId); } },
  { name: 'budget reservation released before provider', stage: 'dispatching',
    change: async f => {
      const entry = (await f.entries())[0]!;
      await f.store.transact([budgetKey, reservationKey(entry.id)], (records, reads) =>
        settleMock(records, reads, entry.id, 'not-dispatched'));
    } }
];

for (const { name, stage, change, inaccessible } of preDispatch) {
  test('R09/R12/R15/R16 no dispatch after ' + name, async () => {
    const f = await setup();
    await f.end();
    f.interruptAt(stage, () => change(f));
    await f.process();
    f.assertReached();
    assert.equal(f.calls.length, 0);
    assert.deepEqual((await f.entries()).map(entry => entry.status), ['released']);
    if (inaccessible) await assert.rejects(f.read, { status: name === 'deletion before provider' ? 404 : 410 });
    else {
      assert.equal((await f.read()).aiStatus, 'revoked');
      assert.equal((await f.read()).text, '');
    }
  });
}

test('R12 no publication at the retention deadline during provider execution', async () => {
  const f = await setup(async (input, signal) => {
    f.advance(10);
    return meetingSharedMock().generateShared(input, signal);
  });
  await f.end();
  await f.update<Ledger>(ledgerKey(f.roomId), ledger => { ledger.expires = f.clock() + 10; });
  await f.process();
  assert.equal(f.calls.length, 1);
  assert.deepEqual((await f.entries()).map(entry => entry.status), ['settled']);
  await assert.rejects(f.read, { status: 410 });
  const record = await f.store.transact([minutesKey(f.roomId)], records => ({ value: records.get(minutesKey(f.roomId)) }));
  assert.doesNotMatch(JSON.stringify(record), /Mock AI|会場は検討中/);
});

for (const change of ['quarantine', 'job expiry', 'manual edit'] as const) {
  test('R09/R16 check authorization again after receipt, before publication: ' + change, async () => {
    const f = await setup();
    await f.end();
    f.interruptAt('received', async () => {
      if (change === 'quarantine') await f.update<Room>(roomKey(f.roomId), room => { room.state = 'quarantined'; });
      if (change === 'job expiry') f.advance(12000);
      if (change === 'manual edit') await f.service.access(f.roomId, f.host, 'edit', {
        expectedVersion: (await f.read()).version, text: '実行中に手動記入', confirmed: true
      });
    });
    await f.process();
    f.assertReached();
    assert.equal(f.calls.length, 1);
    assert.deepEqual((await f.entries()).map(entry => entry.status), ['settled']);
    if (change === 'quarantine') {
      await assert.rejects(f.read, { status: 410 });
      const record = await f.store.transact([minutesKey(f.roomId)], records => ({ value: records.get(minutesKey(f.roomId)) }));
      assert.doesNotMatch(JSON.stringify(record), /Mock AI|会場は検討中/);
    } else if (change === 'manual edit') assert.equal((await f.read()).text, '実行中に手動記入');
    else {
      assert.equal((await f.read()).aiStatus, 'revoked');
      assert.equal((await f.read()).text, '');
    }
  });
}

test('R15 minutes without an accepted reservation never reach the provider', async () => {
  const f = await setup();
  await f.lifecycle.budget(f.operator, 'reserve', { id: 'ceiling', maximum: 405_000_000, purpose: 'minutes', rateVersion: 'synthetic' });
  await f.end();
  await f.process();
  assert.equal((await f.read()).aiStatus, 'budget');
  assert.equal(f.calls.length, 0);
  assert.equal((await f.entries()).length, 1);
});

test('R09/R15 provider failure retains uncertain usage and keeps minutes editable without retry', async () => {
  const f = await setup(async () => { throw new Error('synthetic-provider-failure'); });
  await f.end();
  await f.process();
  await f.process();
  assert.equal(f.calls.length, 1);
  assert.deepEqual((await f.entries()).map(entry => entry.status), ['pending']);
  const draft = await f.read();
  assert.equal(draft.aiStatus, 'failed');
  assert.equal(draft.source, 'structured');
  await f.service.access(f.roomId, f.host, 'edit', { expectedVersion: draft.version, text: '人による確認', confirmed: false });
  assert.equal((await f.read()).source, 'human');
});

test('R09/R16 ended data predating the minutes consent evidence is manual-only', async () => {
  const f = await setup();
  await f.end();
  await f.update<Room>(roomKey(f.roomId), room => { delete room.minutesConsent; });
  await f.process();
  assert.equal((await f.read()).aiStatus, 'refused');
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await f.entries(), []);
});

test('R09/R15 failure between minutes publication and budget commit leaves both uncommitted', async () => {
  const f = await setup();
  await f.end();
  f.injectPublicationFailure();
  await assert.rejects(f.process(), /synthetic-atomic-commit-failure/);
  assert.equal((await f.read()).state, 'running');
  assert.equal((await f.entries())[0]?.status, 'reserved');
  f.advance(12001);
  await f.process();
  assert.equal((await f.read()).aiStatus, 'revoked');
  assert.equal((await f.entries())[0]?.status, 'pending');
  assert.equal(f.calls.length, 1);
});
