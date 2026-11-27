import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { synthetic } from '@kpn/test-fixtures';
import { emulatorRequest, firestoreDocuments } from '../scripts/local-emulator-client';

const execute = (action: 'seed' | 'reset') => execFileSync(process.execPath,
  ['--import', 'tsx', 'scripts/emulator-data.ts', action], { stdio: 'pipe' });

test('Firestore Emulator denies guest and signed-in clients and resets seeded shared data', async () => {
  // The Auth suite owns Auth reset. This test runs sequentially in CI.
  execute('reset');
  execute('seed');
  const path = `${firestoreDocuments}/rooms/${synthetic.roomId}`;
  assert.equal((await emulatorRequest('firestore', path, { headers: { Authorization: 'Bearer owner' } })).status, 200);
  const guest = await emulatorRequest('firestore', path);
  assert.equal(guest.status, 403);
  const signup = await emulatorRequest('auth', '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-emulator-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"returnSecureToken":true}'
  });
  assert.equal(signup.status, 200);
  const token = (await signup.json() as { idToken: string }).idToken;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  assert.equal((await emulatorRequest('firestore', path, { headers })).status, 403);
  assert.equal((await emulatorRequest('firestore', path, { method: 'PATCH', headers, body: '{"fields":{}}' })).status, 403);
  execute('reset');
  assert.equal((await emulatorRequest('firestore', path, { headers: { Authorization: 'Bearer owner' } })).status, 404);
});
