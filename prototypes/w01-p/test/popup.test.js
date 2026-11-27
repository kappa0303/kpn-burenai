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
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);

  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  try {
    const calls = [];
    const model = {
      active: false, count: 1, logs: [],
      entries: [{ text: '<img src="https://example.invalid">', capturedAt: '2026-11-27T00:00:00.000Z' }]
    };
    window.chrome = {
      tabs: {
        query: async () => [{ id: 123, url: 'https://meet.google.com/abc-defg-hij' }],
        sendMessage: async (tabId, message) => {
          assert.equal(tabId, 123);
          calls.push(message.command);
          if (message.command === 'start') {
            assert.equal(message.consent, true);
            model.active = true;
          }
          if (message.command === 'stop') model.active = false;
          return { ...model };
        }
      },
      scripting: { executeScript: async options => {
        assert.equal(options.target.tabId, 123);
        assert.equal(options.target.allFrames, undefined);
        calls.push('inject');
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
  } finally {
    window.close();
  }
});
