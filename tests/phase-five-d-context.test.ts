import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetingSharedMock } from '@kpn/ai-mock';
import type { MeetingAnswer, MeetingSharedRequest } from '@kpn/contracts';
import { sharedMeetingAi } from '../apps/api/src/core/ai-shared';
import { initialBudgetSettings } from '../apps/api/src/core/budget';
import { minutesService } from '../apps/api/src/core/minutes';
import { roomKey } from '../apps/api/src/core/rooms';
import type { Room } from '../apps/api/src/core/models';
import { phaseOneFixture } from './p1-fixture';

type Fixture = Awaited<ReturnType<typeof phaseOneFixture>>;
async function advance(f: Fixture, ms: number) {
  f.advance(ms);
  const key = roomKey(f.roomId);
  await f.store.transact([key], records => {
    const room = records.get(key) as Room;
    const capture = room.captures.at(-1)!;
    capture.lease = f.clock() + 20_000;
    capture.expires = f.clock() + 120_000;
    return { value: null, writes: { [key]: room } };
  });
}

function projection(ai: ReturnType<typeof sharedMeetingAi>, f: Fixture) {
  return ai.read(f.roomId, f.host, 'timeline') as Promise<{
    summary: MeetingAnswer | null;
    coverage: { reason: string; checkpoint: number; pending: { count: number; bytes: number; oldest: string };
      positions: { acceptedSeq: number; finalSeq: number }[]; lastWindow: { selected: number; received: number } };
    processed: { seq: number }[];
  }>;
}

test('P5D-C warning holds a 240s cadence, overload is retained and support uses the latest caption', async () => {
  const f = await phaseOneFixture();
  const settings = initialBudgetSettings;
  await f.lifecycle.budget(f.operator, 'settings', { expectedVersion: settings.version,
    settings: { ...settings, version: 'warning-for-context', warningAt: 1 } });
  await f.prepare();
  const capture = await f.pair();
  const provider = meetingSharedMock();
  const inputs: MeetingSharedRequest[] = [];
  const ai = sharedMeetingAi(f.store, f.clock, { generateShared(input, signal) {
    inputs.push(input);
    return provider.generateShared(input, signal);
  } });
  let seq = 0;
  for (let batch = 0; batch < 3; batch++) {
    await capture.send(Array.from({ length: 12 }, () => {
      seq++;
      return capture.event({ seq, eventId: 'burst-' + seq,
        state: 'final', finalReason: 'idle', text: '合成の発言。'.repeat(90) + seq });
    }));
  }
  await advance(f, 120_000);
  assert.deepEqual(await ai.runPeriodic(f.roomId), { skipped: 'interval' });
  assert.equal((await projection(ai, f)).coverage.reason, 'budget');
  await advance(f, 120_000);
  assert.equal((await ai.runPeriodic(f.roomId) as { status: string }).status, 'complete');
  const { coverage, processed } = await projection(ai, f);
  assert.ok(coverage.lastWindow.selected > 8 && coverage.pending.count > 0);
  assert.equal(coverage.lastWindow.received, 36);
  assert.equal(coverage.lastWindow.selected + coverage.pending.count, 36);
  assert.equal(coverage.positions[0]?.acceptedSeq, 36);
  assert.equal(coverage.positions[0]?.finalSeq, 36);
  assert.ok(coverage.pending.bytes > 0 && coverage.pending.oldest);
  assert.equal(Math.max(...processed.map(ref => ref.seq)), coverage.lastWindow.selected);
  assert.ok(Buffer.byteLength(JSON.stringify(inputs[0])) <= 24000);
  await ai.execute(f.roomId, f.host, 'support', { requestId: 'latest', function: 'recap' });
  assert.equal(inputs.at(-1)?.context.at(-1)?.ref.seq, 36);
  await f.operate(f.host, 'state', { action: 'end' });
  const minutes = minutesService(f.store, f.clock);
  await minutes.process(f.roomId);
  const draft = await minutes.access(f.roomId, f.host, 'read') as { text: string };
  assert.match(draft.text, new RegExp(`再確認対象 ${coverage.pending.count} 件`));
});

