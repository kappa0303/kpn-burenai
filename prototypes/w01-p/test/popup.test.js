import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

const load = name => readFile(new URL(`../extension/${name}`, import.meta.url), 'utf8');

test('R10/R16 ポップアップの同意、最小権限、停止後のローカル保存', async () => {
  const [manifestSource, html, script] = await Promise.all([
    load('manifest.json'), load('popup.html'), load('popup.js')
  ]);
  const manifest = JSON.parse(manifestSource);
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*', 'https://kpn-burenai.web.app/*']);
  assert.equal(manifest.content_scripts, undefined);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src http:\/\/127\.0\.0\.1:8787 https:\/\/kpn-burenai\.web\.app;/);

  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  try {
    const calls = [];
    let loseStopReply = false;
    const model = {
      active: false, count: 1, logs: [],
      entries: [{ text: '<img src="https://example.invalid">', capturedAt: '2026-11-27T00:00:00.000Z' }]
    };
    window.chrome = {
      runtime: { getManifest: () => ({ version: "0.4.0" }) },
      tabs: {
        query: async () => [{ id: 123, url: 'https://meet.google.com/abc-defg-hij' }],
        sendMessage: async (tabId, message, options) => {
          assert.equal(tabId, 123);
          calls.push(message.command);
          if (message.command === 'start') {
            assert.equal(message.consent, true);
            assert.equal(message.expectedAddress, "https://meet.google.com/abc-defg-hij");
            assert.equal(options.documentId, "doc-123");
            model.active = true;
          }
          if (message.command === 'stop') {
            if (loseStopReply) return undefined;
            model.active = false;
          }
          if (message.command === 'diagnostics') return { count: model.count };
          return { ...model };
        }
      },
      scripting: { executeScript: async options => {
        assert.equal(options.target.tabId, 123);
        assert.equal(options.target.allFrames, undefined);
        calls.push('inject');
        return [{ documentId: 'doc-123' }];
      } }
    };
    window.Blob = Blob;
    let blob;
    let filename;
    window.URL.createObjectURL = data => {
      blob = data;
      return 'blob:synthetic';
    };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () { filename = this.download; };

    window.eval(script);
    await setImmediate();
    const get = id => window.document.getElementById(id);
    assert.equal(get('start').disabled, true);
    assert.equal(get('entries').querySelector('img'), null);
    assert.match(get('entries').textContent, /<img src=/);
    get('consent').click();
    get('start').click();
    await setImmediate();
    assert.equal(get('export').disabled, true);
    get('stop').click();
    await setImmediate();
    assert.equal(get('consent').checked, false);
    assert.equal(get('export').disabled, false);
    get('export').click();
    await setImmediate();
    assert.deepEqual(calls, ['status', 'inject', 'start', 'stop', 'export']);
    assert.equal(filename, 'w01-p-captions.json');
    assert.deepEqual(JSON.parse(await blob.text()), model);
    get('diagnostics').click();
    await setImmediate();
    assert.equal(filename, 'w01-p-diagnostics.json');
    assert.deepEqual(JSON.parse(await blob.text()), { count: 1 });
    get('consent').click();
    get('start').click();
    await setImmediate();
    loseStopReply = true;
    get('stop').click();
    await setImmediate();
    assert.equal(get('status').textContent, '取得状態を確認できません');
    assert.equal(get('start').disabled, true);
    assert.equal(get('stop').disabled, false);
  } finally {
    window.close();
  }
});

test('P3 開始失敗後の構造保存、同じ失敗の再描画、新規失敗と明示再試行', async () => {
  const [html, script] = await Promise.all([load('popup.html'), load('popup.js')]);
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  try {
    let poll;
    let starts = 0;
    let filename;
    let blob;
    const model = { active: false, count: 0, failureSerial: 0 };
    const structure = { extensionVersion: '0.4.0', candidateCount: 1 };
    window.setInterval = fn => { poll = fn; return 1; };
    window.chrome = {
      runtime: { getManifest: () => ({ version: '0.4.0' }) },
      scripting: { executeScript: async () => [{ documentId: 'doc' }] },
      tabs: {
        query: async () => [{ id: 123, url: 'https://meet.google.com/abc-defg-hij' }],
        sendMessage: async (_tab, message, options) => {
          if (message.command === 'start') {
            starts++;
            assert.equal(message.consent, true);
            Object.assign(model, {
              issue: 'unknown-layout', layoutDetail: 'multiple-bodies-in-row', failureSerial: starts
            });
          }
          if (message.command === 'structure') {
            assert.equal(options.documentId, 'doc');
            return structure;
          }
          return { ...model };
        }
      }
    };
    window.Blob = Blob;
    window.URL.createObjectURL = data => { blob = data; return 'blob:synthetic'; };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
    window.eval(script);
    await setImmediate();
    const get = id => window.document.getElementById(id);
    assert.equal(get('version').textContent, 'v0.4.0');
    get('consent').click();
    get('start').click();
    await setImmediate();
    assert.equal(starts, 1);
    assert.match(get('notice').textContent, /本文候補が複数.*字幕は取得できていません/);
    assert.equal(get('consent').checked, false);
    get('structure').click();
    await setImmediate();
    assert.equal(filename, 'w01-p-dom-structure.json');
    assert.deepEqual(JSON.parse(await blob.text()), structure);
    get('consent').click();
    await poll();
    await poll();
    assert.equal(get('consent').checked, true);
    assert.equal(starts, 1);
    get('start').click();
    await setImmediate();
    assert.equal(starts, 2);
    assert.equal(get('consent').checked, false);
    get('consent').click();
    model.failureSerial++;
    await poll();
    assert.equal(get('consent').checked, false);
    assert.equal(get('start').disabled, true);
    assert.equal(starts, 2);
  } finally {
    window.close();
  }
});
