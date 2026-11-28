import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { coreServer } from '../apps/api/src/core/http';
import { syntheticCaptureClient } from '../scripts/synthetic-capture';
import { phaseOneFixture, verifySynthetic } from './p1-fixture';

const extensionOrigin = 'chrome-extension://' + 'a'.repeat(32);

test('P5A Chromeの取得Originは合成オプトイン・ループバック・署名に限定', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const pair = await f.pair();
  for (const syntheticExtension of [false, true]) {
    const logs: string[] = [];
    const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, syntheticExtension,
      log: code => logs.push(code), autoMaintenance: false }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const health = await (await fetch(base + '/api/health')).json() as { extension?: string };
      assert.equal(health.extension, syntheticExtension ? 'synthetic-p5a' : undefined);
      const path = `/api/capture/${f.roomId}/batch`;
      const { credential, sessionId, generation } = pair.grant;
      const message = pair.client.request(path, credential, { generation, sessionId, events: [pair.event()] }, f.clock());
      const send = (origin: string, headers: Record<string, string> = {}) => fetch(base + path, {
        method: 'POST', headers: { ...message.headers, Origin: origin, ...headers }, body: message.raw
      });
      const preflight = await fetch(base + path, { method: 'OPTIONS', headers: {
        Origin: extensionOrigin, 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-capture-time,x-capture-nonce,x-capture-signature'
      } });
      assert.equal(preflight.status, syntheticExtension ? 200 : 403);
      assert.equal(preflight.headers.get('access-control-allow-origin'), syntheticExtension ? extensionOrigin : null);
      assert.equal((await send('https://meet.google.com')).status, 403);
      assert.equal((await send('http://127.0.0.1:5173')).status, 403);
      assert.equal((await send(extensionOrigin, { Cookie: 'synthetic=x' })).status, 403);
      if (syntheticExtension) {
        assert.equal((await send(extensionOrigin, { 'X-Capture-Signature': 'a'.repeat(86) })).status, 403);
        const invalidEncoding = await fetch(base + path, {
          method: 'POST', headers: { ...message.headers, Origin: extensionOrigin }, body: '\uFEFF' + message.raw
        });
        assert.equal(invalidEncoding.status, 400);
        assert.equal((await send(extensionOrigin)).status, 200);
        assert.equal((await send(extensionOrigin)).status, 409);
      } else {
        assert.equal((await send(extensionOrigin)).status, 403);
      }
      assert.ok(!JSON.stringify(logs).includes(credential));
      assert.ok(!JSON.stringify(logs).includes(pair.event().text));
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }
});

test('P5A 発行・公開鍵・コード・時刻・署名パスを実際の取得サービスで照合', async () => {
  const f = await phaseOneFixture();
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  await f.prepare('start', [guest]);
  const client = syntheticCaptureClient();
  const wrong = syntheticCaptureClient();
  await assert.rejects(f.operate(guest, 'pair', { key: client.key }), { status: 403 });
  await assert.rejects(f.operate(f.host, 'pair', { key: 'a'.repeat(59) }), { status: 400 });
  const { generation, consentVersion } = await f.status();
  const claim = { generation };
  const { code: expired } = await f.operate(f.host, 'pair', { key: client.key });
  f.advance(60_000);
  const path = `/api/capture/${f.roomId}/claim`;
  const send = (code: string, signer = client, signaturePath = path, time = f.clock()) => {
    const request = signer.request(signaturePath, code, claim, time);
    return f.captions.submit(f.roomId, 'claim', code, request.proof, request.raw);
  };
  await assert.rejects(send(expired!), { status: 403 });
  const { code } = await f.operate(f.host, 'pair', { key: client.key });
  await assert.rejects(send(code!, wrong), { status: 403 });
  await assert.rejects(send(code!, client, path.replace('/claim', '/lease')), { status: 403 });
  await assert.rejects(send(code!, client, path.replace(f.roomId, 'other-room')), { status: 403 });
  await assert.rejects(send(code!, client, path, f.clock() - 15_001), { status: 403 });
  const result = await send(code!) as { consentVersion?: number };
  assert.equal(result.consentVersion, consentVersion);
  await assert.rejects(send(code!), { status: 403 });
});