test('P5D-C concurrent unrelated arrival can publish, selected correction cannot publish, next window retries', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  const first = capture.event({ seq: 1, state: 'final', finalReason: 'idle', text: '話題：会場。' });
  await capture.send([first]);
  const provider = meetingSharedMock();
  let calls = 0;
  const second = { ...first, seq: 2, eventId: 'new-arrival', text: '話題：受付。' };
  const corrected = { ...second, seq: 4, revision: second.revision + 1,
    speakerDisplayName: null, attribution: 'unknown' } as const;
  const ai = sharedMeetingAi(f.store, f.clock, { async generateShared(input, signal) {
    calls++;
    if (calls === 1) await capture.send([second]);
    if (calls === 2) {
      await Promise.all([capture.send([{ ...second, seq: 3, revision: 2 }]),
        capture.send([{ ...corrected, revision: 3 }])]);
    }
    return provider.generateShared(input, signal);
  } });
  assert.equal((await ai.runPeriodic(f.roomId, f.host) as { status: string }).status, 'complete');
  assert.equal((await projection(ai, f)).coverage.pending.count, 1);
  await advance(f, 120_000);
  await assert.rejects(ai.runPeriodic(f.roomId, f.host), { status: 409 });
  const failed = await projection(ai, f);
  assert.equal(failed.coverage.pending.count, 1);
  assert.equal(failed.summary?.topic?.refs[0]?.seq, 1);
  await advance(f, 120_000);
  assert.equal((await ai.runPeriodic(f.roomId, f.host) as { status: string }).status, 'complete');
  assert.equal((await projection(ai, f)).summary?.topic?.refs[0]?.seq, 4);
  assert.equal(calls, 3);
});

test('P5D-C failed Provider does not advance evidence or repeat the same window reservation', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  await capture.send([capture.event({ state: 'final', finalReason: 'idle', text: '話題：再確認。' })]);
  let calls = 0;
  const ai = sharedMeetingAi(f.store, f.clock, { generateShared(input, signal) {
    calls++;
    return meetingSharedMock(calls === 1 ? 'refused' : 'normal').generateShared(input, signal);
  } });
  const [first, duplicate] = await Promise.all([ai.runPeriodic(f.roomId, f.host), ai.runPeriodic(f.roomId, f.host)]);
  assert.equal((first as { status: string }).status, 'failed');
  assert.equal((duplicate as { jobId: string }).jobId, (first as { jobId: string }).jobId);
  const waiting = await projection(ai, f);
  assert.equal(waiting.coverage.pending.count, 1);
  assert.equal(waiting.processed.length, 0);
  assert.equal(calls, 1);
  await advance(f, 120_000);
  await ai.runPeriodic(f.roomId, f.host);
  assert.equal((await projection(ai, f)).coverage.pending.count, 0);
  assert.equal(calls, 2);
});

test('P5D-C budget stop hides corrected evidence and never dispatches regeneration', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  const first = capture.event({ state: 'final', finalReason: 'idle', text: '話題：旧会場。' });
  await capture.send([first]);
  const provider = meetingSharedMock();
  let calls = 0;
  const ai = sharedMeetingAi(f.store, f.clock, { generateShared(input, signal) {
    calls++;
    return provider.generateShared(input, signal);
  } });
  await ai.runPeriodic(f.roomId, f.host);
  const old = (await projection(ai, f)).summary!.topic!.refs[0]!;
  const settings = initialBudgetSettings;
  await f.lifecycle.budget(f.operator, 'settings', { expectedVersion: settings.version,
    settings: { ...settings, version: 'stop-for-context',
      infrastructure: { ...settings.infrastructure, 'cloud-run': settings.stopAt } } });
  await capture.send([{ ...first, seq: first.seq + 1, revision: first.revision + 1, text: '話題：新会場。' }]);
  await advance(f, 240_000);
  await assert.rejects(ai.runPeriodic(f.roomId, f.host), { status: 429 });
  const view = await projection(ai, f);
  assert.equal(view.summary, null);
  assert.equal(view.coverage.pending.count, 1);
  assert.equal(view.coverage.reason, 'budget');
  await assert.rejects(ai.read(f.roomId, f.host, 'evidence', old), { status: 404 });
  assert.equal(calls, 1);
});

test('P5D-C support does not reuse archived AI candidates after a capture generation change', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const previous = await f.pair();
  await previous.send([previous.event({ state: 'final', finalReason: 'idle', text: '合成の旧世代の決定。' })]);
  const provider = meetingSharedMock();
  const inputs: MeetingSharedRequest[] = [];
  const ai = sharedMeetingAi(f.store, f.clock, { generateShared(input, signal) {
    inputs.push(input);
    return provider.generateShared(input, signal);
  } });
  await ai.runPeriodic(f.roomId, f.host);
  await f.operate(f.host, 'state', { action: 'pause' });
  await f.prepare('resume');
  const current = await f.pair();
  await current.send([current.event({ state: 'final', finalReason: 'idle', text: '別の話題を検討中。' })]);
  await advance(f, 120_000);
  await ai.runPeriodic(f.roomId, f.host);
  const reply = await ai.execute(f.roomId, f.host, 'support', { requestId: 'decisions-current', function: 'decisions' });
  assert.doesNotMatch(JSON.stringify(reply), /旧世代の決定/);
  assert.ok(inputs[1]?.context.every(item => item.ref.sessionId === current.grant.sessionId));
});
