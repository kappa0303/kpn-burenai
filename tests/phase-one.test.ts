import { recordSyntheticBudgetEvidence } from '../apps/api/src/core/budget';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { coreServer } from '../apps/api/src/core/http';
import type { Store } from '../apps/api/src/core/store';
import { memoryStore } from '../apps/api/src/core/store';
import { captionService } from '../apps/api/src/core/captions';
import { day, hour, ledgerKey, roomKey } from '../apps/api/src/core/rooms';
import { token } from '../apps/api/src/core/security';
import { phaseOneFixture, verifySynthetic } from './p1-fixture';
import { fixedNow } from '@kpn/test-fixtures';

const fails = (status: number) => ({ status });

test('P1 主催者・運用管理者・待機・他会議・失効を分離する', async () => {
  const f = await phaseOneFixture();
  await assert.rejects(f.rooms.create({ credential: token() }, { title: '合成', opId: 'nil' }), fails(401));
  await assert.rejects(f.rooms.create(f.operator, { title: '合成', opId: 'operator' }), fails(403));
  await assert.rejects(f.rooms.view(f.roomId, f.outsider, 'snapshot'), fails(403));
  await assert.rejects(f.rooms.join({ roomId: f.roomId, code: 'bad', displayName: '合成' }), fails(403));
  const guest = await f.join();
  assert.deepEqual(await f.rooms.view(f.roomId, guest, 'status'), { participation: 'waiting' });
  await assert.rejects(f.rooms.view(f.roomId, guest, 'snapshot'), fails(403));
  await assert.rejects(f.operate(guest, 'settings', { title: '拒否' }), fails(403));
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  assert.equal((await f.rooms.view(f.roomId, guest, 'status') as { memberId: string }).memberId, guest.memberId);
  const renewed = { ...guest, ...await f.rooms.reconnect(f.roomId, guest) };
  await assert.rejects(f.operate(guest, 'leave', {}), fails(403));
  await f.operate(renewed, 'leave', {});
  await assert.rejects(f.rooms.view(f.roomId, renewed, 'snapshot'), fails(401));
  const sameName = await f.join();
  assert.notEqual(sameName.memberId, guest.memberId);
});

test('P1 招待再発行・総当たり制限・コード期限一致', async () => {
  const f = await phaseOneFixture();
  const { code } = await f.operate(f.host, 'invite', {});
  for (let index = 0; index < 8; index++) await assert.rejects(f.join(), fails(403));
  await assert.rejects(f.rooms.join({ roomId: f.roomId, code, displayName: '合成' }), fails(429));
  f.advance(60_000);
  await f.rooms.join({ roomId: f.roomId, code, displayName: '合成' });
  await f.operate(f.host, 'state', { action: 'end' });
  f.advance(hour - 1);
  await f.rooms.join({ roomId: f.roomId, code, displayName: '合成' });
  f.advance(1);
  await assert.rejects(f.rooms.join({ roomId: f.roomId, code, displayName: '合成' }), fails(410));
});

test('P1 本人同意と説明を別に検査し、追加・撤回で停止する', async () => {
  const f = await phaseOneFixture();
  await assert.rejects(f.operate(f.host, 'state', { action: 'start' }), fails(403));
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  await f.operate(f.host, 'designate', { memberId: null });
  const version = (await f.status()).consentVersion;
  await f.operate(f.host, 'explain', { version, confirmed: true });
  await f.operate(f.host, 'consent', { version, accept: true });
  await assert.rejects(f.operate(f.host, 'state', { action: 'start' }), fails(403));
  await f.operate(guest, 'consent', { version, accept: true });
  await f.operate(f.host, 'state', { action: 'start' });
  await assert.rejects(f.operate(f.host, 'state', { action: 'start' }), fails(409));
  await f.operate(guest, 'consent', { version, accept: false });
  assert.equal((await f.status()).state, 'paused');
  await assert.rejects(f.operate(guest, 'consent', { version, accept: true }), fails(409));
  await f.prepare('resume', [guest]);
  assert.equal((await f.status()).generation, 2);
  const added = await f.join();
  await f.operate(f.host, 'approve', { memberId: added.memberId });
  assert.equal((await f.status()).state, 'paused');
  await assert.rejects(f.operate(f.host, 'state', { action: 'resume' }), fails(403));
});

