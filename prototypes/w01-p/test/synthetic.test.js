import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import test from 'node:test';
import { apiOrigin, signedRequest, SyntheticCapture } from '../extension/synthetic-capture.js';

const initial = Date.parse('2026-11-28T08:00:00.000Z');
const code = 'a'.repeat(32);
const credential = 'x'.repeat(32);
const scope = { meetingId: 'synthetic-room', generation: 2, consentVersion: 4, code };
const sessionId = 'synthetic-session';
const health = { mode: 'local', ai: 'mock', extension: 'synthetic-p5a' };
const digest = raw => createHash('sha256').update(raw).digest('hex');

async function harness(intercept, participants = 3, endurance = false) {
  let now = initial;
  let publicKey;
  let expiresAt = now + 120_000;
  const requests = [];
  const receipts = new Map();
  const client = new SyntheticCapture({ now: () => now, request: async (url, options) => {
    const path = new URL(url).pathname;
    assert.equal(new URL(url).origin, apiOrigin);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (path === '/api/health') return Response.json(health);
    const action = path.split('/').at(-1);
    const raw = Buffer.from(options.body);
    const data = JSON.parse(raw.toString());
    const headers = options.headers;
    const signed = JSON.stringify(['POST', path, digest(headers.Authorization.slice(7)), digest(raw),
      Number(headers['X-Capture-Time']), headers['X-Capture-Nonce']]);
    assert.equal(options.method, 'POST');
    assert.ok(verify(null, Buffer.from(signed), publicKey, Buffer.from(headers['X-Capture-Signature'], 'base64url')));
    assert.equal(publicKey.asymmetricKeyType, 'ed25519');
    const record = { action, raw: raw.toString(), data, headers, signal: options.signal };
    requests.push(record);
    if (action === 'claim') {
      const result = { credential, sessionId, generation: scope.generation, consentVersion: scope.consentVersion,
        leaseUntil: now + 20_000, expiresAt };
      return await intercept?.(record, result) ?? Response.json(result);
    }
    if (action === 'rotate') expiresAt = now + 120_000;
    let result = action === 'rotate' ? { credential: 'y'.repeat(32), leaseUntil: now + 20_000, expiresAt } :
      { leaseUntil: Math.min(now + 20_000, expiresAt), expiresAt };
    if (action === 'batch') {
      const acks = data.events.map(event => {
        const { meetingId, sessionId, eventId, seq, revision } = event;
        assert.equal(meetingId, scope.meetingId);
        assert.equal(sessionId, data.sessionId);
        const duplicate = receipts.has(seq);
        if (duplicate) assert.deepEqual(event, receipts.get(seq));
        receipts.set(seq, event);
        return { meetingId, sessionId, eventId, seq, revision, generation: data.generation,
          status: duplicate ? 'duplicate' : 'accepted' };
      });
      result = { acks, accepted: acks.filter(ack => ack.status === 'accepted').length, missing: [] };
    }
    return await intercept?.(record, result) ?? Response.json(result);
  } });
  const key = await client.prepare();
  assert.equal(client.key.extractable, false);
  publicKey = createPublicKey({ key: Buffer.from(key.publicKey, 'base64url'), type: 'spki', format: 'der' });
  await client.pair(scope);
  if (client.phase === 'ready') client.start(participants, endurance);
  return { client, requests, receipts, async advance(ms) { now += ms; await client.tick(); } };
}

test('合成耐久台本は4人分の120分の予定を既存の署名・ACK経路で送る', async () => {
  const { client, receipts, advance } = await harness(undefined, 4, true);
  for (let elapsed = 0; elapsed < 7200; elapsed += 5) await advance(5000);
  const result = client.diagnostics();
  assert.equal(result.phase, 'capturing');
  // Each row produces an initial, idle-final and removal revision. The last
  // round is still displayed, and the first round removes two short-fixture rows.
  assert.equal(result.observed, 104 + 476 * 4 * 3 - 4 + 2);
  assert.equal(result.acks, result.observed);
  assert.equal(receipts.size, result.acks);
  assert.equal(result.missing, 0);
  assert.equal(result.fixtureComplete, true);
  assert.ok(result.leaseRenewals > 100 && result.rotations > 50);
});

