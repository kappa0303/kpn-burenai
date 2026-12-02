import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firebaseAccount } from '../apps/api/src/core/firebase-account';

test('Firebase login assigns roles by server-side UID and rejects other identities', async () => {
  let id = 'host-uid';
  let received = '';
  const verify = firebaseAccount({ webApiKey: 'synthetic-key', roles: new Map([['host-uid', 'host']]),
    async transport(_url, init) { received = String(init?.body);
      return new Response(JSON.stringify({ localId: id, email: 'host@example.invalid', registered: true })); } });
  assert.deepEqual(await verify('host@example.invalid', 'synthetic-password'), { id: 'host-uid', role: 'host' });
  assert.match(received, /synthetic-password/);
  id = 'unlisted';
  await assert.rejects(verify('host@example.invalid', 'synthetic-password'), { status: 401 });
  await assert.rejects(verify('different@example.invalid', 'synthetic-password'), { status: 401 });
});
test('Firebase login errors do not disclose credentials', async () => {
  const verify = firebaseAccount({ webApiKey: 'synthetic-key', roles: new Map([['host-uid', 'host']]),
    async transport() { throw new Error('synthetic-password'); } });
  await assert.rejects(verify('host@example.invalid', 'synthetic-password'), error => {
    assert.doesNotMatch(String(error), /synthetic-password/); return true;
  });
});