test('P1 状態操作の同時実行・冪等性・終了時刻を一度だけ確定', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const expectedVersion = (await f.status()).version;
  const input = { expectedVersion, opId: 'stop-one', data: { action: 'pause' } };
  const state = (body: object) => f.rooms.mutate(f.roomId, f.host, 'state', body);
  const [first, second] = await Promise.all([state(input), state(input)]);
  assert.deepEqual(first, second);
  await assert.rejects(state({ ...input, opId: 'competing', data: { action: 'end' } }), fails(409));
  const ending = { expectedVersion: (await f.status()).version, opId: 'end-one', data: { action: 'end' } };
  await state(ending);
  f.advance(500);
  await state(ending);
  assert.equal((await f.status()).endedAt, fixedNow);
});

test('P1 署名、ペアリング一度限り、改訂と保存済みACK、欠損・衝突', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const pair = await f.pair();
  await assert.rejects(f.captions.submit(f.roomId, 'claim', pair.code!, pair.signed.proof, pair.signed.raw), fails(403));
  const second = pair.event({ revision: 2, seq: 2, state: 'final', finalReason: 'idle', text: '訂正' });
  assert.deepEqual((await pair.send([second])).missing, [{ from: 1, to: 1 }]);
  assert.equal((await pair.send([pair.event()])).acks[0]?.status, 'stale');
  assert.deepEqual((await pair.send([pair.event()])).missing, []);
  const sameBody = pair.event({ eventId: 'other', seq: 3, text: second.text });
  await pair.send([sameBody]);
  await assert.rejects(pair.send([{ ...sameBody, eventId: 'conflict' }]), fails(409));
  await assert.rejects(pair.send([{ ...sameBody, text: '異内容' }]), fails(409));
  const nonce = token();
  assert.equal((await pair.send([second], nonce)).acks[0]?.status, 'duplicate');
  await assert.rejects(pair.send([second], nonce), fails(409));
  const body = { sessionId: pair.grant.sessionId, generation: pair.grant.generation, events: [second] };
  const message = pair.client.request(`/api/capture/${f.roomId}/batch`, pair.grant.credential, body, f.clock());
  await assert.rejects(f.captions.submit(f.roomId, 'batch', token(), message.proof, message.raw), fails(403));
  await assert.rejects(f.captions.submit(f.roomId, 'batch', pair.grant.credential, message.proof, message.raw + ' '), fails(403));
  const restarted = captionService(f.store, f.clock);
  const replay = await restarted.submit(f.roomId, 'batch', pair.grant.credential, message.proof, message.raw) as { accepted: number };
  assert.equal(replay.accepted, 0);
  const snapshot = await f.rooms.view(f.roomId, f.host, 'snapshot') as { captions: object[] };
  assert.deepEqual(snapshot.captions, [second, sameBody]);
});

test('P1 リース期限・旧世代・停止と受理の競合・終了後の新規受理', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const pair = await f.pair();
  await pair.send([pair.event()]);
  f.advance(10_000);
  const { credential, sessionId, generation } = pair.grant;
  const body = { sessionId, generation };
  const message = pair.client.request(`/api/capture/${f.roomId}/lease`, credential, body, f.clock());
  const renewal = await f.captions.submit(f.roomId, 'lease', credential, message.proof, message.raw) as { leaseUntil: number };
  assert.equal(renewal.leaseUntil, f.clock() + 20_000);
  f.advance(20_000);
  await assert.rejects(pair.send([pair.event({ seq: 2, revision: 2 })]), fails(403));
  const expectedVersion = (await f.status()).version;
  await Promise.all([
    f.rooms.mutate(f.roomId, f.host, 'state', { expectedVersion, opId: 'atomic-pause', data: { action: 'pause' } }),
    assert.rejects(pair.send([pair.event({ seq: 2, revision: 2 })]), fails(403))
  ]);
  assert.equal((await pair.send([pair.event()])).acks[0]?.status, 'duplicate');
  await f.prepare('resume');
  const resumed = await f.pair();
  assert.notEqual(resumed.grant.generation, generation);
  await assert.rejects(pair.send([pair.event({ seq: 2, revision: 2 })]), fails(403));
  await resumed.send([resumed.event()]);
  const nextVersion = (await f.status()).version;
  await Promise.all([
    f.rooms.mutate(f.roomId, f.host, 'state', { expectedVersion: nextVersion, opId: 'atomic-end', data: { action: 'end' } }),
    assert.rejects(resumed.send([resumed.event({ seq: 2, revision: 2 })]), fails(403))
  ]);
});

