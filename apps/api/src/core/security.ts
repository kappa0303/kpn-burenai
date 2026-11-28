import { createHash, createHmac, randomBytes, timingSafeEqual, createPublicKey, verify } from 'node:crypto';
import { assertLocalEnvironment, local } from '../local-config';

export const token = () => randomBytes(24).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const mac = (key: string, value: string) => createHmac('sha256', key).update(value).digest('hex');
export function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class Refused extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export function reject(status: number, code: string): never { throw new Refused(status, code); }

export type Principal = { id: string; role: 'host' | 'operator' };
export type VerifyAccount = (email: string, password: string) => Promise<Principal>;
const roles = new Map<string, Principal['role']>([
  ['host@example.invalid', 'host'], ['host-two@example.invalid', 'host'], ['operator@example.invalid', 'operator']
]);

export const emulatorAccount: VerifyAccount = async (email, password) => {
  assertLocalEnvironment(process.env);
  const role = roles.get(email);
  if (!role) reject(401, 'unauthenticated');
  const response = await fetch(
    `http://${local.authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-emulator-key`,
    { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }) }
  );
  if (!response.ok) reject(401, 'unauthenticated');
  const account = await response.json() as { localId?: string; email?: string };
  if (!account.localId || account.email !== email) reject(401, 'unauthenticated');
  return { id: account.localId, role };
};

export function publicKey(encoded: string) {
  try {
    const key = createPublicKey({ key: Buffer.from(encoded, 'base64url'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType === 'ed25519' && key.export({ type: 'spki', format: 'der' }).toString('base64url') === encoded) {
      return key;
    }
  } catch { /* Invalid input is handled without exposing the key material. */ }
  return reject(400, 'invalid-input');
}

export function proofInput(path: string, credential: string, raw: string, timestamp: number, nonce: string) {
  return JSON.stringify(['POST', path, digest(credential), digest(raw), timestamp, nonce]);
}

export function checkProof(encoded: string, signature: string, message: string) {
  if (!verify(null, Buffer.from(message), publicKey(encoded), Buffer.from(signature, 'base64url'))) {
    reject(403, 'forbidden');
  }
}
