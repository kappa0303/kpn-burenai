import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { meetingSharedMock } from '@kpn/ai-mock';
import { budgetKey, budgetSummary, mockMaximum } from '../apps/api/src/core/budget';
import { billingMonth, supportPurpose } from '@kpn/contracts';
import type { BudgetSummary, CaptionAck, CaptionEvent } from '@kpn/contracts';
import { captionCollection, receiptKey } from '../apps/api/src/core/caption-storage';
import { sharedMeetingAi } from '../apps/api/src/core/ai-shared';
import { privateMeetingAi } from '../apps/api/src/core/ai-private';
import { minutesService } from '../apps/api/src/core/minutes';
import { aiKey, day, ledgerKey, minutesKey, roomKey } from '../apps/api/src/core/rooms';
import type { Store } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const rounded = (value: number) => Number(value.toFixed(2));

export function measuredStore(base: Store) {
  const counts = { transactions: 0, attempts: 0, retries: 0, failed: 0, reads: 0, missingReads: 0, writes: 0, deletes: 0 };
  const sizes = new Map<string, number>();
  const maximum: Record<string, number> = {};
  const contextReads: number[] = [];
  const store: Store = {
    ...base,
    async transact(keys, run) {
      counts.transactions++;
      let writes: Record<string, object | null> | undefined;
      let attempts = 0;
      function countReads(rows: ReadonlyMap<string, unknown>, keysOnly = false) {
        counts.reads += rows.size;
        if (!keysOnly) for (const value of rows.values()) if (value === undefined) counts.missingReads++;
        return rows;
      }
      try {
        const value = await base.transact(keys, async (records, reads) => {
          counts.attempts++;
          if (attempts++) counts.retries++;
          countReads(records);
          const result = await run(records, {
            get: async keys => countReads(await reads.get(keys)),
            page: async (collection, options) => {
              const start = performance.now();
              const page = await reads.page(collection, options);
              if (options.finalSince !== undefined) contextReads.push(performance.now() - start);
              countReads(page, options.keysOnly);
              return page;
            }
          });
          writes = result.writes;
          return result;
        });
        for (const [key, value] of Object.entries(writes ?? {})) {
          if (value === null) {
            counts.deletes++;
            sizes.delete(key);
            continue;
          }
          counts.writes++;
          const size = bytes(value);
          const type = key.includes('/captionsplit/') ? key.split('/').at(-1)!.split('-')[0]! : key.split('/')[0]!;
          maximum[type] = Math.max(maximum[type] ?? 0, size);
          sizes.set(key, size);
        }
        return value;
      } catch (error) {
        counts.failed++;
        throw error;
      }
    }
  };
  return { store, counts, sizes, maximum, contextReads };
}

type BatchReply = { accepted: number; acks: CaptionAck[]; missing: { from: number; to: number }[] };
type Snapshot = { cursor: string; captions: CaptionEvent[]; nextPage?: string };
type Delta = { cursor: string; snapshotRequired: boolean; changes: { caption?: CaptionEvent }[] };

