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

test('Phase 1 Auth transport checks allowlisted demo credentials and separates operator', async () => {
  const { seedLocalPrincipals, syntheticPassword } = await import('../scripts/seed-p1');
  const { emulatorAccount } = await import('../apps/api/src/core/security');
  await seedLocalPrincipals();
  assert.equal((await emulatorAccount('host@example.invalid', syntheticPassword)).role, 'host');
  assert.equal((await emulatorAccount('operator@example.invalid', syntheticPassword)).role, 'operator');
  await assert.rejects(emulatorAccount('host@example.invalid', 'wrong-synthetic'), { status: 401 });
  await assert.rejects(emulatorAccount('unknown@example.invalid', syntheticPassword), { status: 401 });
});
