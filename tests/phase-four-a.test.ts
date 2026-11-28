import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryStore } from '../apps/api/src/core/store';
import { captionCollection, receiptKey } from '../apps/api/src/core/caption-storage';
import { ledgerKey, roomKey } from '../apps/api/src/core/rooms';
import type { Store } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';
import { captionCapacity } from './caption-capacity';

for (const size of [3, 4]) {
  test(`Phase 4A memory capacity, ${size} speakers`, context => captionCapacity(memoryStore(), 'memory', size, context));
  test(`Phase 5D-C memory capacity, ${size} speakers for 30 minutes`,
    context => captionCapacity(memoryStore(), 'memory', size, context, 30));
}

test('Phase 4A rejects a legacy aggregate and quarantines it through deletion', async () => {
  const f = await phaseOneFixture();
  const key = roomKey(f.roomId);
  await f.store.transact([key], records => {
    const old = { ...records.get(key) as Record<string, unknown> };
    delete old.captionStorage;
    return { value: null, writes: { [key]: old } };
  });
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), { status: 410 });
  const expiry = ledgerKey(f.roomId);
  await f.store.transact([expiry], records => ({
    value: null, writes: { [expiry]: { ...records.get(expiry) as object, expires: f.clock(), nextAt: f.clock() } }
  }));
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
});

test('Phase 4A deletion resumes after the first committed child page', async () => {
  const base = memoryStore();
  let pages = 0;
  const store: Store = {
    ...base,
    transact(keys, run) {
      return base.transact(keys, async (records, reads) => {
        const result = await run(records, reads);
        if (Object.entries(result.writes ?? {}).some(([key, value]) => key.includes('/captionsplit/') && value === null) &&
            ++pages === 2) throw new Error('synthetic-delete-fault');
        return result;
      });
    }
  };
  const f = await phaseOneFixture(store);
  await f.prepare();
  const capture = await f.pair();
  await capture.send(Array.from({ length: 60 }, (_, i) => capture.event({ seq: i + 1, eventId: 'delete-' + i })));
  await f.operate(f.host, 'delete', {});
  await assert.rejects(f.lifecycle.deleteRoom(f.operator, f.roomId), { status: 503 });
  const remaining = () => store.transact([ledgerKey(f.roomId)], async (_records, reads) =>
    ({ value: (await reads.page(captionCollection(f.roomId), { limit: 100, keysOnly: true })).size }));
  assert.equal(await remaining(), 21);
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), { status: 410 });
  f.advance(2000);
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  assert.equal(await remaining(), 0);
});

test('Phase 4A oversized atomic write leaves no receipt and exposes no delta', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const capture = await f.pair();
  const initial = Array.from({ length: 167 }, (_, i) => capture.event({
    seq: i + 1, eventId: String(i), speakerDisplayName: null, attribution: 'unknown', text: 'a'
  }));
  await capture.send(initial);
  const cursor = (await f.status()).cursor;
  const events = initial.map(event => ({ ...event, revision: 2, seq: event.seq + initial.length }));
  await assert.rejects(capture.send(events), { status: 429 });
  assert.equal((await f.status()).cursor, cursor);
  assert.equal(await f.store.transact([receiptKey(f.roomId, capture.grant.sessionId, events[0]!.seq)], records =>
    ({ value: [...records.values()][0] })), undefined);
  assert.equal((await capture.send([events[0]!])).accepted, 1);
});
