import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { MeetingAnswer } from '@kpn/contracts';
import { meetingSharedMock } from '@kpn/ai-mock';
import { privateMeetingAi } from '../apps/api/src/core/ai-private';
import { sharedMeetingAi } from '../apps/api/src/core/ai-shared';
import { budgetKey, recordSyntheticBudgetEvidence } from '../apps/api/src/core/budget';
import { minutesService } from '../apps/api/src/core/minutes';
import { roomKey } from '../apps/api/src/core/rooms';
import type { Room } from '../apps/api/src/core/models';
import { memoryStore } from '../apps/api/src/core/store';
import type { Store } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

test('P5C R05 designated private provider receives a per-run marker, but shared views and writes exclude it', async () => {
  const marker = 'P5C-' + randomUUID();
  const answerMarker = 'P5C-answer-' + randomUUID();
  const selected = '共有を選択した合成文';
  const memory = memoryStore();
  const writes: object[] = [];
  const store: Store = { ...memory, transact<T>(...args: Parameters<typeof memory.transact<T>>) {
    return memory.transact(args[0], async (records, reads) => {
      const result = await args[1](records, reads);
      if (result.writes) writes.push(structuredClone(result.writes));
      return result;
    });
  } };
  const f = await phaseOneFixture(store);
  const owner = await f.join();
  const other = await f.join();
  for (const member of [owner, other]) await f.operate(f.host, 'approve', { memberId: member.memberId });
  await f.prepare('start', [owner, other]);
  const capture = await f.pair();
  await capture.send([capture.event({ state: 'final', finalReason: 'idle', text: '合成会議の決定は保留です。' })]);

  let privateCalls = 0;
  const ask = privateMeetingAi(store, f.clock, {
    async generatePrivate(input) {
      privateCalls++;
      assert.equal(input.question, marker);
      return { status: 'ok', scope: 'private', requestId: input.requestId, usage: 0, certainty: 'limited', topic: null,
        items: [{ kind: 'proposal', text: answerMarker, refs: [], assigneeId: null, dueAt: null, suggestedAgendaStatus: null }] };
    }
  });
  const answer = await ask(f.roomId, owner, { requestId: marker, question: marker });
  assert.equal(answer.requestId, marker);
  assert.equal(answer.items[0]?.text, answerMarker);
  assert.equal(privateCalls, 1);

  const sharedProvider = meetingSharedMock();
  let sharedCalls = 0;
  const shared = sharedMeetingAi(store, f.clock, {
    generateShared(input, signal) {
      sharedCalls++;
      for (const canary of [marker, answerMarker]) assert.ok(!JSON.stringify(input).includes(canary));
      return sharedProvider.generateShared(input, signal);
    }
  });
  await shared.runPeriodic(f.roomId, f.host);
  await shared.execute(f.roomId, other, 'support', { requestId: 'support', function: 'recap' });
  assert.equal(sharedCalls, 2);
  await shared.edit(f.roomId, owner, 'share', {
    opId: 'share', selectedText: selected, confirmation: 'all-participants'
  });
  const views = [];
  for (const reader of [other, f.host]) {
    const thread = await shared.read(f.roomId, reader, 'shared');
    assert.ok(JSON.stringify(thread).includes(selected));
    views.push(thread, await shared.read(f.roomId, reader, 'agenda'),
      await shared.read(f.roomId, reader, 'timeline'));
  }
  views.push(await f.lifecycle.budget(f.operator, 'view'), await f.lifecycle.report(f.operator));
  await f.operate(f.host, 'state', { action: 'end' });
  let minutesInput: unknown;
  const minutes = minutesService(store, f.clock, {
    generateShared(input, signal) {
      minutesInput = input;
      return sharedProvider.generateShared(input, signal);
    }
  });
  await minutes.process(f.roomId);
  views.push(await minutes.access(f.roomId, f.host, 'read'));
  assert.ok(minutesInput, 'minutes provider was called');
  for (const canary of [marker, answerMarker]) {
    assert.ok(!JSON.stringify([views, writes, minutesInput]).includes(canary), 'private marker crossed a shared or durable boundary');
  }
});

