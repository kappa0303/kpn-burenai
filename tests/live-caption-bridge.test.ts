import assert from 'node:assert/strict';
import { test } from 'node:test';

test('paired live bridge accepts only the bound Meet document and stops on its closure', async () => {
  const saved = { chrome: (globalThis as { chrome?: unknown }).chrome, fetch: globalThis.fetch, setInterval: globalThis.setInterval };
  let onRemoved: ((tab: number) => void) | undefined;
  const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
  const meet = 'https://meet.google.com/abc-defg-hij';
  Object.assign(globalThis, { chrome: { runtime: { id: 'extension', getURL: (s: string) => origin + s,
    onMessage: { addListener() {} } }, tabs: {
    async get(id: number) { return { id, url: meet }; }, async sendMessage() { return { accepted: true }; },
    onRemoved: { addListener(fn: (tab: number) => void) { onRemoved = fn; } },
    onUpdated: { addListener() {} }, onReplaced: { addListener() {} }
  } }, setInterval: () => 0,
  fetch: async (url: string) => {
    if (url.endsWith('/api/health')) return Response.json({ mode: 'local', ai: 'mock', extension: 'synthetic-p5a' });
    if (url.endsWith('/claim')) return Response.json({ generation: 1, consentVersion: 1, sessionId: 'session',
      leaseUntil: Date.now() + 19000, expiresAt: Date.now() + 110000, credential: 'A'.repeat(32) });
    throw new Error('unexpected request');
  } });
  try {
    // @ts-expect-error Browser extension module has no TypeScript declarations.
    const { commandFor } = await import('../prototypes/w01-p/extension/background.js');
    const owner = { id: 'extension', url: origin + 'synthetic.html', frameId: 0,
      documentLifecycle: 'active', tab: { id: 10 }, documentId: 'owner-doc' };
    const popup = { id: 'extension', url: origin + 'popup.html' };
    const source = { id: 'extension', url: meet, frameId: 0, documentLifecycle: 'active',
      tab: { id: 12 }, documentId: 'meet-doc' };
    assert.equal(await commandFor({ command: 'live-bind', tabId: 12, documentId: 'meet-doc', address: meet, confirmed: true }, popup), undefined);
    assert.ok((await commandFor({ command: 'prepare' }, owner)).publicKey);
    await commandFor({ command: 'pair', meetingId: 'meeting', generation: 1, consentVersion: 1, code: 'A'.repeat(32) }, owner);
    assert.deepEqual(await commandFor({ command: 'live-bind', tabId: 12, documentId: 'meet-doc', address: meet, confirmed: true }, popup), { accepted: true });
    const event = { eventId: 'line', seq: 1, revision: 1, text: '合成字幕', speakerDisplayName: null };
    assert.equal(await commandFor({ command: 'live-event', event }, { ...source, documentId: 'other-doc' }), undefined);
    assert.deepEqual(await commandFor({ command: 'live-event', event }, source), { accepted: true });
    onRemoved?.(12);
    assert.equal(await commandFor({ command: 'live-event', event }, source), undefined);
  } finally { Object.assign(globalThis, saved); }
});
