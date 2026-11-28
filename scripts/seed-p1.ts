import { emulatorAccount } from '../apps/api/src/core/security';
import { emulatorRequest } from './local-emulator-client';

export const syntheticPassword = 'synthetic-local-only-2026';
export const syntheticEmails = ['host@example.invalid', 'host-two@example.invalid', 'operator@example.invalid'];

export async function seedLocalPrincipals() {
  for (const email of syntheticEmails) {
    const response = await emulatorRequest('auth', '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-emulator-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: syntheticPassword, returnSecureToken: false })
    });
    if (!response.ok) await emulatorAccount(email, syntheticPassword);
  }
}
