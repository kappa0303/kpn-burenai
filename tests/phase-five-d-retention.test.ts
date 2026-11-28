import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { coreServer } from '../apps/api/src/core/http';
import { captionCollection } from '../apps/api/src/core/caption-storage';
import type { HostSession, Ledger, Room } from '../apps/api/src/core/models';
import { isolatedReconciler } from '../apps/api/src/core/recovery';
import type { RecoveryAuthority } from '../apps/api/src/core/recovery';
import { minimumTombstoneAge, retentionService } from '../apps/api/src/core/retention';
import { aiKey, day, hour, ledgerKey, minutesKey, roomKey, sessionKey } from '../apps/api/src/core/rooms';
import { measuredStore } from './caption-capacity';
import { memoryStore } from '../apps/api/src/core/store';
import type { Store } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

async function read(store: Store, key: string) {
  return store.transact([key], rows => ({ value: rows.get(key) }));
}
async function seed(store: Store, entries: Record<string, object>) {
  await store.transact(Object.keys(entries), () => ({ value: null, writes: entries }));
}

test('R11 expired host and operator sessions refuse access before indexed reclamation', async context => {
  const measured = measuredStore(memoryStore());
  const f = await phaseOneFixture(measured.store);
  f.advance(8 * hour);
  await assert.rejects(f.status, { status: 401 });
  await assert.rejects(() => f.lifecycle.report(f.operator), { status: 401 });
  await assert.rejects(() => f.lifecycle.deleteRoom(f.operator, f.roomId), { status: 401 });
  const live = await f.rooms.login({ email: 'host@example.invalid', password: 'synthetic-password' });
  const reaper = retentionService(f.store, f.clock);
  const before = { ...measured.counts };
  const started = performance.now();
  assert.equal(await reaper.reapSessions(), 3);
  context.diagnostic(JSON.stringify({ sessionCandidates: 3, transactionReads: measured.counts.reads - before.reads,
    deletes: measured.counts.deletes - before.deletes, writes: measured.counts.writes - before.writes,
    memoryMs: Math.round((performance.now() - started) * 100) / 100 }));
  assert.equal(await read(f.store, sessionKey(f.host.credential)), undefined);
  const refreshed = await f.rooms.reconnect(f.roomId, live);
  assert.equal(await reaper.reapSessions(), 0);
  await f.rooms.logout({ ...live, ...refreshed });
  assert.equal(await read(f.store, sessionKey(live.credential)), undefined);
});

test('R11 a stale expiry candidate cannot delete a refreshed qualification', async () => {
  const f = await phaseOneFixture();
  const key = sessionKey(f.host.credential);
  const store: Store = { ...f.store, async dueSessions() {
    await f.store.transact([key], records => ({ value: null, writes: {
      [key]: { ...records.get(key) as HostSession, expires: f.clock() + hour }
    } }));
    return [key];
  } };
  f.advance(8 * hour);
  assert.equal(await retentionService(store, f.clock).reapSessions(), 0);
  assert.equal((await f.status()).state, 'prepared');
});

test('R01/R11 participant and capture cleanup preserves durable ACKs and generation boundaries', async () => {
  const f = await phaseOneFixture();
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  await f.prepare('start', [guest]);
  const capture = await f.pair();
  const event = capture.event();
  assert.equal((await capture.send([event])).accepted, 1);
  const reaper = retentionService(f.store, f.clock);
  await f.operate(f.host, 'revoke', { memberId: guest.memberId });
  f.advance(20_000);
  const key = roomKey(f.roomId);
  assert.equal(await reaper.reapRoom(f.roomId), 1);
  await assert.rejects(() => f.rooms.reconnect(f.roomId, guest), { status: 401 });
  assert.equal((await capture.send([event])).acks[0]?.status, 'duplicate');
  await assert.rejects(() => capture.send([capture.event({ seq: 2 })]), { status: 403 });
  f.advance(100_000);
  await assert.rejects(() => capture.send([event]), { status: 410 });
  assert.equal(await reaper.reapRoom(f.roomId), 1);
  const room = await read(f.store, key) as Room;
  assert.equal(room.captures[0]?.id, capture.grant.sessionId);
  assert.equal(room.captures[0]?.credential, '');
  assert.equal(room.members[0]?.csrf, '');
  await assert.rejects(() => capture.send([event]), { status: 403 });
});