test('P1 共有差分と他会議カーソルの拒否、期限境界と台帳欠落', async () => {
  const f = await phaseOneFixture();
  const before = (await f.status()).cursor;
  await f.prepare();
  const pair = await f.pair();
  await pair.send([pair.event()]);
  const sync = await f.rooms.view(f.roomId, f.host, 'sync', before) as { changes: { caption?: object }[] };
  assert.deepEqual(sync.changes.at(-1)?.caption, pair.event());
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'sync', 'another:0'), fails(400));
  await f.operate(f.host, 'state', { action: 'end' });
  f.advance(7 * day);
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), fails(410));
  await f.store.transact([ledgerKey(f.roomId)], () => ({ value: null, writes: { [ledgerKey(f.roomId)]: null } }));
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), fails(404));
});

test('P1 予算の同時予約・枠保持・再送・月跨ぎ・不明精算', async () => {
  const f = await phaseOneFixture();
  const reserve = (id: string, maximum: number, purpose = 'support') =>
    f.lifecycle.budget(f.operator, 'reserve', { id, maximum, rateVersion: 'synthetic', purpose });
  const race = await Promise.allSettled([reserve('one', 390_000_000), reserve('two', 390_000_000)]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((race[1] as PromiseRejectedResult).reason.status, 429);
  assert.deepEqual(await reserve('one', 390_000_000), (race[0] as PromiseFulfilledResult<object>).value);
  await assert.rejects(reserve('extra', 20_000_000), fails(429));
  await reserve('minutes', 15_000_000, 'minutes');
  await recordSyntheticBudgetEvidence(f.store, {
    reservationId: 'minutes', rateVersion: 'synthetic', reference: 'minutes-receipt', kind: 'synthetic',
    outcome: 'known', actual: 10_000_000, usageMonth: '2026-11', billingMonth: '2026-11'
  });
  await f.lifecycle.budget(f.operator, 'settle', { id: 'minutes', outcome: 'known', actual: 10_000_000,
    evidenceRef: 'minutes-receipt', evidenceKind: 'synthetic', operationId: 'minutes-record', confirm: true });
  f.advance(4 * day);
  const operator = await f.rooms.login({ email: 'operator@example.invalid', password: 'synthetic-password' });
  const otherHost = await f.rooms.login({ email: 'host@example.invalid', password: 'synthetic-password' });
  const report = await f.lifecycle.budget(operator, 'view') as { actual: number; retained: number; warning: boolean };
  assert.deepEqual([report.actual, report.retained, report.warning], [0, 390_000_000, true]);
  await assert.rejects(f.lifecycle.budget(otherHost, 'view'), fails(403));
  await assert.rejects(f.lifecycle.budget(operator, 'settle', { id: 'one', outcome: 'not-dispatched', actual: null,
    evidenceRef: 'missing', evidenceKind: 'synthetic', operationId: 'release', confirm: true }), fails(409));
});

test('P1 削除途中の障害でも遮断し、再試行で消去を確認', async () => {
  const memory = memoryStore();
  let failDelete = true;
  const store: Store = {
    transact: (keys, run) => memory.transact(keys, async (records, reads) => {
      const outcome = await run(records, reads);
      if (failDelete && Object.entries(outcome.writes ?? {}).some(([key, item]) => key.startsWith('rooms/') && item === null)) {
        failDelete = false;
        throw new Error('synthetic-fault');
      }
      return outcome;
    })
  };
  const f = await phaseOneFixture(store);
  await f.operate(f.host, 'delete', {});
  await assert.rejects(f.rooms.view(f.roomId, f.host, 'snapshot'), fails(410));
  await assert.rejects(f.lifecycle.deleteRoom(f.operator, f.roomId), fails(503));
  await assert.rejects(f.lifecycle.deleteRoom(f.operator, f.roomId), fails(429));
  f.advance(2000);
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  const absent = await memory.transact([roomKey(f.roomId)], records => ({ value: records.get(roomKey(f.roomId)) }));
  assert.equal(absent, undefined);
});

test('P1 HTTPのOrigin/CSRF/Cookie、本文上限、個人本文の無保存と非ログ', async () => {
  const f = await phaseOneFixture();
  const logs: string[] = [];
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, log: code => logs.push(code) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const origin = 'http://127.0.0.1:5173';
    const publish = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(url + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
    });
    const login = await publish('/api/auth/login', { email: 'host@example.invalid', password: 'synthetic-password' });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    const csrf = (await login.json() as { csrf: string }).csrf;
    const hostHeaders = { Cookie: cookie.split(';')[0]! };
    assert.equal((await publish('/api/rooms', { title: '合成', opId: 'p' }, hostHeaders)).status, 403);
    assert.equal((await publish('/api/rooms', {}, { Origin: 'http://example.invalid' })).status, 403);
    assert.equal((await publish('/api/rooms', { title: 'x'.repeat(70_000) }, hostHeaders)).status, 413);
    assert.equal((await publish('/api/rooms', { title: '合成', opId: 'p' }, { ...hostHeaders, 'X-CSRF-Token': csrf })).status, 200);
    const guest = await f.join();
    await f.operate(f.host, 'approve', { memberId: guest.memberId });
    const privatePath = `/api/rooms/${f.roomId}/private`;
    for (const actor of [f.host, f.operator, f.outsider, guest]) {
      const blocked = await publish(privatePath, { requestId: 'p1-regression', question: 'PRIVATE-ONLY-17' },
        { Cookie: `kpn_local_session=${actor.credential}`, 'X-CSRF-Token': actor.csrf });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(await blocked.text(), /PRIVATE-ONLY-17/);
    }
    for (const value of [logs, await f.rooms.view(f.roomId, f.host, 'snapshot'), await f.lifecycle.budget(f.operator, 'view')]) {
      assert.doesNotMatch(JSON.stringify(value), /PRIVATE-ONLY-17|synthetic-password/);
      assert.ok(!JSON.stringify(value).includes(f.host.credential));
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('P1 合成クライアントの署名HTTP、資格ローテーション、別室と改変を拒否', async () => {
  const f = await phaseOneFixture();
  await f.prepare();
  const pair = await f.pair();
  const server = coreServer(f.store, { clock: f.clock, account: verifySynthetic, log: () => {} }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const prefix = `/api/capture/${f.roomId}`;
    const { sessionId, generation, credential } = pair.grant;
    const input = { sessionId, generation, events: [pair.event()] };
    const signed = pair.client.request(prefix + '/batch', credential, input, f.clock());
    const send = (path: string, message: typeof signed, raw = message.raw) =>
      fetch(base + path, { method: 'POST', headers: message.headers, body: raw });
    assert.equal((await send(prefix + '/batch', signed, signed.raw + ' ')).status, 403);
    assert.equal((await send('/api/capture/unknown/batch', signed)).status, 404);
    const saved = await send(prefix + '/batch', signed);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json() as { acks: { status: string }[] }).acks[0]?.status, 'accepted');
    const rotation = pair.client.request(prefix + '/rotate', credential, { sessionId, generation }, f.clock());
    const rotated = await send(prefix + '/rotate', rotation);
    assert.equal(rotated.status, 200);
    const result = await rotated.json() as { credential: string };
    assert.notEqual(result.credential, credential);
    assert.equal((await send(prefix + '/batch', signed)).status, 403);
    const retry = pair.client.request(prefix + '/batch', result.credential, input, f.clock());
    const replay = await send(prefix + '/batch', retry);
    assert.equal((await replay.json() as { acks: { status: string }[] }).acks[0]?.status, 'duplicate');
    f.advance(120_000);
    const expired = pair.client.request(prefix + '/batch', result.credential, input, f.clock());
    assert.equal((await send(prefix + '/batch', expired)).status, 410);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('P1 古い同期カーソルは全件再取得を要求し、期限切れ端末を拒否', async () => {
  const f = await phaseOneFixture();
  const before = (await f.status()).cursor;
  const guest = await f.join();
  await f.operate(f.host, 'approve', { memberId: guest.memberId });
  for (let index = 0; index < 201; index++) await f.operate(f.host, 'settings', { title: `合成 ${index}` });
  const response = await f.rooms.view(f.roomId, guest, 'sync', before) as { changes: unknown[]; snapshotRequired: boolean };
  assert.equal(response.snapshotRequired, true);
  assert.deepEqual(response.changes, []);
  assert.ok(await f.rooms.view(f.roomId, guest, 'snapshot'));
  f.advance(8 * hour);
  await assert.rejects(f.rooms.view(f.roomId, guest, 'snapshot'), fails(401));
});
