import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloudFirestoreStore } from '../apps/api/src/core/store';
import { realAiBudget } from '../apps/api/src/core/real-ai-budget';

test('cloud Firestore uses fixed TLS endpoint, identity token, and transactional writes and deletes', async () => {
  const documents = new Map<string, { name: string; fields: object }>();
  const paths: string[] = [];
  const store = cloudFirestoreStore({ projectId: 'kpn-burenai', accessToken: async () => 'synthetic-token',
    async transport(url, init) {
      const path = String(url); paths.push(path);
      assert.match(path, /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/kpn-burenai\//);
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer synthetic-token');
      const body = JSON.parse(String(init?.body)) as { documents?: string[]; writes?: { update?: { name: string; fields: object }; delete?: string }[] };
      if (path.endsWith(':beginTransaction')) return Response.json({ transaction: 'fixture' });
      if (path.endsWith(':batchGet')) return Response.json(body.documents!.map(name => documents.has(name) ? { found: documents.get(name) } : { missing: name }));
      if (path.endsWith(':commit')) {
        for (const write of body.writes!) {
          if (write.update) documents.set(write.update.name, write.update);
          if (write.delete) documents.delete(write.delete);
        }
        return Response.json({});
      }
      if (path.endsWith(':rollback')) return Response.json({});
      throw new Error('unexpected-test-request');
    } });
  await store.transact(['rooms/synthetic'], () => ({ value: null, writes: { 'rooms/synthetic': { title: '合成会議' } } }));
  const expires = Date.UTC(2026, 11, 1);
  await store.transact(['sessions/synthetic'], () => ({ value: null, writes: {
    'sessions/synthetic': { principal: { id: 'synthetic', role: 'host' }, csrf: 'fixture', expires, revoked: false }
  } }));
  const session = [...documents.values()].find(doc => doc.name.endsWith('/sessions/synthetic'));
  assert.deepEqual((session?.fields as Record<string, unknown>).ttlExpireAt, { timestampValue: new Date(expires).toISOString() });
  await store.transact(['sessions/synthetic'], () => ({ value: null, writes: { 'sessions/synthetic': null } }));
  assert.deepEqual(await store.transact(['rooms/synthetic'], records => ({ value: records.get('rooms/synthetic') })), { title: '合成会議' });
  await store.transact(['rooms/synthetic'], () => ({ value: null, writes: { 'rooms/synthetic': null } }));
  assert.equal(documents.size, 0);
  const budget = realAiBudget(store, '2026-12', 100);
  assert.equal(await budget.reserve('request', 100), true);
  assert.equal(await budget.reserve('other', 1), false);
  await budget.settle('request', { kind: 'known', micros: 70 });
  assert.equal(await budget.reserve('other', 30), true);
  assert.ok(paths.some(path => path.endsWith(':commit')));
});
test('cloud Firestore refuses a different project or malformed credential', async () => {
  assert.throws(() => cloudFirestoreStore({ projectId: 'other-project', accessToken: async () => 'x' }));
  const store = cloudFirestoreStore({ projectId: 'kpn-burenai', accessToken: async () => 'bad\ntoken',
    async transport() { throw new Error('must not send'); } });
  await assert.rejects(store.transact(['rooms/synthetic'], () => ({ value: null })));
});

test('meeting TTL covers parent, derived and caption documents without expiring before a possible end', async () => {
  const documents = new Map<string, { name: string; fields: object }>();
  const store = cloudFirestoreStore({ projectId: 'kpn-burenai', accessToken: async () => 'synthetic-token',
    async transport(url, init) {
      const path = String(url);
      const body = JSON.parse(String(init?.body)) as { documents?: string[]; writes?: { update?: { name: string; fields: object }; delete?: string }[] };
      if (path.endsWith(':beginTransaction')) return Response.json({ transaction: 'fixture' });
      if (path.endsWith(':batchGet')) return Response.json(body.documents!.map(name => documents.has(name) ? { found: documents.get(name) } : { missing: name }));
      if (path.endsWith(':commit')) {
        for (const write of body.writes!) {
          if (write.update) documents.set(write.update.name, write.update);
          if (write.delete) documents.delete(write.delete);
        }
        return Response.json({});
      }
      if (path.endsWith(':rollback')) return Response.json({});
      throw new Error('unexpected-test-request');
    } });
  const day = 86400000, created = Date.UTC(2026, 11, 1);
  const room = { state: 'prepared', id: 'synthetic' };
  const ledger = { expires: created + day, deleted: false };
  await store.transact(['rooms/synthetic', 'ledgers/synthetic'], () => ({ value: null, writes: {
    'rooms/synthetic': room, 'ledgers/synthetic': ledger
  } }));
  const child = 'rooms/synthetic/captionsplit/line-synthetic';
  const receipt = 'rooms/synthetic/captionsplit/receipt-synthetic';
  await store.transact([child, receipt, 'meetingai/synthetic'], () => ({ value: null, writes: {
    [child]: { latest: { state: 'final' }, createdCursor: 1, changeCursor: 1 },
    [receipt]: { text: 'synthetic' }, 'meetingai/synthetic': { topic: 'synthetic' }
  } }));
  const fields = (suffix: string) => [...documents.values()].find(doc => doc.name.endsWith('/' + suffix))!.fields as Record<string, unknown>;
  const provisional = { timestampValue: new Date(created + 8 * day).toISOString() };
  assert.deepEqual(fields('rooms/synthetic').ttlExpireAt, provisional);
  assert.deepEqual(fields(child).ttlExpireAt, provisional);
  assert.deepEqual(fields(receipt).ttlExpireAt, provisional);
  assert.deepEqual(fields('meetingai/synthetic').ttlExpireAt, provisional);
  assert.equal(fields('ledgers/synthetic').ttlExpireAt, undefined);
  const ended = created + 1000;
  await store.transact(['rooms/synthetic', 'ledgers/synthetic', 'minutes/synthetic'], () => ({ value: null, writes: {
    'rooms/synthetic': { ...room, state: 'ended' }, 'ledgers/synthetic': { ...ledger, expires: ended + 7 * day },
    'minutes/synthetic': { text: 'synthetic' }
  } }));
  assert.deepEqual(fields('rooms/synthetic').ttlExpireAt, { timestampValue: new Date(ended + 7 * day).toISOString() });
  assert.deepEqual(fields('minutes/synthetic').ttlExpireAt, { timestampValue: new Date(ended + 7 * day).toISOString() });
  assert.deepEqual(fields(child).ttlExpireAt, provisional);
});
