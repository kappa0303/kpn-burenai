import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { coreServer } from '../apps/api/src/core/http';
import { geminiProviders } from '../apps/api/src/core/gemini-provider';
import { realAiBudget } from '../apps/api/src/core/real-ai-budget';
import { phaseOneFixture, verifySynthetic } from './p1-fixture';

test('API private AI dispatch uses reserved provider and keeps private question out of shared calls', async () => {
  const f = await phaseOneFixture();
  const member = await f.join();
  await f.operate(f.host, 'approve', { memberId: member.memberId });
  await f.prepare('start', [member]);
  const payloads: string[] = [];
  const providers = geminiProviders({ apiKey: 'synthetic-only', model: 'gemini-2.5-flash-lite', clock: f.clock,
    budget: realAiBudget(f.store, '2026-12', 10000), maximumMicros: 5000, maxInputTokens: 1000,
    maxOutputTokens: 100, inputMicrosPerToken: 1, outputMicrosPerToken: 2,
    async transport(url, init) {
      const body = String(init?.body); payloads.push(body);
      if (String(url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 10 }));
      const parsed = JSON.parse(body) as { contents: { parts: { text: string }[] }[] };
      const input = JSON.parse(parsed.contents[0]!.parts[0]!.text) as { scope: string; requestId: string };
      return new Response(JSON.stringify({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ok', scope: input.scope,
          requestId: input.requestId, certainty: 'insufficient', topic: null, items: [] }) }] } }] }));
    } });
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, providers, log: () => undefined }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/${f.roomId}/`;
    const headers = { Cookie: `kpn_local_session=${member.credential}`, 'X-CSRF-Token': member.csrf,
      Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json' };
    const canary = 'PRIVATE_CANARY_ONLY';
    const response = await fetch(base + 'private', { method: 'POST', headers,
      body: JSON.stringify({ requestId: 'private-request', question: canary }) });
    assert.equal(response.status, 200); assert.equal((await response.json() as { scope: string }).scope, 'private');
    assert.equal(payloads.length, 2); assert.ok(payloads.every(body => body.includes(canary)));
    const shared = await fetch(base + 'shared', { method: 'POST', headers,
      body: JSON.stringify({ requestId: 'shared-request', text: '共有の質問' }) });
    assert.equal(shared.status, 200);
    assert.ok(payloads.length >= 4); assert.ok(payloads.slice(2).every(body => !body.includes(canary)));
    await f.operate(f.host, 'consent', { version: (await f.status()).consentVersion, accept: false });
    const count = payloads.length;
    const blocked = await fetch(base + 'private', { method: 'POST', headers,
      body: JSON.stringify({ requestId: 'after-revoke', question: canary }) });
    assert.equal(blocked.status, 403); assert.equal(payloads.length, count);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