test('R12 minimized tombstone is retryable and protected by the independently confirmed copy window', async context => {
  const f = await phaseOneFixture();
  const key = ledgerKey(f.roomId);
  const op = { expectedVersion: (await f.status()).version, opId: 'deletion', data: {} };
  await f.rooms.mutate(f.roomId, f.host, 'delete', op);
  await f.lifecycle.deleteRoom(f.operator, f.roomId);
  const tombstone = await read(f.store, key) as object;
  assert.deepEqual(Object.keys(tombstone).sort(), ['deleted', 'deletedAt', 'generation', 'ownerProof', 'requested']);
  assert.doesNotMatch(JSON.stringify(tombstone), /example\.invalid|架空会議/);
  context.diagnostic(`Tombstone JSON bytes: ${Buffer.byteLength(JSON.stringify(tombstone))}`);
  assert.deepEqual(await f.rooms.mutate(f.roomId, f.host, 'delete', op), { state: 'quarantined', deleted: true });
  await assert.rejects(() => f.rooms.mutate(f.roomId, f.outsider, 'delete', op), { status: 403 });
  const reaper = retentionService(f.store, f.clock);
  const safe = { minimumAgeMs: minimumTombstoneAge, copiesExpired: () => true };
  assert.equal(await reaper.reapTombstones(safe), 0);
  f.advance(minimumTombstoneAge);
  assert.equal(await reaper.reapTombstones({ ...safe, copiesExpired: () => false }), 0);
  await seed(f.store, { [aiKey(f.roomId)]: { old: true } });
  assert.equal(await reaper.reapTombstones(safe), 0);
  await f.store.transact([aiKey(f.roomId)], () => ({ value: null, writes: { [aiKey(f.roomId)]: null } }));
  const measure = measuredStore(f.store);
  assert.equal(await retentionService(measure.store, f.clock).reapTombstones(safe), 1);
  context.diagnostic(JSON.stringify({ tombstoneReap: measure.counts, candidates: 1 }));
  assert.equal(await read(f.store, key), undefined);
});

async function oldCopy() {
  const f = await phaseOneFixture();
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  await f.prepare('start', [guest]);
  const capture = await f.pair();
  await capture.send([capture.event()]);
  await f.operate(f.host, 'state', { action: 'end' });
  const room = await read(f.store, roomKey(f.roomId)) as Room;
  const ledger = await read(f.store, ledgerKey(f.roomId)) as Ledger;
  await seed(f.store, { [aiKey(f.roomId)]: { jobs: [{ state: 'running' }], context: 'synthetic-derived' },
    [minutesKey(f.roomId)]: { state: 'draft', content: 'synthetic-minutes' } });
  const current = { roomId: f.roomId, deleted: false, expires: ledger.expires,
    generation: room.generation, consentVersion: room.consentVersion, version: room.version };
  return { f, current, guest, capture };
}

for (const outcome of ['deleted', 'expired', 'unavailable', 'missing', 'inconsistent', 'old-consent', 'review'] as const) {
  test(`R12/R16 isolated recovery: ${outcome}`, async () => {
    const { f, current, guest, capture } = await oldCopy();
    const authority: RecoveryAuthority = { async read() {
      if (outcome === 'unavailable') throw new Error('synthetic-independent-outage');
      if (outcome === 'missing') return undefined;
      return { ...current, deleted: current.deleted || outcome === 'deleted',
        roomId: outcome === 'inconsistent' ? 'another-room' : current.roomId,
        consentVersion: current.consentVersion + Number(outcome === 'old-consent') };
    } };
    if (outcome === 'expired') f.advance(7 * day);
    const reconcile = () => isolatedReconciler(f.store, authority, f.clock).reconcile(f.roomId);
    const expected = outcome === 'deleted' || outcome === 'expired' ? 'purged' :
      outcome === 'review' ? 'review-required' : 'blocked';
    assert.equal(await reconcile(), expected);
    // Run with a new reconciler instance, as after process restart.
    assert.equal(await reconcile(), expected);
    if (expected === 'purged') {
      for (const key of [roomKey(f.roomId), aiKey(f.roomId), minutesKey(f.roomId)]) {
        assert.equal(await read(f.store, key), undefined);
      }
      const remaining = await f.store.transact([], async (_rows, reads) => ({
        value: (await reads.page(captionCollection(f.roomId), { limit: 1, keysOnly: true })).size
      }));
      assert.equal(remaining, 0);
    }
    if (outcome === 'review') {
      assert.equal(await read(f.store, aiKey(f.roomId)), undefined);
      assert.equal(await read(f.store, minutesKey(f.roomId)), undefined);
      await assert.rejects(() => f.rooms.reconnect(f.roomId, guest), { status: 410 });
      await assert.rejects(() => capture.send([capture.event()]), { status: 410 });
      current.deleted = true;
      assert.equal(await reconcile(), 'purged');
    }
  });
}