test('P5A 拡張クライアントと実APIのHTTP接続、コミット直後のACK喪失と停止', async () => {
  // Load the browser ESM itself without making the prototype part of the TS build.
  const moduleUrl = new URL('../prototypes/w01-p/extension/synthetic-capture.js', import.meta.url);
  const { SyntheticCapture } = await import(moduleUrl.href) as {
    SyntheticCapture: new(options: { now: () => number; request: typeof fetch }) => {
      prepare(): Promise<{ publicKey: string }>;
      pair(scope: { meetingId: string; generation: number; consentVersion: number; code: string }): Promise<void>;
      start(participants: number): void;
      tick(): Promise<void>;
      diagnostics(): { phase: string; reason: string; acks: number; retries: number; observed: number; missing: number };
    }
  };
  const f = await phaseOneFixture();
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  await f.prepare('start', [guest]);
  const { generation, consentVersion } = await f.status();
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, syntheticExtension: true,
    log: () => undefined, autoMaintenance: false }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const sent: { raw: string; nonce: string }[] = [];
    let dropped = false;
    const client = new SyntheticCapture({ now: f.clock, request: async (url, init) => {
      const target = new URL(String(url));
      assert.equal(target.origin, 'http://127.0.0.1:8787');
      const headers = new Headers(init?.headers);
      headers.set('Origin', extensionOrigin);
      if (target.pathname.endsWith('/batch')) {
        sent.push({ raw: Buffer.from(init?.body as Uint8Array).toString(), nonce: headers.get('x-capture-nonce')! });
      }
      const response = await fetch(base + target.pathname, { ...init, headers });
      if (target.pathname.endsWith('/batch') && !dropped) {
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        dropped = true;
        throw new Error('Synthetic response lost after commit');
      }
      return response;
    } });
    const { publicKey } = await client.prepare();
    const { code } = await f.operate(f.host, 'pair', { key: publicKey });
    await client.pair({ meetingId: f.roomId, generation, consentVersion, code: code! });
    assert.equal(client.diagnostics().phase, 'ready');
    client.start(4);
    const advance = async (ms: number) => { f.advance(ms); await client.tick(); };
    await advance(10_000);
    assert.equal(client.diagnostics().acks, 0);
    const saved = await f.rooms.view(f.roomId, f.host, 'status') as { captureStatus: { lastReceiptSeq: number } };
    assert.ok(saved.captureStatus.lastReceiptSeq > 0);
    const guestStatus = await f.rooms.view(f.roomId, guest, 'status');
    assert.ok(!Object.hasOwn(guestStatus, 'captureStatus'));
    await advance(1000);
    assert.equal(sent[0]?.raw, sent[1]?.raw);
    assert.notEqual(sent[0]?.nonce, sent[1]?.nonce);
    for (let i = 0; i < 50; i++) await advance(1000);
    assert.equal(client.diagnostics().acks, 104);
    assert.equal(client.diagnostics().retries, 1);
    assert.equal(client.diagnostics().missing, 0);
    assert.deepEqual(await f.rooms.view(f.roomId, f.host, 'status').then(status =>
      (status as typeof saved).captureStatus.lastReceiptSeq), 104);
    const snapshot = await f.rooms.view(f.roomId, guest, 'snapshot') as { captions: { text: string }[] };
    assert.ok(snapshot.captions.some(event => event.text.includes('第二会議室')));
    await f.operate(guest, 'consent', { version: consentVersion, accept: false });
    const before = client.diagnostics().observed;
    await advance(9000);
    assert.equal(client.diagnostics().reason, 'forbidden');
    assert.equal(client.diagnostics().observed, before);
    assert.equal((await f.status()).state, 'paused');
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('P5A 合成オプトイン時は停止後に旧同意で再開できない', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const initial = await f.status();
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, syntheticExtension: true,
    log: () => undefined, autoMaintenance: false }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/rooms/${f.roomId}/state`;
    const change = async (action: string) => fetch(url, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173', Cookie: `kpn_local_session=${f.host.credential}`,
        'X-CSRF-Token': f.host.csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ opId: action + crypto.randomUUID(), expectedVersion: (await f.status()).version,
        data: { action } })
    });
    assert.equal((await change('pause')).status, 200);
    assert.equal((await f.status()).consentVersion, initial.consentVersion + 1);
    assert.equal((await change('resume')).status, 403);
    await f.prepare('resume');
    assert.ok((await f.status()).generation > initial.generation);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
