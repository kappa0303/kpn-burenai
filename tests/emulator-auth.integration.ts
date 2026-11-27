import assert from 'node:assert/strict';
import { test } from 'node:test';
import { local } from '../apps/api/src/local-config';
import { authAccounts, emulatorRequest } from '../scripts/local-emulator-client';

test('Auth Emulator issues a demo token and resets the synthetic account', async () => {
  const before = await emulatorRequest('auth', authAccounts, { method: 'DELETE' });
  assert.equal(before.status, 200);
  const email = 'foundation-auth@example.invalid';
  const create = await emulatorRequest('auth', '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-emulator-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'synthetic-only-unusable', returnSecureToken: true })
  });
  assert.equal(create.status, 200);
  const data = await create.json() as { idToken?: string };
  assert.equal(typeof data.idToken, 'string');
  const payload = JSON.parse(Buffer.from(data.idToken!.split('.')[1]!, 'base64url').toString('utf8')) as { aud: string };
  assert.equal(payload.aud, local.projectId);
  const reset = await emulatorRequest('auth', authAccounts, { method: 'DELETE' });
  assert.equal(reset.status, 200);
  const signIn = await emulatorRequest('auth', '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-emulator-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'synthetic-only-unusable', returnSecureToken: true })
  });
  assert.equal(signIn.status, 400);
  const failure = await signIn.json() as { error: { message: string } };
  assert.match(failure.error.message, /^(EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS)$/);
});