test('R10/R16 restored API refuses read, login, capture, AI and maintenance after startup', async () => {
  const { f } = await oldCopy();
  let reads = 0;
  const store: Store = { ...f.store, transact(keys, run) {
    reads++;
    return f.store.transact(keys, run);
  } };
  const server = coreServer(store, { clock: f.clock, isolatedRecovery: true, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    for (const path of ['/health', '/auth/login', '/admin/deletion', `/rooms/${f.roomId}/snapshot`,
      `/rooms/${f.roomId}/minutes`, `/rooms/${f.roomId}/private`, `/capture/${f.roomId}/batch`]) {
      const post = /login|private|batch/.test(path);
      const response = await fetch(base + path, { ...(post && { method: 'POST', body: '{}' }) });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: 'unavailable' });
    }
    await server.runMaintenance();
    assert.equal(reads, 0);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('R12/R15 recovery resumes after a committed page and keeps budget debt', async context => {
  const { f, current } = await oldCopy();
  const collection = captionCollection(f.roomId);
  await seed(f.store, Object.fromEntries(Array.from({ length: 101 }, (_, i) =>
    [`${collection}/synthetic-${i}`, { synthetic: true }])));
  const budget = 'budgetreservations/synthetic-recovery';
  const debt = { state: 'pending', maximum: 100, actual: null };
  await seed(f.store, { [budget]: debt });
  current.deleted = true;
  const authority = { async read() { return current; } };
  let calls = 0;
  const faulty: Store = {
    ...f.store,
    transact(keys, run) {
      return f.store.transact(keys, async (records, reads) => {
        const result = await run(records, reads);
        if (Object.keys(result.writes ?? {}).some(key => key.startsWith(collection)) && ++calls === 2) {
          throw new Error('synthetic-interruption');
        }
        return result;
      });
    }
  };
  await assert.rejects(() => isolatedReconciler(faulty, authority, f.clock).reconcile(f.roomId), { status: 503 });
  f.advance(2000);
  const measured = measuredStore(f.store);
  const time = performance.now();
  assert.equal(await isolatedReconciler(measured.store, authority, f.clock).reconcile(f.roomId), 'purged');
  context.diagnostic(JSON.stringify({ recoveryAfterPartial: measured.counts,
    memoryMs: Number((performance.now() - time).toFixed(2)) }));
  assert.deepEqual(await read(f.store, budget), debt);
  assert.equal(await read(f.store, roomKey(f.roomId)), undefined);
  const left = await f.store.transact([], async (_rows, reads) => ({
    value: (await reads.page(collection, { limit: 1, keysOnly: true })).size
  }));
  assert.equal(left, 0);
});

test('R12 isolated store seal blocks normal API after restart without the recovery flag', async () => {
  const { f } = await oldCopy();
  await isolatedReconciler(f.store, { async read() { return undefined; } }, f.clock).seal();
  const server = coreServer(f.store, { clock: f.clock, autoMaintenance: false, log: () => undefined })
    .listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`);
    assert.equal(response.status, 503);
    await server.runMaintenance();
    assert.ok(await read(f.store, aiKey(f.roomId)));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
