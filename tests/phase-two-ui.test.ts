import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caption } from '@kpn/test-fixtures';
import { explicitShare, mockAi, privateDeadline, supportFeatures } from '../apps/web/src/ai';
import { api, project, roomPath, synchronize } from '../apps/web/src/room';
import type { Status, Summary } from '../apps/web/src/room';

const base: Summary = { roomId: 'room', title: '合成会議', version: 2, cursor: 'room:2', state: 'active',
  consentVersion: 1, capturing: false, generation: 1, endedAt: null, allConsented: true, explained: true, myConsent: true };
const line = caption({ meetingId: 'room', revision: 1 });

test('UI projection rejects cross-room updates and keeps only the latest caption revision', () => {
  const snapshot = project(undefined, 'room', { ...base, captions: [line] });
  const revised = project(snapshot, 'room', { ...base, cursor: 'room:4', snapshotRequired: false, changes: [
    { cursor: 3, caption: { ...line, revision: 2, text: '訂正された字幕' } },
    { cursor: 4, caption: line },
    { cursor: 4, caption: { ...line, meetingId: 'other', revision: 3 } }
  ] });
  assert.equal(revised.captions.length, 1);
  assert.equal(revised.captions[0]?.text, '訂正された字幕');
  assert.equal(project(revised, 'room', { ...base, state: 'prepared', captions: [] }), revised);
  assert.equal(project(revised, 'room', { ...base, cursor: 'room:5', version: 1, captions: [] }), revised);
  assert.throws(() => project(revised, 'other', { ...base, captions: [] }));
});

test('UI retains the meeting start time through snapshot and updates', () => {
  const startedAt = 1_700_000_000_000;
  const first = project(undefined, 'room', { ...base, startedAt, captions: [] });
  const next = project(first, 'room', { ...base, startedAt, cursor: 'room:3', snapshotRequired: false, changes: [] });
  assert.equal(next.summary.startedAt, startedAt);
});

test('UI obtains snapshot when a cursor falls out of the retained history', async context => {
  const previous = project(undefined, 'room', { ...base, captions: [line] });
  const paths: string[] = [];
  context.mock.method(globalThis, 'fetch', async (path: string) => {
    paths.push(path);
    return paths.length === 1
      ? Response.json({ ...base, cursor: 'room:205', snapshotRequired: true, changes: [] })
      : Response.json({ ...base, cursor: 'room:206', captions: [] });
  });
  const status = { ...base, cursor: 'room:205', participation: 'host' as const, members: [], capturerId: 'host' };
  const next = await synchronize('room', previous, status, new AbortController().signal);
  assert.deepEqual(paths, ['/api/rooms/room/sync?after=room%3A2', '/api/rooms/room/snapshot']);
  assert.equal(next?.summary.cursor, 'room:206');
  assert.deepEqual(next?.captions, []);
});

test('Mock timeline updates an existing topic, adds a topic and then returns to the original', async () => {
  let now = 0;
  const ai = mockAi([], 0, () => now);
  const request = { requestId: 'timeline', signal: new AbortController().signal };
  const initial = await ai.timeline(request);
  assert.equal(initial.current, 'venue');
  now = 13_000;
  assert.equal((await ai.timeline(request)).topics[0]?.id, initial.topics[0]?.id);
  assert.equal((await ai.timeline(request)).topics[0]?.version, 2);
  now = 25_000;
  assert.equal((await ai.timeline(request)).current, 'fee');
  now = 37_000;
  assert.equal((await ai.timeline(request)).current, 'venue');
  assert.equal((await ai.timeline(request)).topics.length, 2);
});

test('Mock explicit sharing posts selected text only and does not attach private evidence', async () => {
  const ai = mockAi([]);
  const request = { requestId: 'post', signal: new AbortController().signal };
  const personal = await ai.askPrivate({ ...request, question: '本人の質問' });
  assert.ok(personal.evidenceId);
  assert.equal(await ai.evidence({ ...request, id: personal.evidenceId, scope: 'shared' }), undefined);
  assert.equal(await ai.evidence({ ...request, id: personal.evidenceId, scope: 'meeting' }), undefined);
  const post = await ai.share(explicitShare('  公開する一文  ', '参加者', request));
  assert.deepEqual(post, { id: 'post', author: '参加者', text: '公開する一文', state: 'ready' });
  assert.equal(privateDeadline(1000), 301_000);
  assert.equal(new Set(supportFeatures.map(([id]) => id)).size, 10);
});

test('UI reads signed caption revisions through the Phase 1 HTTP snapshot and sync routes', async context => {
  const { coreServer } = await import('../apps/api/src/core/http');
  const { phaseOneFixture } = await import('./p1-fixture');
  const fixture = await phaseOneFixture();
  await fixture.prepare();
  const capture = await fixture.pair();
  const first = capture.event({ revision: 1, seq: 1, text: '合成字幕の初版' });
  await capture.send([first]);
  const server = coreServer(fixture.store, { clock: fixture.clock, log: () => undefined });
  context.after(() => { server.close(); });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const fetchHttp = globalThis.fetch;
  let reviseBetweenPages = false;
  context.mock.method(globalThis, 'fetch', async (path: string, options?: RequestInit) => {
    if (reviseBetweenPages && path.includes('/snapshot?page=')) {
      reviseBetweenPages = false;
      await capture.send([{ ...first, revision: 3, seq: 53, text: 'ページ間の訂正' }]);
    }
    const headers = new Headers(options?.headers);
    headers.set('Cookie', 'kpn_local_session=' + fixture.host.credential);
    return fetchHttp('http://127.0.0.1:' + address.port + path, { ...options, headers });
  });
  const signal = new AbortController().signal;
  const path = roomPath(fixture.roomId);
  const status = await api<Status>(path + '/status', { signal });
  const snapshot = await synchronize(fixture.roomId, undefined, status, signal);
  assert.equal(snapshot?.captions[0]?.text, '合成字幕の初版');

  await capture.send([{ ...first, revision: 2, seq: 2, text: '合成字幕の訂正版' }]);
  const statusAfter = await api<Status>(path + '/status', { signal });
  const updated = await synchronize(fixture.roomId, snapshot, statusAfter, signal);
  assert.equal(updated?.captions.length, 1);
  assert.equal(updated?.captions[0]?.text, '合成字幕の訂正版');

  await capture.send(Array.from({ length: 50 }, (_, i) => capture.event({ eventId: 'extra-' + i, seq: i + 3 })));
  const pagedStatus = await api<Status>(path + '/status', { signal });
  reviseBetweenPages = true;
  const paged = await synchronize(fixture.roomId, undefined, pagedStatus, signal);
  assert.equal(paged?.captions.length, 51);
  assert.equal(paged?.captions[0]?.text, 'ページ間の訂正');
  assert.equal(paged?.summary.cursor, (await fixture.status()).cursor);
});

test('ended-room status updates the operation version without restarting caption synchronization', async context => {
  const previous = project(undefined, 'room', { ...base, state: 'ended', captions: [line] });
  const status = { ...base, state: 'ended' as const, version: 3,
    participation: 'host' as const, members: [], capturerId: 'host' };
  const fetch = context.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected caption fetch'); });
  const signal = new AbortController().signal;
  assert.equal((await synchronize('room', previous, status, signal))?.summary.version, 3);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(synchronize('room', previous, { ...status, version: 1 }, signal));
});
