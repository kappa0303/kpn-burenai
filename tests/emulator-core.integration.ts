import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firestoreStore } from '../apps/api/src/core/store';
import { aiKey } from '../apps/api/src/core/rooms';
import { sharedMeetingAi } from '../apps/api/src/core/ai-shared';
import { captionService } from '../apps/api/src/core/captions';
import { phaseOneFixture } from './p1-fixture';

test('Phase 1 Firestore transaction persists ACK across service instances, isolates stop and deletes', async () => {
  const f = await phaseOneFixture(firestoreStore());
  await f.prepare();
  const pair = await f.pair();
  const event = pair.event();
  assert.equal((await pair.send([event])).acks[0]?.status, 'accepted');
  const restarted = captionService(firestoreStore(), f.clock);
  const { credential, sessionId, generation } = pair.grant;
  const batch = { sessionId, generation, events: [event] };
  const signed = pair.client.request(`/api/capture/${f.roomId}/batch`, credential, batch, f.clock());
  const ack = await restarted.submit(f.roomId, 'batch', credential, signed.proof, signed.raw) as { accepted: number };
  assert.equal(ack.accepted, 0);
  await f.operate(f.host, 'state', { action: 'pause' });
  await assert.rejects(pair.send([pair.event({ seq: 2, revision: 2 })]), { status: 403 });
  await f.operate(f.host, 'delete', {});
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), { status: 404 });
});

test('Phase 3 Firestore persists the shared cursor and idempotent publication, then deletes AI state', async () => {
  const f = await phaseOneFixture(firestoreStore());
  await f.prepare();
  const pair = await f.pair();
  await pair.send([pair.event({ state: 'final', finalReason: 'idle', text: '話題：会場。白会場に決定します。' })]);
  const before = (await f.status()).cursor;
  const ai = sharedMeetingAi(f.store, f.clock);
  const result = await ai.runPeriodic(f.roomId, f.host);
  assert.equal((result as { status: string }).status, 'complete');
  const restarted = sharedMeetingAi(firestoreStore(), f.clock);
  assert.deepEqual(await restarted.runPeriodic(f.roomId, f.host), result);
  assert.match(JSON.stringify(await restarted.read(f.roomId, f.host, 'timeline')), /白会場/);
  assert.match(JSON.stringify(await f.rooms.view(f.roomId, f.host, 'sync', before)), /"kind":"ai"/);
  await f.operate(f.host, 'delete', {});
  await f.lifecycle.deleteRoom(f.operator, f.roomId);
  const key = aiKey(f.roomId);
  assert.equal(await f.store.transact([key], records => ({ value: records.get(key) })), undefined);
});

test('Phase 4 maintenance recovers a queued minutes job and deletes it at the retention boundary', async () => {
  const { coreServer } = await import('../apps/api/src/core/http');
  const { minutesService } = await import('../apps/api/src/core/minutes');
  const { day, minutesKey } = await import('../apps/api/src/core/rooms');
  const f = await phaseOneFixture(firestoreStore());
  await f.prepare();
  await f.operate(f.host, 'state', { action: 'end' });
  const reopened = firestoreStore();
  const server = coreServer(reopened, { clock: f.clock, autoMaintenance: false, log: () => {} });
  await server.runMaintenance();
  const minutes = await minutesService(reopened, f.clock).access(f.roomId, f.host, 'read') as { state: string };
  assert.equal(minutes.state, 'draft');
  f.advance(7 * day);
  await server.runMaintenance();
  const key = minutesKey(f.roomId);
  assert.equal(await reopened.transact([key], records => ({ value: records.get(key) })), undefined);
});

test('Phase 4A Firestore stop and batch serialize with no receipt for rejected input', async () => {
  const f = await phaseOneFixture(firestoreStore());
  await f.prepare();
  const pair = await f.pair();
  const expectedVersion = (await f.status()).version;
  const event = pair.event();
  const [stopped, submitted] = await Promise.allSettled([
    f.rooms.mutate(f.roomId, f.host, 'state', { opId: 'race-stop', expectedVersion, data: { action: 'pause' } }),
    pair.send([event])
  ]);
  assert.equal(stopped.status, 'fulfilled');
  const snapshot = await f.rooms.view(f.roomId, f.host, 'snapshot') as { captions: unknown[] };
  if (submitted.status === 'fulfilled') {
    assert.equal(submitted.value.accepted, 1);
    assert.deepEqual(snapshot.captions, [event]);
    assert.equal((await pair.send([event])).acks[0]?.status, 'duplicate');
  } else {
    assert.equal(submitted.reason.status, 403);
    assert.deepEqual(snapshot.captions, []);
    await assert.rejects(pair.send([event]), { status: 403 });
  }
  await assert.rejects(pair.send([pair.event({ seq: 2, revision: 2 })]), { status: 403 });
  await f.operate(f.host, 'delete', {});
  await f.lifecycle.deleteRoom(f.operator, f.roomId);
});
