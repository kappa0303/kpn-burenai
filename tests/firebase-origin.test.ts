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
    assert.match(response.headers.get('set-cookie')!, /^__session=.*HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('preview is constrained to the configured project preview origin', async () => {
  const preview = 'https://kpn-burenai--trial-123abc.web.app';
  for (const bad of ['https://other--trial-123abc.web.app', 'https://kpn-burenai--trial-123abc.web.app.attacker.invalid',
    'http://kpn-burenai--trial-123abc.web.app']) {
    assert.throws(() => coreServer(memoryStore(), { webOrigin: bad, secureCookies: true }));
  }
  assert.throws(() => coreServer(memoryStore(), { webOrigin: preview }));
  const server = coreServer(memoryStore(), { webOrigin: preview, secureCookies: true, account: verifySynthetic,
    autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/auth/login`;
    const send = (origin: string) => fetch(url, { method: 'POST', headers: { Origin: origin,
      'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'host@example.invalid', password: 'synthetic-password' }) });
    assert.equal((await send('https://kpn-burenai.web.app')).status, 403);
    assert.equal((await send(preview)).status, 200);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('cloud caption endpoint admits only the configured extension origin', async () => {
  const trusted = 'abcdefghijklmnopabcdefghijklmnop';
  assert.throws(() => coreServer(memoryStore(), { webOrigin: 'https://kpn-burenai.web.app', secureCookies: true,
    syntheticExtension: true }));
  const server = coreServer(memoryStore(), { webOrigin: 'https://kpn-burenai.web.app', secureCookies: true,
    captureExtensionId: trusted, autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const preflight = (id: string) => fetch(base + '/api/capture/room/batch', { method: 'OPTIONS', headers: {
      Origin: 'chrome-extension://' + id, 'Access-Control-Request-Method': 'POST' } });
    const accepted = await preflight(trusted);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.headers.get('access-control-allow-origin'), 'chrome-extension://' + trusted);
    assert.equal((await preflight('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status, 403);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('cloud maintenance rejects untrusted calls and does not expose its secret', async () => {
  const secret = 'A'.repeat(43);
  const server = coreServer(memoryStore(), { webOrigin: 'https://kpn-burenai.web.app', secureCookies: true,
    maintenanceToken: secret, autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/internal/maintenance`;
    const post = (value?: string) => fetch(url, { method: 'POST', headers: value ? { Authorization: `Bearer ${value}` } : {} });
    assert.equal((await post()).status, 403);
    assert.equal((await post('B'.repeat(43))).status, 403);
    const success = await post(secret);
    assert.equal(success.status, 200);
    assert.doesNotMatch(await success.text(), new RegExp(secret));
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('maintenance reports failure when storage is unavailable', async () => {
  const base = memoryStore();
  const server = coreServer({ ...base, async listLedgers() { throw new Error('storage-down'); } }, {
    webOrigin: 'https://kpn-burenai.web.app', secureCookies: true, maintenanceToken: 'A'.repeat(43),
    autoMaintenance: false, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/internal/maintenance`;
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${'A'.repeat(43)}` } });
    assert.equal(response.status, 503);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