export async function captionCapacity(base: Store, kind: string, size: number, context: TestContext, minutesCount = 120, baseline = false) {
  const metrics = measuredStore(base);
  const { store, counts, maximum, sizes, contextReads } = metrics;
  const f = await phaseOneFixture(store);
  // Firestore capacity cases share an emulator and monthly ledger. Read the starting
  // balance outside the instrumented workload so each case reports its own usage.
  const budgetBefore = await base.transact([budgetKey], async (records, reads) =>
    ({ value: await budgetSummary(records, reads, billingMonth(f.clock)) }));
  const participants = await Promise.all(Array.from({ length: size - 1 }, () => f.join()));
  for (const member of participants) await f.operate(f.host, 'approve', { memberId: member.memberId });
  await f.prepare('start', participants);
  const viewer = participants[0]!;
  const capture = await f.pair();
  const provider = meetingSharedMock();
  const attempts: { input: number; output: number; count: number; inputCharacters: number; outputCharacters: number }[] = [];
  const processed = new Map<string, number>();
  let latestProcessed = 0;
  const ai = sharedMeetingAi(store, f.clock, {
    async generateShared(input, signal) {
      const output = await provider.generateShared(input, signal);
      if (input.purpose === 'summary') {
        attempts.push({ input: bytes(input), output: bytes(output), count: input.context.length,
          inputCharacters: JSON.stringify(input).length, outputCharacters: JSON.stringify(output).length });
        for (const { ref } of input.context) {
          processed.set(ref.eventId, ref.revision);
          latestProcessed = Math.max(latestProcessed, Date.parse(expected.get(ref.eventId)!.firstSeenAt));
        }
      }
      return output;
    }
  });
  const privateAi = privateMeetingAi(store, f.clock);
  const minutes = minutesService(store, f.clock);
  const params = { sessionId: capture.grant.sessionId, generation: capture.grant.generation };
  let credential = capture.grant.credential;
  let seq = 0;
  let accepted = 0;
  let summaries = 0;
  let duplicateAcks = 0;
  const expected = new Map<string, CaptionEvent>();
  const latencies: number[] = [];
  const summaryLatencies: number[] = [];
  let syncBytes = 0;
  async function send(events: CaptionEvent[]) {
    const signed = capture.client.request(`/api/capture/${f.roomId}/batch`, credential, { ...params, events }, f.clock());
    const before = performance.now();
    const result = await f.captions.submit(f.roomId, 'batch', credential, signed.proof, signed.raw) as BatchReply;
    latencies.push(performance.now() - before);
    assert.equal(result.acks.length, events.length);
    result.acks.forEach((ack, index) => {
      const event = events[index]!;
      assert.equal(ack.seq, event.seq);
      if (ack.status === 'duplicate') duplicateAcks++;
      else if ((expected.get(event.eventId)?.revision ?? 0) < event.revision) expected.set(event.eventId, event);
    });
    accepted += result.accepted;
    return result;
  }
  async function renew(action: 'rotate' | 'lease') {
    const signed = capture.client.request(`/api/capture/${f.roomId}/${action}`, credential, params, f.clock());
    const result = await f.captions.submit(f.roomId, action, credential, signed.proof, signed.raw) as { credential?: string };
    credential = result.credential ?? credential;
  }
  const firstSeenAt = new Date(f.clock()).toISOString();
  const eventAt = (eventId: string, revision: number, seen = new Date(f.clock()).toISOString(), speaker = 0) => capture.event({
    seq: ++seq, eventId, revision, firstSeenAt: seen, capturedAt: new Date(f.clock()).toISOString(),
    state: 'final', finalReason: 'idle', speakerDisplayName: '合成話者' + speaker,
    text: '会場と参加費の候補を確認します。'.repeat(5) + '合成の改訂 ' + seq
  });

  let deltaCursor = (await f.status()).cursor;
  const oldCursor = deltaCursor;
  let held: CaptionEvent | undefined;
  let burstSeen = '';
  let burstRevision = 0;
  const windows: { pending: number; lag: number; oldestAge: number }[] = [];
  const duration = minutesCount * 60;
  for (let second = 0; second < duration; second += 15) {
    await renew(second % 90 === 0 ? 'rotate' : 'lease');
    const at = new Date(f.clock()).toISOString();
    const rows = Array.from({ length: size }, (_, speaker) => {
      const long = speaker === 0 && second <= 60;
      return eventAt(long ? 'long-heading' : `line-${seq + 1}`, long ? second / 15 + 1 : 1, long ? firstSeenAt : at, speaker);
    });
    if (second === 90) {
      held = rows.shift()!;
      assert.deepEqual((await send(rows)).missing, [{ from: held.seq, to: held.seq }]);
    } else if (second === 105) {
      // Reconnection retries the original event and backfills the missing sequence.
      await Promise.all([send(rows), send([held!])]);
      assert.equal((await send([held!])).acks[0]!.status, 'duplicate');
    } else {
      assert.equal((await send(rows)).accepted, size);
    }
    if (second === 0) assert.equal((await send(rows)).accepted, 0);
    if (second >= 15 && second <= 60) {
      if (!burstSeen) burstSeen = at;
      const batch = Array.from({ length: 22 }, () => eventAt('burst', ++burstRevision, burstSeen));
      await send(batch);
    }
    if (second === 75) {
      f.advance(7500);
      await send([eventAt('burst', ++burstRevision, burstSeen), eventAt('long-heading', 6, firstSeenAt)]);
      f.advance(-7500);
    }
    if (second && second % 120 === 0) {
      const before = performance.now();
      const result = await ai.runPeriodic(f.roomId);
      summaryLatencies.push(performance.now() - before);
      assert.equal('status' in result && result.status, 'complete');
      summaries++;
      const pending = [...expected.values()].filter(line => processed.get(line.eventId) !== line.revision);
      const lag = Math.max(0, ...pending.map(line => Date.parse(line.firstSeenAt) - latestProcessed));
      const oldestAge = Math.max(0, ...pending.map(line => f.clock() - Date.parse(line.firstSeenAt)));
      windows.push({ pending: pending.length, lag, oldestAge });
      if (!baseline) assert.equal(pending.length, 0, 'normal synthetic traffic fits in one processing window');
    }
    if (second % 60 === 0) {
      const delta = await f.rooms.view(f.roomId, viewer, 'sync', deltaCursor) as Delta;
      assert.equal(delta.snapshotRequired, false);
      syncBytes = Math.max(syncBytes, bytes(delta));
      deltaCursor = delta.cursor;
    }
    if (second === duration / 2) {
      const question = { requestId: 'capacity-private', question: 'CAPACITY-PRIVATE-CANARY' };
      await privateAi(f.roomId, f.host, question);
      const shared = await ai.execute(f.roomId, f.host, 'shared', { requestId: 'capacity-shared', text: '会場の確認' });
      assert.equal('status' in shared && shared.status, 'complete');
      const view = await ai.read(f.roomId, f.host, 'shared');
      assert.doesNotMatch(JSON.stringify(view), /CAPACITY-PRIVATE-CANARY/);
    }
    if (second > 0 && second % 600 === 0 && second / 600 <= supportPurpose.options.length) {
      const feature = supportPurpose.options[second / 600 - 1]!;
      const support = await ai.execute(f.roomId, f.host, 'support', { requestId: 'capacity-' + feature, function: feature });
      assert.equal('status' in support && support.status, 'complete');
    }
    f.advance(15000);
  }
  assert.equal(summaries, duration / 120 - 1);
  assert.equal(burstRevision, 89);
  assert.equal(accepted, size * duration / 15 + 90);
  assert.equal(accepted, seq);
  assert.equal(duplicateAcks, size + 1);
  assert.equal((await f.rooms.view(f.roomId, f.host, 'sync', oldCursor) as Delta).snapshotRequired, true);
  await assert.rejects(f.rooms.view(f.roomId, f.outsider, 'snapshot'), { status: 403 });

  const snapshotRows: CaptionEvent[] = [];
  let pageToken: string | undefined;
  let anchor: string | undefined;
  do {
    const snapshot = await f.rooms.view(f.roomId, viewer, 'snapshot', pageToken) as Snapshot;
    anchor ??= snapshot.cursor;
    assert.equal(snapshot.cursor, anchor);
    assert.ok(snapshot.captions.length <= 50);
    snapshotRows.push(...snapshot.captions);
    syncBytes = Math.max(syncBytes, bytes(snapshot));
    pageToken = snapshot.nextPage;
    if (snapshotRows.length === 50) {
      await renew('lease');
      const before = expected.get('long-heading')!;
      await send([eventAt(before.eventId, before.revision + 1, before.firstSeenAt), eventAt('paged-new', 1)]);
    }
  } while (pageToken);
  const projected = new Map(snapshotRows.map(event => [event.eventId, event]));
  assert.equal(projected.size, snapshotRows.length);
  const catchup = await f.rooms.view(f.roomId, viewer, 'sync', anchor) as Delta;
  assert.equal(catchup.snapshotRequired, false);
  for (const { caption } of catchup.changes) if (caption && (projected.get(caption.eventId)?.revision ?? 0) < caption.revision) {
    projected.set(caption.eventId, caption);
  }
  assert.deepEqual(projected, expected);

  const cursor = await store.transact([aiKey(f.roomId)], rows => ({
    value: (rows.get(aiKey(f.roomId)) as { captionCursor?: number } | undefined)?.captionCursor
  }));
  const stop = await f.operate(f.host, 'state', { action: 'pause' });
  assert.ok(stop);
  const newest = expected.get('paged-new')!;
  const refused = eventAt('after-stop', 1);
  await assert.rejects(send([newest, refused]), { status: 403 });
  assert.equal((await send([newest])).accepted, 0);
  assert.equal(await store.transact([receiptKey(f.roomId, params.sessionId, refused.seq)], rows =>
    ({ value: rows.values().next().value })), undefined);

  await f.operate(f.host, 'state', { action: 'end' });
  await minutes.process(f.roomId);
  const record = await minutes.access(f.roomId, f.host, 'read') as { state: string; text: string };
  assert.equal(record.state, 'draft');
  assert.doesNotMatch(record.text, /CAPACITY-PRIVATE-CANARY/);
  const meetingBytes = [...sizes].filter(([key]) => key.startsWith(captionCollection(f.roomId) + '/') ||
    [roomKey(f.roomId), ledgerKey(f.roomId), aiKey(f.roomId), minutesKey(f.roomId)].includes(key)).reduce((sum, [, size]) => sum + size, 0);
  assert.equal([...sizes.keys()].filter(key => key.startsWith(captionCollection(f.roomId) + '/receipt-')).length, accepted);
  const budget = await f.lifecycle.budget(f.operator, 'view') as BudgetSummary;
  const mockActualMicroyen = (budget.featureCosts.summary ?? 0) - (budgetBefore.featureCosts.summary ?? 0);
  assert.equal((budget.counts.summary ?? 0) - (budgetBefore.counts.summary ?? 0), attempts.length);
  assert.equal(mockActualMicroyen, 0);
  const deleteCount = counts.deletes;
  f.advance(7 * day);
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), { status: 410 });
  const deletionStart = performance.now();
  assert.deepEqual(await f.lifecycle.deleteRoom(undefined, f.roomId), { deleted: true });
  const deletionMs = rounded(performance.now() - deletionStart);
  const remaining = await store.transact([roomKey(f.roomId), aiKey(f.roomId), minutesKey(f.roomId)], async (rows, reads) =>
    ({ value: [...rows.values()].filter(Boolean).length + (await reads.page(captionCollection(f.roomId), { limit: 1 })).size }));
  assert.equal(remaining, 0);
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), { status: 404 });
  const percentile = (values: number[], p: number) => rounded([...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!);
  assert.ok(Object.values(maximum).every(value => value <= 750_000));
  const savedHeads = projected.size;
  assert.equal(savedHeads, expected.size);
  const distribution = (values: number[]) => ({ p50: percentile(values, .5), p95: percentile(values, .95), max: percentile(values, 1) });
  const finalBacklog = [...expected.values()].filter(line => processed.get(line.eventId) !== line.revision).length;
  const sums = attempts.reduce((total, window) => ({
    inputBytes: total.inputBytes + window.input, outputBytes: total.outputBytes + window.output,
    inputCharacters: total.inputCharacters + window.inputCharacters, outputCharacters: total.outputCharacters + window.outputCharacters,
    processed: total.processed + window.count
  }), { inputBytes: 0, outputBytes: 0, inputCharacters: 0, outputCharacters: 0, processed: 0 });
  context.diagnostic(JSON.stringify({ kind, participants: size, syntheticMinutes: minutesCount, accepted, revisions: accepted,
    durableAcks: accepted, savedHeads, ...sums, finalBacklog, finalCursor: cursor,
    calls: attempts.length, reservationMicroyen: attempts.length * mockMaximum, mockActualMicroyen,
    pending: distribution(windows.map(window => window.pending)), lagMs: distribution(windows.map(window => window.lag)),
    oldestAgeMs: distribution(windows.map(window => window.oldestAge)),
    inputBytesPerCall: distribution(attempts.map(window => window.input)),
    outputBytesPerCall: distribution(attempts.map(window => window.output)),
    estimatedInputTokensByBytesOver4: Math.ceil(sums.inputBytes / 4),
    estimatedOutputTokensByBytesOver4: Math.ceil(sums.outputBytes / 4), unintendedMissing: 0, unintendedDuplicates: 0, duplicateAcks, summaries, maximumJsonBytes: maximum, meetingJsonBytes: meetingBytes,
    ...counts, deletes: counts.deletes - deleteCount, syncBytes, deletionMs,
    batchP50ms: percentile(latencies, .5), batchP95ms: percentile(latencies, .95), batchMaxMs: percentile(latencies, 1),
    indexedAiContextP50ms: percentile(contextReads, .5), indexedAiContextP95ms: percentile(contextReads, .95),
    indexedAiContextMaxMs: percentile(contextReads, 1), periodicP95ms: percentile(summaryLatencies, .95) }));
}
