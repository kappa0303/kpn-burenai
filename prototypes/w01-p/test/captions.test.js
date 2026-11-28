import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../extension/captions.js';

function fixture() {
  let elapsed = 0;
  let id = 0;
  const processor = new globalThis.W01Captions({
    now: () => new Date(Date.UTC(2026, 10, 27) + elapsed).toISOString(),
    monotonic: () => elapsed,
    id: () => String(++id)
  });
  return { processor, advance: by => { elapsed += by; } };
}

const line = (key, text, name = '話者A') => ({ key, text, name });

test('A01 日本語の全文改訂、重複排除、推定確定、遅い訂正', () => {
  const { processor, advance } = fixture();
  processor.start([]);
  processor.observe([line(1, '明日')]);
  const first = structuredClone(processor.snapshot().entries[0]);
  advance(100);
  processor.observe([line(1, '明日の午後')]);
  processor.observe([line(1, '明日の午後')]);
  advance(100);
  processor.observe([line(1, '明日の午前')]);
  advance(1999);
  processor.tick();
  assert.equal(processor.snapshot().entries[0].state, 'provisional');
  advance(1);
  processor.tick();
  advance(5);
  processor.observe([line(1, '明日の午前です。🌸')]);
  const [latest] = processor.snapshot().entries;
  assert.deepEqual([latest.eventId, latest.firstSeenAt], [first.eventId, first.firstSeenAt]);
  assert.deepEqual([latest.revision, latest.seq, latest.state, latest.finalReason, latest.text],
    [5, 5, 'final', 'idle', '明日の午前です。🌸']);
  assert.ok(latest.capturedAt > first.capturedAt);
});

test('A02 同文・同名の別行、話者切り替え、ラベル欠損、本文欠損', () => {
  const { processor } = fixture();
  processor.start([]);
  processor.observe([line(1, '確認'), line(2, '確認'), line(3, '反対', '話者B')]);
  processor.observe([line(2, '確認'), line(3, '反対', '話者B'), line(4, '確認')]);
  processor.observe([line(4, '')]);
  assert.equal(processor.snapshot().entries[3].text, '確認');
  processor.observe([line(4, '確認です', null)]);
  const [first, second, third, fourth] = processor.snapshot().entries;
  assert.equal(new Set([first, second, third, fourth].map(entry => entry.eventId)).size, 4);
  assert.equal(first.finalReason, 'row-removed');
  assert.equal(third.speakerDisplayName, '話者B');
  assert.equal(fourth.speakerDisplayName, null);
  assert.equal(fourth.attribution, 'unknown');
  processor.observe([line(4, 'では次へ', '話者C')]);
  const entries = processor.snapshot().entries;
  assert.equal(entries[3].finalReason, 'speaker-change');
  assert.equal(entries[4].speakerDisplayName, '話者C');
  assert.equal(entries[4].revision, 1);
  assert.equal(processor.snapshot().diagnostics.missingText, 1);
});

test('A06 停止後の処理を拒否し、再開時は現存行を除外して世代を更新', () => {
  const { processor, advance } = fixture();
  processor.start([0]);
  processor.observe([line(0, '開始前の履歴'), line(1, '取得対象')]);
  processor.stop();
  const stopped = structuredClone(processor.snapshot(true));
  processor.observe([line(2, '停止中')]);
  advance(5000);
  processor.tick();
  assert.deepEqual(processor.snapshot(true), stopped);
  processor.start([2]);
  processor.observe([line(2, '停止中の行の更新'), line(3, '再開後')]);
  const [before, after] = processor.snapshot().entries;
  assert.equal(processor.snapshot().count, 2);
  assert.equal(before.meetingId, after.meetingId);
  assert.notEqual(before.sessionId, after.sessionId);
  assert.equal(after.seq, 1);
  assert.equal(before.state, 'provisional');
});

test('A09 模擬時計120分、ログ上限、行数上限、上限停止後の入力拒否', () => {
  const { processor, advance } = fixture();
  processor.start([]);
  for (let key = 0; key < 3600; key++) {
    processor.observe([line(key, '第一稿')]);
    advance(1000);
    processor.observe([line(key, '第二稿')]);
    advance(1000);
  }
  const snapshot = processor.snapshot(true);
  assert.equal(snapshot.count, 3600);
  assert.equal(snapshot.logs.length, 200);
  assert.ok(snapshot.diagnostics.discardedLogs > 0);
  assert.equal(snapshot.entries[3599].text, '第二稿');
  for (let key = 3600; key <= 6000; key++) processor.observe([line(key, '続き')]);
  assert.equal(processor.snapshot(true).count, 6000);
  assert.equal(processor.snapshot().issue, 'capacity');
  processor.observe([line(9999, '範囲外')]);
  assert.equal(processor.snapshot(true).count, 6000);
});

test('A02/A09 UTF-8のフィールド制限と累計バイト上限', () => {
  const { processor } = fixture();
  processor.start([]);
  processor.observe([line(0, '🌸'.repeat(1025))]);
  assert.equal(processor.snapshot().diagnostics.oversized, 1);
  const text = '🌸'.repeat(1024);
  for (let key = 1; key <= 2049; key++) processor.observe([line(key, text, null)]);
  assert.equal(processor.snapshot().count, 2048);
  assert.equal(processor.snapshot().issue, 'capacity');
});

test('P2 同じノードで表示名だけが先に変わる場合は古い本文を割り当てない', () => {
  const { processor } = fixture();
  processor.start([]);
  processor.observe([line(1, '同じです')]);
  processor.observe([line(1, '同じです', '話者B')]);
  processor.observe([line(1, '同じです', '話者B')]);
  const interim = processor.snapshot(true);
  assert.equal(interim.count, 1);
  assert.equal(interim.entries[0].speakerDisplayName, '話者A');
  assert.equal(interim.diagnostics.uncertainBoundary, 1);
  processor.observe([line(1, '別の内容', '話者B')]);
  const [old, next] = processor.snapshot(true).entries;
  assert.equal(old.finalReason, 'speaker-change');
  assert.notEqual(old.eventId, next.eventId);
  assert.equal(next.speakerDisplayName, '話者B');
});

test('P2 同名同文の別ノードを保持し、同じノードの空白後は境界不明と記録する', () => {
  const { processor, advance } = fixture();
  processor.start([]);
  processor.observe([line(1, '反復'), line(2, '反復')]);
  processor.observe([line(1, ''), line(2, '反復')]);
  advance(5000);
  processor.observe([line(1, '反復'), line(2, '反復')]);
  const report = processor.report();
  assert.equal(report.count, 2);
  assert.equal(report.elapsedMs, 5000);
  assert.equal(report.diagnostics.uncertainBoundary, 1);
  processor.stop();
  advance(5000);
  assert.equal(processor.report().elapsedMs, 5000);
});
