import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hour, ledgerKey, sessionKey } from '../apps/api/src/core/rooms';
import { minimumTombstoneAge, retentionService } from '../apps/api/src/core/retention';
import { firestoreStore } from '../apps/api/src/core/store';
import { phaseOneFixture } from './p1-fixture';

test('Firestore retention indexes, counts and transactional reclamation', async () => {
  const f = await phaseOneFixture(firestoreStore());
  const retention = retentionService(f.store, f.clock);
  const before = await f.lifecycle.report(f.operator);
  await f.operate(f.host, 'delete', {});
  const queued = await f.lifecycle.report(f.operator);
  assert.equal(queued.queued, before.queued + 1);
  await f.lifecycle.deleteRoom(f.operator, f.roomId);
  const after = await f.lifecycle.report(f.operator);
  assert.equal(after.complete, before.complete + 1);
  assert.equal(after.queued, before.queued);
  f.advance(8 * hour);
  assert.ok(await retention.reapSessions() >= 3);
  const read = (key: string) => f.store.transact([key], records => ({ value: records.get(key) }));
  assert.equal(await read(sessionKey(f.host.credential)), undefined);
  const window = { minimumAgeMs: minimumTombstoneAge, copiesExpired: (id: string) => id === f.roomId };
  assert.equal(await retention.reapTombstones(window), 1);
  assert.equal(await read(ledgerKey(f.roomId)), undefined);
});
