import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firestoreStore } from '../apps/api/src/core/store';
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
