import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

const load = relative => readFile(new URL(relative, import.meta.url), 'utf8');

test('A03/A06/A08 合成 DOM と取得・停止コントローラー', async () => {
  const [captions, dom, capture, fixture] = await Promise.all([
    load('../extension/captions.js'), load('../extension/meet-dom.js'),
    load('../extension/capture.js'), load('./dom-fixture.js')
  ]);
  const page = new JSDOM('<!doctype html><div jsname="dsyhDe"></div>', {
    url: 'https://meet.google.com/abc-defg-hij', runScripts: 'outside-only'
  });
  const { window } = page;
  try {
    const sender = { id: 'synthetic-extension', url: 'chrome-extension://synthetic/popup.html' };
    window.fixtureSender = sender;
    window.chrome = { runtime: {
      id: sender.id,
      getManifest: () => ({ version: "0.3.0" }),
      getURL: path => 'chrome-extension://synthetic/' + path,
      onMessage: { addListener: listener => { window.fixtureReceive = listener; } }
    } };
    window.fixtureNetworkCalls = [];
    const blocked = () => { window.fixtureNetworkCalls.push(true); throw new Error('network denied'); };
    window.fetch = blocked;
    window.XMLHttpRequest = blocked;
    window.WebSocket = blocked;
    window.navigator.sendBeacon = blocked;
    window.TextEncoder = TextEncoder;
    window.structuredClone = structuredClone;
    Object.defineProperty(window.crypto, 'randomUUID', { value: randomUUID });
    for (const script of [captions, dom, capture]) window.eval(script);
    await window.eval(fixture);
    assert.equal(window.document.body.dataset.result, 'PASS', window.document.body.dataset.reason);
  } finally {
    window.close();
  }
});