test('P5C Q-01 fixed clock: same-text final revision restores validated evidence without provider usage', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  const first = capture.event({ text: '話題：会場。確定した合成字幕です。', state: 'final', finalReason: 'idle' });
  await capture.send([first]);
  const provider = meetingSharedMock();
  let calls = 0;
  const shared = sharedMeetingAi(f.store, f.clock, { generateShared(input, signal) {
    calls++;
    return provider.generateShared(input, signal);
  } });
  await shared.runPeriodic(f.roomId, f.host);
  const timeline = () => shared.read(f.roomId, f.host, 'timeline') as Promise<{
    summary: MeetingAnswer | null; topics: { id: string }[]; coverage: { reason: string };
  }>;
  assert.ok((await timeline()).summary);
  const revision = { ...first, seq: first.seq + 1, revision: first.revision + 1 };
  const before = (await timeline()).summary!.topic!.refs[0]!;
  await capture.send([revision]);
  assert.equal((await timeline()).summary, null);
  assert.equal((await timeline()).coverage.reason, 'correction');
  await assert.rejects(shared.read(f.roomId, f.host, 'evidence', before), { status: 404 });
  f.advance(120_000);
  const key = roomKey(f.roomId);
  await f.store.transact([key], records => {
    const room = records.get(key) as Room;
    const capture = room.captures.at(-1)!;
    capture.lease = f.clock() + 20_000;
    capture.expires = f.clock() + 120_000;
    return { value: null, writes: { [key]: room } };
  });
  assert.deepEqual(await shared.runPeriodic(f.roomId, f.host), { skipped: 'evidence-rebound' });
  const recovered = await timeline();
  const ref = recovered.summary!.topic!.refs[0]!;
  assert.deepEqual(ref, { ...before, seq: revision.seq, revision: revision.revision });
  await shared.read(f.roomId, f.host, 'evidence', ref);
  assert.equal(recovered.topics.length, 1);
  assert.equal(recovered.coverage.reason, 'current');
  await capture.send([revision]);
  assert.deepEqual(await shared.runPeriodic(f.roomId, f.host), { skipped: 'no-final-change' });
  assert.equal(calls, 1);
});

test('Q-02 2,000 settled legacy reservations migrate and do not block the new JST month', async () => {
  const f = await phaseOneFixture();
  const reservations = Array.from({ length: 2000 }, (_, i) => ({
    id: 'historical-' + i, maximum: 250_000, purpose: 'support', rateVersion: 'mock-p3-summary',
    month: '2026-10', status: 'settled', actual: 250_000
  }));
  console.log('legacy budget JSON payload bytes', Buffer.byteLength(JSON.stringify({ reservations })));
  await f.store.transact([budgetKey], () => ({ value: null, writes: { [budgetKey]: { reservations } } }));
  const reserve = () => f.lifecycle.budget(f.operator, 'reserve', {
    id: 'new-month', maximum: 250_000, purpose: 'support', rateVersion: 'synthetic'
  });
  await assert.rejects(reserve(), { status: 503 });
  for (let page = 0; page < 20; page++) {
    assert.deepEqual(await f.lifecycle.budget(f.operator, 'migrate'), { complete: page === 19, migrated: (page + 1) * 100 });
  }
  assert.match(JSON.stringify(await reserve()), /"status":"reserved"/);
  const view = await f.lifecycle.budget(f.operator, 'view') as { stopped: boolean; actual: number; retained: number };
  assert.deepEqual([view.stopped, view.actual, view.retained], [false, 0, 250_000]);
  const replay = await f.lifecycle.budget(f.operator, 'reserve', {
    id: 'historical-0', maximum: 250_000, purpose: 'support', rateVersion: 'mock-p3-summary'
  });
  assert.match(JSON.stringify(replay), /"status":"settled"/);
  await recordSyntheticBudgetEvidence(f.store, {
    reservationId: 'new-month', rateVersion: 'synthetic', kind: 'synthetic', reference: 'new-month-proof',
    outcome: 'known', actual: 1, usageMonth: '2026-11', billingMonth: '2026-11'
  });
  await f.lifecycle.budget(f.operator, 'settle', {
    id: 'new-month', operationId: 'new-month-settled', evidenceKind: 'synthetic',
    evidenceRef: 'new-month-proof', outcome: 'known', actual: 1, confirm: true
  });
  f.advance(Date.parse('2026-11-30T15:00:00.000Z') - f.clock());
  const nextOperator = await f.rooms.login({ email: 'operator@example.invalid', password: 'synthetic-password' });
  const next = await f.lifecycle.budget(nextOperator, 'reserve', {
    id: 'after-2001-settled', maximum: 250_000, purpose: 'support', rateVersion: 'synthetic'
  });
  assert.match(JSON.stringify(next), /"month":"2026-12","feature":"legacy"/);

});

test('P5C fixed clock: two shared service instances reserve and dispatch one periodic window', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  await capture.send([capture.event({ state: 'final', finalReason: 'idle', text: '話題：会場。合成字幕です。' })]);
  const mock = meetingSharedMock();
  let calls = 0;
  const provider = {
    generateShared(...args: Parameters<typeof mock.generateShared>) {
      calls++;
      return mock.generateShared(...args);
    }
  };
  const first = sharedMeetingAi(f.store, f.clock, provider);
  const second = sharedMeetingAi(f.store, f.clock, provider);
  const jobs = await Promise.all([first.runPeriodic(f.roomId, f.host), second.runPeriodic(f.roomId, f.host)]);
  assert.equal(calls, 1);
  assert.equal((jobs[0] as { jobId: string }).jobId, (jobs[1] as { jobId: string }).jobId);
  const budget = await f.lifecycle.budget(f.operator, 'view') as { counts: Record<string, number> };
  assert.equal(budget.counts.summary, 1);
});
