import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captionBatch, captionEvent, captionProjection } from '@kpn/contracts';
import { caption, fixedClock, synthetic } from '@kpn/test-fixtures';

const context = {
  meetingId: synthetic.roomId, sessionId: 'capture-1', generation: 1,
  state: 'active' as const, expiresAt: synthetic.expiresAt, leaseUntil: '2026-11-28T12:10:00Z',
  currentConsentVersion: 1, sessionConsentVersion: 1
};
const result = (output: ReturnType<ReturnType<typeof captionProjection>['apply']>) =>
  output.ok ? output.ack.status : output.error;

test('R01 同一字幕行の52秒にわたる全文改訂は1行に集約', () => {
  const projection = captionProjection(fixedClock);
  for (let seq = 1; seq <= 53; seq++) {
    const capturedAt = new Date(fixedClock() + (seq - 1) * 1000).toISOString();
    assert.equal(result(projection.apply(context, 1, caption({ seq, revision: seq, capturedAt, text: `合成改訂 ${seq}` }))), 'accepted');
  }
  assert.deepEqual(projection.latest(context).map(({ revision, text }) => [revision, text]), [[53, '合成改訂 53']]);
});

test('R01 確定後の訂正と同名同文の別発言', () => {
  const projection = captionProjection(fixedClock);
  assert.equal(result(projection.apply(context, 1, caption({ state: 'final', finalReason: 'idle' }))), 'accepted');
  const correction = caption({ seq: 2, revision: 2, state: 'final', finalReason: 'idle', text: '白ホールに訂正です。' });
  assert.equal(result(projection.apply(context, 1, correction)), 'accepted');
  assert.equal(result(projection.apply(context, 1, { ...correction, seq: 3, revision: 1, eventId: 'line-2' })), 'accepted');
  assert.deepEqual(projection.latest(context).map(({ eventId, text }) => [eventId, text]),
    [['line-1', correction.text], ['line-2', correction.text]]);
});

test('R01 順序逆転・古い改訂・再送・衝突で最新を巻き戻さない', () => {
  const projection = captionProjection(fixedClock);
  const latest = caption({ seq: 5, revision: 3 });
  assert.equal(result(projection.apply(context, 1, latest)), 'accepted');
  assert.equal(result(projection.apply(context, 1, caption({ seq: 3, revision: 2 }))), 'stale');
  assert.equal(result(projection.apply(context, 1, caption({ seq: 4, revision: 1 }))), 'conflict');
  assert.equal(result(projection.apply(context, 1, caption({ seq: 1, revision: 1 }))), 'stale');
  assert.equal(result(projection.apply(context, 1, latest)), 'duplicate');
  assert.equal(result(projection.apply(context, 1, { ...latest, text: '競合' })), 'conflict');
  assert.equal(result(projection.apply(context, 1, { ...latest, seq: 6 })), 'conflict');
  assert.deepEqual(projection.latest(context), [latest]);
});

test('R10/R16 停止・再開・同意版・世代と異なる会議を拒否', () => {
  const projection = captionProjection(fixedClock);
  assert.equal(result(projection.apply(context, 1, caption())), 'accepted');
  const paused = { ...context, state: 'paused' as const };
  assert.equal(result(projection.apply(paused, 1, caption())), 'duplicate');
  assert.equal(result(projection.apply(paused, 1, caption({ seq: 2, revision: 2 }))), 'forbidden');
  assert.equal(result(projection.apply({ ...context, state: 'quarantined' }, 1, caption())), 'forbidden');
  assert.equal(result(projection.apply({ ...context, currentConsentVersion: 2 }, 1, caption({ seq: 2, revision: 2 }))), 'forbidden');
  const resumed = { ...context, generation: 2, sessionId: 'capture-2' };
  assert.equal(result(projection.apply(resumed, 1, caption())), 'forbidden');
  assert.equal(result(projection.apply(resumed, 2, caption())), 'forbidden');
  assert.equal(result(projection.apply(resumed, 2, caption({ sessionId: resumed.sessionId }))), 'accepted');
  assert.equal(result(projection.apply(resumed, 2, caption({ sessionId: resumed.sessionId, meetingId: 'spoof' }))), 'forbidden');
});

test('R01 UTF-8上限・不明話者・意図しない属性を検証', () => {
  assert.equal(captionEvent.safeParse(caption({ text: 'あ'.repeat(1365) + 'a' })).success, true);
  assert.equal(captionEvent.safeParse(caption({ text: 'あ'.repeat(1366) })).success, false);
  assert.equal(captionEvent.safeParse(caption({ speakerDisplayName: null, attribution: 'unknown' })).success, true);
  for (const value of [
    { ...caption(), attribution: 'unknown' }, { ...caption(), revision: 0 }, { ...caption(), seq: 1.1 },
    { ...caption(), role: 'host' }, { ...caption(), finalReason: 'idle' }, { ...caption(), capturedAt: '2026-01-01' },
    { ...caption(), firstSeenAt: '2027-01-01T00:00:00Z' }, { ...caption(), text: '   ' }, null
  ]) assert.equal(captionEvent.safeParse(value).success, false);
  assert.equal(captionBatch.safeParse({ generation: 1, events: [caption()] }).success, true);
  assert.equal(captionBatch.safeParse({ generation: 1, events: Array(18).fill(caption({ text: 'a'.repeat(4096) })) }).success, false);
});

test('R12 固定時計で期限一致・リース期限を拒否', () => {
  const projection = captionProjection(fixedClock);
  const now = new Date(fixedClock()).toISOString();
  assert.equal(result(projection.apply({ ...context, expiresAt: now }, 1, caption())), 'expired');
  assert.equal(result(projection.apply({ ...context, leaseUntil: now }, 1, caption())), 'expired');
});