test('P5A 52秒・90観測、確定と訂正、同名同文・話者不明を3人/4人で全件ACK', async () => {
  for (const [participants, count] of [[3, 102], [4, 104]]) {
    const { client, receipts, advance } = await harness(undefined, participants);
    for (let tick = 0; tick < 60; tick++) await advance(1000);
    const events = [...receipts.values()];
    const long = events.filter(event => event.eventId === events[0].eventId);
    assert.equal(events.length, count);
    assert.deepEqual(events.map(event => event.seq), Array.from({ length: count }, (_, i) => i + 1));
    assert.equal(long.length, 92);
    assert.equal(long[89].state, 'provisional');
    assert.equal(long[90].finalReason, 'idle');
    assert.equal(long[91].state, 'final');
    assert.match(long[91].text, /第二会議室/);
    assert.equal(new Set(long.map(event => event.firstSeenAt)).size, 1);
    assert.equal(new Set(events.filter(event => event.text === '合成会議で会場を確認します。').map(event => event.eventId)).size, 2);
    assert.ok(events.some(event => event.attribution === 'unknown' && event.speakerDisplayName === null));
    assert.ok(events.some(event => event.finalReason === 'speaker-change'));
    assert.equal(client.diagnostics().acks, count);
    assert.equal(client.diagnostics().missing, 0);
  }
});

test('P5A ACK喪失は同一バイト・新nonceで再送し、永続ACKまで未確認', async () => {
  for (const duringBody of [false, true]) {
    let lost = false;
    const { client, requests, advance } = await harness(({ action }) => {
      if (action !== 'batch' || lost) return;
      lost = true;
      if (!duringBody) throw new Error('dropped response');
      return new Response(new ReadableStream({
        start(controller) { controller.error(new TypeError('connection interrupted during response body')); }
      }));
    });
    await advance(10_000);
    assert.equal(client.diagnostics().delivery, 'retry-wait');
    assert.equal(client.diagnostics().acks, 0);
    assert.ok(client.diagnostics().awaiting > 0);
    await advance(1000);
    const [first, retry] = requests.filter(request => request.action === 'batch');
    assert.equal(first.raw, retry.raw);
    assert.notEqual(first.headers['X-Capture-Nonce'], retry.headers['X-Capture-Nonce']);
    assert.equal(client.diagnostics().acks, first.data.events.length);
    assert.equal(client.diagnostics().retries, 1);
  }
});

test('P5A 偽ACK、欠損、容量拒否を停止理由と受理状態に記録', async () => {
  for (const [reason, response] of [
    ['invalid-response', result => Response.json({ ...result, acks: [] })],
    ['missing', result => Response.json({ ...result, missing: [{ from: 1, to: 1 }] })],
    ['capacity', () => Response.json({}, { status: 429 })]
  ]) {
    const { client, advance } = await harness(({ action }, result) => action === 'batch' ? response(result) : undefined);
    await advance(10_000);
    assert.equal(client.phase, 'stopped');
    assert.equal(client.reason, reason);
    assert.equal(client.metrics.acks > 0, reason === 'missing');
    assert.equal(client.metrics.rejected > 0, reason === 'capacity');
    assert.equal(client.metrics.unconfirmed > 0, reason === 'invalid-response');
  }
});

test('P5A リース満了・時計逆行・拒否で新規取得を停止', async () => {
  for (const [ms, expected] of [[20_000, 'lease-expired'], [-1, 'lease-expired'], [10_000, 'forbidden']]) {
    const { client, requests, advance } = await harness(({ action }) =>
      action === 'lease' ? Response.json({}, { status: 403 }) : undefined);
    await advance(0);
    await advance(ms);
    assert.equal(client.reason, expected);
    assert.equal(client.metrics.observed, 1);
    assert.ok(!requests.some(request => request.action === 'batch'));
  }
});

test('P5A 正常な資格交換と、交換応答喪失後の旧資格停止', async () => {
  for (const loseRotation of [false, true]) {
    const { client, requests, advance } = await harness(({ action }) => {
      if (action === 'rotate' && loseRotation) throw new Error('lost rotation');
    });
    for (let i = 0; i < 10; i++) await advance(10_000);
    const rotations = requests.filter(item => item.action === 'rotate');
    assert.equal(rotations.length, 1);
    if (loseRotation) {
      assert.equal(client.reason, 'rotation-uncertain');
      assert.equal(client.credential, undefined);
      assert.equal(requests.at(-1).action, 'rotate');
    } else {
      assert.equal(client.phase, 'capturing');
      assert.equal(requests.at(-1).headers.Authorization, 'Bearer ' + 'y'.repeat(32));
    }
  }
});

test('P5A 手動停止と送信の競合で遅いACKを成功として取り込まない', async () => {
  let finish;
  let dispatched;
  const observed = new Promise(resolve => { dispatched = resolve; });
  const { client, advance } = await harness((request, result) => {
    if (request.action === 'batch') {
      dispatched(request.signal);
      return new Promise(resolve => { finish = () => resolve(Response.json(result)); });
    }
  });
  const pending = advance(10_000);
  const signal = await observed;
  client.stop();
  assert.ok(signal.aborted);
  finish();
  await pending;
  assert.equal(client.metrics.acks, 0);
  assert.ok(client.metrics.unconfirmed > 0);
  assert.equal(client.reason, 'manual-stop');
  assert.equal(client.key, undefined);
});

