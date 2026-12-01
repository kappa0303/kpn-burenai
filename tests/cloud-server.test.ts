import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudServer } from '../apps/api/src/cloud';

test('cloud composition refuses invalid budgets and keeps all services unstarted', () => {
  const config = { accessToken: async () => 'synthetic-token', firebaseWebKey: 'synthetic-web-key',
    geminiKey: 'synthetic-ai-key', roles: new Map([['host-uid', 'host' as const]]),
    captureExtensionId: 'abcdefghijklmnopabcdefghijklmnop', aiBudgetMicros: 1000000,
    maxInputTokens: 1000, maxOutputTokens: 100, inputMicrosPerToken: 1, outputMicrosPerToken: 2, maximumMicros: 2000 };
  assert.throws(() => cloudServer({ ...config, aiBudgetMicros: 300_000_001 }));
  assert.throws(() => cloudServer({ ...config, maximumMicros: 250_001 }));
  const server = cloudServer(config);
  assert.equal(server.listening, false);
});
