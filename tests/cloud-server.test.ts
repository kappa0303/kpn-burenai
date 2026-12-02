import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudServer } from '../apps/api/src/cloud';

test('cloud composition refuses invalid budgets and keeps all services unstarted', () => {
  const config = { accessToken: async () => 'synthetic-token', firebaseWebKey: 'synthetic-web-key',
    geminiKey: 'synthetic-ai-key', roles: new Map([['host-uid', 'host' as const]]),
    captureExtensionId: 'abcdefghijklmnopabcdefghijklmnop', maintenanceToken: 'A'.repeat(43), aiBudgetMicros: 1000000,
    maxInputTokens: 1000, maxOutputTokens: 100, inputMicrosPerToken: 90, outputMicrosPerToken: 750, maximumMicros: 200000 };
  assert.throws(() => cloudServer({ ...config, inputMicrosPerToken: 89 }));
  assert.throws(() => cloudServer({ ...config, outputMicrosPerToken: 749 }));
  assert.throws(() => cloudServer({ ...config, maintenanceToken: '' }));
  assert.throws(() => cloudServer({ ...config, captureExtensionId: '' }));
  assert.throws(() => cloudServer({ ...config, webOrigin: 'http://127.0.0.1:5173' }));
  assert.throws(() => cloudServer({ ...config, aiBudgetMicros: 200_000_001 }));
  assert.throws(() => cloudServer({ ...config, maximumMicros: 250_001 }));
  const server = cloudServer(config);
  assert.equal(server.listening, false);
});

test('cloud API authenticates through Firebase and emits the Hosting session cookie', async () => {
  const documents = new Map<string, { name: string; fields: object }>();
  const server = cloudServer({ accessToken: async () => 'synthetic-token', firebaseWebKey: 'synthetic-web-key',
    geminiKey: 'synthetic-ai-key', roles: new Map([['host-uid', 'host']]),
    captureExtensionId: 'abcdefghijklmnopabcdefghijklmnop', maintenanceToken: 'A'.repeat(43),
    aiBudgetMicros: 1000000, maxInputTokens: 1000, maxOutputTokens: 100,
    inputMicrosPerToken: 90, outputMicrosPerToken: 750, maximumMicros: 200000,
    async transport(url, init) {
      const path = String(url);
      if (path.startsWith('https://identitytoolkit.googleapis.com/')) return Response.json({
        localId: 'host-uid', email: 'host@example.invalid', registered: true
      });
      const body = JSON.parse(String(init?.body)) as { documents?: string[]; writes?: { update?: { name: string; fields: object }; delete?: string }[] };
      if (path.endsWith(':beginTransaction')) return Response.json({ transaction: 'fixture' });
      if (path.endsWith(':batchGet')) return Response.json(body.documents!.map(name => documents.has(name) ? { found: documents.get(name) } : { missing: name }));
      if (path.endsWith(':commit')) { for (const write of body.writes!) {
        if (write.update) documents.set(write.update.name, write.update);
        if (write.delete) documents.delete(write.delete);
      } return Response.json({}); }
      if (path.endsWith(':rollback')) return Response.json({});
      throw new Error('unexpected-test-request');
    } }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/auth/login`;
    const response = await fetch(url, { method: 'POST', headers: { Origin: 'https://kpn-burenai.web.app',
      'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'host@example.invalid', password: 'synthetic-password' }) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie')!, /^__session=.*; Secure/);
    assert.equal((await response.json() as { role: string }).role, 'host');
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
