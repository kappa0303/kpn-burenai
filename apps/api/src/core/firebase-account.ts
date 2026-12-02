import { reject } from './security';
import type { Principal, VerifyAccount } from './security';

type Options = { webApiKey: string; roles: ReadonlyMap<string, Principal['role']>; transport?: typeof fetch };
// Server-side email/password sign-in. UIDs, rather than display names or email
// addresses, determine roles. Existing room sessions still enforce CSRF and expiry.
export function firebaseAccount(options: Options): VerifyAccount {
  if (!options.webApiKey || options.roles.size === 0 || [...options.roles].some(([uid, role]) =>
    !/^[A-Za-z0-9:_-]{1,128}$/.test(uid) || (role !== 'host' && role !== 'operator'))) {
    throw new Error('invalid-auth-configuration');
  }
  const roles = new Map(options.roles);
  const transport = options.transport ?? fetch;
  return async (email, password) => {
    if (!email || !password || email.length > 320 || password.length > 1024) return reject(401, 'unauthenticated');
    try {
      const response = await transport('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': options.webApiKey },
        body: JSON.stringify({ email, password, returnSecureToken: true })
      });
      if (!response.ok) return reject(401, 'unauthenticated');
      const body = await response.text();
      if (Buffer.byteLength(body) > 20000) return reject(401, 'unauthenticated');
      const result = JSON.parse(body) as { localId?: unknown; email?: unknown; registered?: unknown };
      if (typeof result.localId !== 'string' || result.email !== email || result.registered !== true) return reject(401, 'unauthenticated');
      const role = roles.get(result.localId);
      if (!role) return reject(401, 'unauthenticated');
      return { id: result.localId, role };
    } catch { return reject(401, 'unauthenticated'); }
  };
}