test('P5A 固定API以外、合成識別子がないサーバー、誤った同意版を拒否', async () => {
  for (const path of ['https://example.invalid/', '//127.0.0.1:8787/', '/api/capture/../batch',
    '/api/capture/c/rotate?port=42', '/api/auth/login']) {
    await assert.rejects(signedRequest(path, code, '{}', undefined, initial), { code: 'destination' });
  }
  const calls = [];
  const fetch = globalThis.fetch;
  // Web IDL methods in Chromium require the worker global as their receiver.
  globalThis.fetch = async function (url) {
    assert.equal(this, globalThis);
    calls.push(url);
    return Response.json({ mode: 'local', ai: 'mock' });
  };
  try {
    const wrongServer = new SyntheticCapture();
    await wrongServer.prepare();
    await wrongServer.pair(scope);
    assert.deepEqual(calls, [apiOrigin + '/api/health']);
    assert.equal(wrongServer.reason, 'destination');
  } finally {
    globalThis.fetch = fetch;
  }
  const { client } = await harness(({ action }, result) =>
    action === 'claim' ? Response.json({ ...result, consentVersion: 5 }) : undefined);
  assert.equal(client.reason, 'invalid-response');
});

test('P5A 64KiB境界前でバッチ分割し、4KiB超と保留上限で停止条件', async () => {
  const { client } = await harness();
  const row = { text: '界'.repeat(1365), speakerDisplayName: null };
  for (let seq = 1; seq <= 40; seq++) client.observe({ ...row, seq, revision: seq }, initial);
  const context = { sessionId, generation: 2 };
  client.freezeBatch(context);
  assert.ok(Buffer.byteLength(client.inFlight.raw) <= 65_536);
  assert.ok(client.pending.length > 0);
  assert.throws(() => client.observe({ ...row, text: row.text + '界', seq: 41 }, initial), { code: 'size' });
  assert.throws(() => {
    for (let seq = 41; seq < 200; seq++) client.observe({ ...row, seq }, initial);
  }, { code: 'buffer-limit' });
});

test('P5A 診断は字幕本文・話者・ペア資格・ヘッダー・秘密鍵を含まない', async () => {
  const { client, requests, advance } = await harness();
  await advance(10_000);
  const diagnostic = JSON.stringify(client.diagnostics());
  for (const value of [scope.meetingId, sessionId, code, credential, client.publicKey,
    requests[0].headers['X-Capture-Signature'], '合成会議の会場', '合成話者']) assert.ok(!diagnostic.includes(value));
});

test('P5A MV3制御は拡張トップ文書だけ、再起動は資格なし、ナビゲーションで停止', async () => {
  const listeners = {};
  const stub = name => ({ addListener: fn => { listeners[name] = fn; } });
  const interval = globalThis.setInterval;
  globalThis.setInterval = () => undefined;
  globalThis.chrome = {
    runtime: { id: 'mock', getURL: path => 'chrome-extension://mock/' + path, onMessage: stub('message') },
    tabs: { onRemoved: stub('remove'), onUpdated: stub('update'), onReplaced: stub('replace') }
  };
  try {
    const { commandFor } = await import('../extension/background.js?first');
    const source = { id: 'mock', url: 'chrome-extension://mock/synthetic.html', frameId: 0,
      documentLifecycle: 'active', documentId: 'document', tab: { id: 1 } };
    const worker = await import('../extension/background.js?restarted');
    assert.equal(await commandFor({ command: 'prepare' }, { ...source, url: 'https://meet.google.com/abc-defg-hij' }), undefined);
    assert.equal(await commandFor({ command: 'prepare' }, { ...source, frameId: 1 }), undefined);
    assert.equal(await commandFor({ command: 'prepare' }, { ...source, documentLifecycle: 'cached' }), undefined);
    assert.equal(await commandFor({ command: 'start', events: [{ text: 'external' }] }, source), undefined);
    assert.ok((await worker.commandFor({ command: 'prepare' }, source)).publicKey);
    assert.equal((await worker.commandFor({ command: 'status' }, { ...source, documentId: 'new' })).phase, 'occupied');
    listeners.update(1, { status: 'loading' });
    assert.equal((await worker.commandFor({ command: 'status' }, source)).reason, 'target-changed');
    assert.equal((await commandFor({ command: 'status' }, source)).reason, 'new-worker');
  } finally {
    globalThis.setInterval = interval;
    delete globalThis.chrome;
  }
});
