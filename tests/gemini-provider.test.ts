import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geminiProviders } from '../apps/api/src/core/gemini-provider';
import type { RealAiBudget } from '../apps/api/src/core/gemini-provider';
import type { MeetingPrivateRequest } from '@kpn/contracts';

const request: MeetingPrivateRequest = { scope: 'private', purpose: 'private-chat', question: '状況は？',
  roomId: 'room', requestId: 'request', reservationId: 'reservation', rateVersion: 'rate', consentVersion: 1,
  policyVersion: 1, generation: 1, dataVersion: 0, deadline: 4102444800000,
  limits: { inputBytes: 24000, outputBytes: 12000 }, hasGaps: false, context: [] };
function setup(transport: typeof fetch, allowed = true) {
  const entries: unknown[] = [];
  const budget: RealAiBudget = { async reserve(id, max) { entries.push(['reserve', id, max]); return allowed; },
    async settle(id, value) { entries.push(['settle', id, value]); } };
  const provider = geminiProviders({ apiKey: 'synthetic-test-key', budget,
    maximumMicros: 5000, maxInputTokens: 1000, maxOutputTokens: 100, inputMicrosPerToken: 1,
    outputMicrosPerToken: 2, transport }).private;
  return { provider, entries };
}
test('real provider refuses to dispatch when budget reservation is denied', async () => {
  let calls = 0;
  const { provider, entries } = setup(async () => { calls++; throw new Error(); }, false);
  assert.equal((await provider.generatePrivate(request, new AbortController().signal, async () => {}) as { status: string }).status, 'refused');
  assert.equal(calls, 0); assert.equal(entries.length, 1);
});
test('real provider isolates private input and settles metered cost', async () => {
  let body = '';
  const { provider, entries } = setup(async (_url, init) => {
    assert.match(String(_url), /\/models\/gemini-3\.5-flash-lite:(countTokens|generateContent)$/);
    body = String(init?.body);
    if (String(_url).endsWith(':countTokens')) return new Response(JSON.stringify({ totalTokens: 10 }));
    return new Response(JSON.stringify({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 },
      candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ok', scope: 'private', requestId: 'request',
        certainty: 'insufficient', topic: null, items: [] }) }] } }] }));
  });
  const result = await provider.generatePrivate(request, new AbortController().signal, async () => {}) as { status: string; usage: number };
  assert.equal(result.status, 'ok'); assert.equal(result.usage, 26);
  assert.match(body, /状況は/);
  assert.equal(JSON.parse(body).generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL'); assert.deepEqual(entries[1], ['settle', 'reservation', { kind: 'known', micros: 26 }]);
});
test('unknown costs are not released on transport error, malformed usage or aborted request', async () => {
  for (const transport of [async () => { throw new Error('do not log'); }, async () => new Response('{}')]) {
    const { provider, entries } = setup(transport);
    assert.equal((await provider.generatePrivate(request, new AbortController().signal, async () => {}) as { status: string }).status, 'refused');
    assert.deepEqual(entries[1], ['settle', 'reservation', { kind: 'unknown' }]);
  }
  const { provider, entries } = setup(async () => { throw new Error(); });
  const controller = new AbortController(); controller.abort();
  await provider.generatePrivate(request, controller.signal, async () => {}); assert.equal(entries.length, 0);
});
test('input over token ceiling never reaches generation', async () => {
  const urls: string[] = [];
  const { provider, entries } = setup(async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ totalTokens: 1001 }));
  });
  const result = await provider.generatePrivate(request, new AbortController().signal, async () => {}) as { status: string };
  assert.equal(result.status, 'refused');
  assert.equal(urls.length, 1); assert.match(urls[0]!, /:countTokens$/);
  assert.deepEqual(entries[1], ['settle', 'reservation', { kind: 'unknown' }]);
});

test('revocation between token count and generation prevents the second dispatch', async () => {
  const urls: string[] = [];
  const { provider, entries } = setup(async (url) => { urls.push(String(url)); return Response.json({ totalTokens: 10 }); });
  let checks = 0;
  const answer = await provider.generatePrivate(request, new AbortController().signal, async () => {
    if (++checks === 2) throw new Error('consent-withdrawn');
  }) as { status: string };
  assert.equal(answer.status, 'refused');
  assert.equal(urls.length, 1); assert.match(urls[0]!, /:countTokens$/);
  assert.deepEqual(entries[1], ['settle', 'reservation', { kind: 'unknown' }]);
});

test('minutes use their dedicated reservation, not the normal budget', async () => {
  const calls: string[] = [];
  const budget = (label: string): RealAiBudget => ({
    async reserve() { calls.push(`reserve-${label}`); return true; },
    async settle() { calls.push(`settle-${label}`); }
  });
  const provider = geminiProviders({ apiKey: 'synthetic-key', budget: budget('normal'), minutesBudget: budget('minutes'),
    maximumMicros: 5000, maxInputTokens: 1000, maxOutputTokens: 100, inputMicrosPerToken: 1,
    outputMicrosPerToken: 2, async transport() { throw new Error('synthetic-offline'); } });
  const { question: _question, ...common } = request;
  void _question;
  await provider.shared.generateShared({ ...common, scope: 'shared', purpose: 'minutes', currentTopic: null, agendaTitles: [] },
    new AbortController().signal, async () => {});
  assert.deepEqual(calls, ['reserve-minutes', 'settle-minutes']);
});
