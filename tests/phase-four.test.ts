import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { supportPurpose } from '@kpn/contracts';
import { coreServer } from '../apps/api/src/core/http';
import type { RequestIdentity, Room } from '../apps/api/src/core/models';
import { aiKey, day, hour, ledgerKey, minutesKey, roomKey } from '../apps/api/src/core/rooms';
import { memoryStore } from '../apps/api/src/core/store';
import { phaseOneFixture, verifySynthetic } from './p1-fixture';

const origin = 'http://127.0.0.1:5173';
const confirmedCaption = { state: 'final' as const, finalReason: 'idle' as const };

test('P4 4人の合成HTTP会議、10支援、予算停止、終了、議事録と自動消去', async () => {
  const memory = memoryStore();
  const writes: object[] = [];
  const logs: string[] = [];
  const store = { ...memory, transact: <T>(...args: Parameters<typeof memory.transact<T>>) =>
    memory.transact(args[0], records => {
      const result = args[1](records);
      if (result.writes) writes.push(structuredClone(result.writes));
      return result;
    }) };
  const f = await phaseOneFixture(store);
  const server = coreServer(store, { clock: f.clock, account: verifySynthetic, log: event => logs.push(event),
    autoMaintenance: false }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  function fetchApi(path: string, actor?: RequestIdentity, body?: object, requestOrigin = origin) {
    return fetch(base + path, { headers: {
      Origin: requestOrigin, ...(actor && { Cookie: 'kpn_local_session=' + actor.credential }),
      ...(body && { 'Content-Type': 'application/json', 'X-CSRF-Token': actor?.csrf ?? '' })
    }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  }
  const scope = '/rooms/' + f.roomId;
  const room = (route: string, actor: RequestIdentity, data?: object) => fetchApi(scope + '/' + route, actor, data);
  async function action(actor: RequestIdentity, route: string, data: object) {
    return room(route, actor, { data, opId: randomUUID(), expectedVersion: (await f.status()).version });
  }
  async function login(email: string) {
    const response = await fetchApi('/auth/login', undefined, { email, password: 'synthetic-password' });
    assert.equal(response.status, 200);
    return { ...(await response.json() as { csrf: string }),
      credential: response.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]! };
  }
  try {
    const host = await login('host@example.invalid');
    const operator = await login('operator@example.invalid');
    const creation = await fetchApi('/rooms', host, { title: '別の合成会議', opId: 'create-other' });
    assert.equal(creation.status, 200);
    const guestActors: (RequestIdentity & { memberId: string })[] = [];
    for (const index of [1, 2, 3]) {
      const join = await fetchApi('/join', undefined, { roomId: f.roomId, code: f.invite, displayName: '合成参加者' + index });
      assert.equal(join.status, 200);
      const actor = { credential: join.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!,
        ...(await join.json() as { csrf: string; memberId: string }) };
      assert.equal((await room('timeline', actor)).status, 403);
      assert.equal((await action(host, 'approve', { memberId: actor.memberId })).status, 200);
      guestActors.push(actor);
    }
    const [guest, other, third] = [guestActors[0]!, guestActors[1]!, guestActors[2]!];
    const agenda = { opId: 'agenda', expectedVersion: 0, title: '会場', status: 'pending',
      topicIds: [], conclusion: null, refs: [] };
    assert.equal((await room('agenda', guest, agenda)).status, 403);
    assert.equal((await room('agenda', host, agenda)).status, 200);
    const view = await (await room('agenda', other)).json() as { items: { id: string; version: number }[] };
    assert.equal((await room('agenda', host, { ...agenda, opId: 'agenda-confirm', agendaId: view.items[0]!.id,
      expectedVersion: view.items[0]!.version, status: 'confirmed', conclusion: '合成会場を使う' })).status, 200);
    assert.equal((await action(host, 'designate', { memberId: null })).status, 200);
    let { consentVersion } = await f.status();
    for (const actor of [host, ...guestActors]) assert.equal((await action(actor, 'consent', { version: consentVersion, accept: true })).status, 200);
    assert.equal((await action(host, 'explain', { version: consentVersion, confirmed: true })).status, 200);
    assert.equal((await action(host, 'state', { action: 'start' })).status, 200);

    f.advance(119_000);
    const capture = await f.pair();
    const clip = capture.event({ ...confirmedCaption, text: '話題：会場。合成会場で進めます。' });
    const batch = { sessionId: capture.grant.sessionId, generation: capture.grant.generation, events: [clip] };
    const path = `/api/capture/${f.roomId}/batch`;
    const signed = capture.client.request(path, capture.grant.credential, batch, f.clock());
    const response = await fetch(base.slice(0, -4) + path, { method: 'POST', body: signed.raw, headers: {
      authorization: 'Bearer ' + capture.grant.credential, 'content-type': 'application/json',
      'x-capture-time': String(signed.proof.timestamp), 'x-capture-nonce': signed.proof.nonce, 'x-capture-signature': signed.proof.signature
    } });
    assert.equal(response.status, 200);
    await server.runMaintenance();
    assert.doesNotMatch(await (await room('timeline', other)).text(), /合成会場で進めます/);
    f.advance(1000);
    await server.runMaintenance();
    await server.runMaintenance();
    const timeline = await (await room('timeline', other)).json() as { topics: unknown[]; processed: object[] };
    assert.equal(timeline.topics.length, 1);
    assert.equal(timeline.processed.length, 1);
    assert.equal((await room('evidence', other, timeline.processed[0])).status, 200);
    for (const [index, feature] of supportPurpose.options.entries()) {
      const result = await room('support', index < 5 ? guest : other, { requestId: feature, function: feature });
      assert.equal(result.status, 200, feature);
      assert.equal((await result.json() as { status: string }).status, 'complete');
    }
    const canary = 'PRIVATE-CANARY-' + randomUUID();
    const question = { requestId: 'personal', question: canary };
    assert.equal((await room('private', { ...guest, csrf: 'wrong' }, question)).status, 403);
    assert.equal((await fetchApi(scope + '/private', guest, question, 'http://localhost:5173')).status, 403);
    assert.equal((await room('private', guest, question)).status, 200);
    assert.equal((await room('timeline', f.outsider)).status, 403);
    assert.equal((await room('shared', operator)).status, 403);
    assert.equal((await room('shared', guest, { requestId: 'shared', text: '会場はどこですか' })).status, 200);
    const share = { opId: 'share', selectedText: '公開を選んだ合成本文', confirmation: 'all-participants' };
    for (let retry = 0; retry < 2; retry++) assert.equal((await room('share', guest, share)).status, 200);
    const posts = await (await room('shared', third)).text();
    assert.equal(posts.split(share.selectedText).length, 2);
    assert.doesNotMatch(posts, new RegExp(canary));
    await capture.send([{ ...clip, seq: 2, revision: 2, text: '話題：会場。会場を再検討します。' }]);
    assert.equal((await room('evidence', other, timeline.processed[0])).status, 404);
    const revised = await (await room('timeline', other)).text();
    assert.match(revised, /要再確認/);
    assert.doesNotMatch(revised, /合成会場で進めます/);

    assert.equal((await action(guest, 'consent', { version: consentVersion, accept: false })).status, 200);
    await assert.rejects(capture.send([{ ...clip, seq: 3, revision: 3 }]), { status: 403 });
    assert.equal((await room('private', guest, { ...question, requestId: 'paused' })).status, 403);
    ({ consentVersion } = await f.status());
    for (const actor of [host, ...guestActors]) assert.equal((await action(actor, 'consent', { version: consentVersion, accept: true })).status, 200);
    assert.equal((await action(host, 'explain', { version: consentVersion, confirmed: true })).status, 200);
    assert.equal((await action(host, 'state', { action: 'resume' })).status, 200);

    assert.equal((await fetchApi('/admin/budget/reserve', operator,
      { id: 'synthetic-ceiling', maximum: 435_000_000, purpose: 'support', rateVersion: 'synthetic' })).status, 200);
    assert.equal((await room('private', third, { ...question, requestId: 'budget' })).status, 429);
    const ending = { data: { action: 'end' }, opId: 'end', expectedVersion: (await f.status()).version };
    assert.equal((await room('state', host, ending)).status, 200);
    const endedAt = f.clock();
    f.advance(1);
    assert.equal((await room('state', host, ending)).status, 200);
    assert.equal((await f.status()).endedAt, endedAt);
    await server.runMaintenance();
    const draft = await (await room('minutes', other)).json() as { text: string; state: string; version: number; source: string };
    assert.equal(draft.state, 'draft');
    assert.equal(draft.source, 'mock');
    assert.match(draft.text, /人が確認した決定事項\n- 合成会場を使う/);
    const edit = { expectedVersion: draft.version, text: draft.text + '\n確認しました', confirmed: true };
    assert.equal((await room('minutes', guest, edit)).status, 403);
    assert.equal((await room('minutes', host, edit)).status, 200);
    assert.equal((await room('minutes', host, edit)).status, 409);
    assert.equal((await room('private', guest, { ...question, requestId: 'ended' })).status, 403);
    assert.equal((await room('minutes', operator)).status, 403);
    const budget = await (await fetchApi('/admin/budget', operator)).text();
    assert.match(budget, /"minutes":1/);
    assert.doesNotMatch(JSON.stringify([writes, logs, revised, budget]), new RegExp(canary));

    f.advance(hour - 1);
    await assert.rejects(f.join(), { status: 410 });
    f.advance(7 * day - hour);
    assert.equal((await room('minutes', other)).status, 410);
    await server.runMaintenance();
    const keys = [roomKey(f.roomId), aiKey(f.roomId), minutesKey(f.roomId), ledgerKey(f.roomId)];
    const remaining = await store.transact(keys, records => ({ value: keys.map(key => records.get(key)) }));
    assert.deepEqual(remaining.slice(0, 3), [undefined, undefined, undefined]);
    assert.equal((remaining[3] as { deleted: boolean }).deleted, true);
    // A recovered content document still cannot pass the retained control tombstone.
    const recovered = writes.flatMap(update => Object.entries(update)).find(([key]) => key === roomKey(f.roomId))?.[1] as Room;
    await store.transact([roomKey(f.roomId)], () => ({ value: null, writes: { [roomKey(f.roomId)]: recovered } }));
    assert.ok([404, 410].includes((await room('snapshot', host)).status));
  } finally {
    await new Promise<void>((resolve, fail) => server.close(error => error ? fail(error) : resolve()));
  }
});

for (const size of [3, 4]) {
  test(`P4 120分相当 ${size}人の容量と未受理ACKの原子性`, async context => {
    const f = await phaseOneFixture();
    await f.prepare();
    const capture = await f.pair();
    let credential = capture.grant.credential;
    const roomDocument = () => f.store.transact([roomKey(f.roomId)], records =>
      ({ value: records.get(roomKey(f.roomId)) as Room }));
    let rejectedAt = 0;
    let seq = 0;
    let batches = 0;
    // One interleaved caption per speaker each 15 seconds, five revisions of the first row.
    for (let second = 0; second < 7200; second += 15) {
      const renewal = second % 90 === 0 ? 'rotate' : 'lease';
      const parameters = { sessionId: capture.grant.sessionId, generation: capture.grant.generation };
      const proof = capture.client.request(`/api/capture/${f.roomId}/${renewal}`, credential, parameters, f.clock());
      const renewed = await f.captions.submit(f.roomId, renewal, credential, proof.proof, proof.raw) as { credential?: string };
      credential = renewed.credential ?? credential;
      const at = new Date(f.clock()).toISOString();
      const events = Array.from({ length: size }, (_, speaker) => capture.event({
        ...confirmedCaption, seq: ++seq, revision: speaker === 0 && second < 75 ? second / 15 + 1 : 1,
        eventId: speaker === 0 && second < 75 ? 'long-heading' : `line-${seq}`,
        firstSeenAt: speaker === 0 && second < 75 ? new Date(f.clock() - second * 1000).toISOString() : at,
        capturedAt: at, speakerDisplayName: '合成話者' + speaker,
        text: '会場と参加費の候補を確認します。'.repeat(5) + '合成の改訂 ' + seq
      }));
      const signed = capture.client.request(`/api/capture/${f.roomId}/batch`, credential, { ...parameters, events }, f.clock());
      try {
        const result = await f.captions.submit(f.roomId, 'batch', credential, signed.proof, signed.raw) as { accepted: number };
        assert.equal(result.accepted, size);
        batches++;
      } catch (error) {
        assert.equal((error as { status?: number }).status, 429);
        rejectedAt = second;
        const saved = (await roomDocument()).captures[0]!;
        assert.ok(events.every(event => saved.receipts[event.seq] === undefined));
        break;
      }
      f.advance(15000);
    }
    const saved = await roomDocument();
    const captureRecord = saved.captures[0]!;
    const bytes = Buffer.byteLength(JSON.stringify(saved));
    context.diagnostic(JSON.stringify({ size, rejectedAt, batches, bytes, events: Object.keys(captureRecord.events).length,
      revisions: Object.values(captureRecord.events).reduce((sum, event) => sum + event.revisions.length, 0),
      acks: Object.keys(captureRecord.receipts).length, changes: saved.changes.length }));
    assert.ok(rejectedAt > 0 && rejectedAt < 7200);
    assert.equal(Object.keys(captureRecord.receipts).length, batches * size);
    await f.operate(f.host, 'delete', {});
    assert.deepEqual(await f.lifecycle.deleteRoom(f.operator, f.roomId), { deleted: true });
  });
}
