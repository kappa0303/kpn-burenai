import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { coreServer } from '../apps/api/src/core/http';
import { memoryStore } from '../apps/api/src/core/store';
import { verifySynthetic } from './p1-fixture';

test('Firebase origin requires secure cookies and rejects untrusted origins', async () => {
  assert.throws(() => coreServer(memoryStore(), { webOrigin: 'https://kpn-burenai.web.app' }));
  assert.throws(() => coreServer(memoryStore(), { webOrigin: 'https://attacker.invalid', secureCookies: true }));
  const server = coreServer(memoryStore(), { webOrigin: 'https://kpn-burenai.web.app', secureCookies: true,
    account: verifySynthetic, autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/auth/login`;
    const request = (origin: string) => fetch(url, { method: 'POST', headers: { Origin: origin,
      'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'host@example.invalid', password: 'synthetic-password' }) });
    assert.equal((await request('https://attacker.invalid')).status, 403);
    const response = await request('https://kpn-burenai.web.app');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
