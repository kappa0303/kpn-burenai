import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { privateMock, sharedMock } from '@kpn/ai-mock';
import {
  beforeDeadline, billingMonth, meeting, participant, participantSession, privateAiRequest, privateChat, reservation,
  sharedAiRequest, sharedAiResponse, sharedChat, supportPurpose
} from '@kpn/contracts';
import { fixedClock, synthetic, w04Cases, w05Fixture } from '@kpn/test-fixtures';
import { foundationServer } from '../apps/api/src/http';
import { assertLocalEnvironment, local } from '../apps/api/src/local-config';
import { emulatorRequest } from '../scripts/local-emulator-client';

const shared = {
  scope: 'shared' as const, purpose: 'recap' as const, requestId: 'synthetic-request', context: [],
  limits: { inputTokens: 1400, outputTokens: 180 }
};
const privateInput = {
  ...shared, scope: 'private' as const, purpose: 'private-chat' as const, question: w05Fixture.privateQuestion
};

test('R05/R06 個人本文を共有チャット・共有AI入力・回答契約へ混ぜられない', () => {
  const common = { roomId: synthetic.roomId, policyEpoch: 1, expiresAt: synthetic.expiresAt, sourceRefs: [] };
  const direct = { ...common, scope: 'private', ownerId: 'speaker-a', question: '質問', answer: '回答' };
  assert.equal(privateChat.safeParse(direct).success, true);
  assert.equal(sharedChat.safeParse(direct).success, false);
  const message = { ...common, scope: 'shared', id: 'm1', authorId: 'speaker-a', text: '全員向け', version: 1 };
  assert.equal(sharedChat.safeParse(message).success, true);
  assert.equal(sharedChat.safeParse({ ...message, privateChat: direct }).success, false);
  assert.equal(privateAiRequest.safeParse(privateInput).success, true);
  assert.equal(sharedAiRequest.safeParse({ ...shared, question: privateInput.question }).success, false);
  assert.equal(sharedAiRequest.safeParse({ ...shared, context: [direct] }).success, false);
  assert.equal(sharedAiResponse.safeParse({ scope: 'private' }).success, false);
});

test('R03/R13 Mockの全用途、決定性、禁止フィールドと模擬異常', async () => {
  const provider = sharedMock();
  for (const purpose of ['summary', 'timeline', 'agenda', 'minutes', ...supportPurpose.options] as const) {
    const first = await provider.generateShared({ ...shared, purpose });
    assert.equal(first.status, 'ok');
    assert.deepEqual(first, await provider.generateShared({ ...shared, purpose }));
  }
  assert.equal((await provider.generateShared({ ...shared, purpose: 'shared-chat', sharedMessage: '共有' })).status, 'ok');
  assert.equal((await privateMock().generatePrivate(privateInput)).status, 'ok');
  assert.equal((await provider.generateShared({ ...shared, ...{ question: privateInput.question } })).status, 'invalid-input');
  assert.doesNotMatch(JSON.stringify(await privateMock().generatePrivate(privateInput)), /PRIVATE-ONLY-17/);
  for (const scenario of ['invalid-output', 'timeout', 'rate-limited'] as const) {
    const response = await sharedMock(scenario).generateShared(shared);
    assert.equal(response.status, scenario);
    assert.equal(response.structured, null);
  }
});

test('R10/R11 会議状態・参加者・権限は未知入力を拒否', () => {
  assert.equal(meeting.safeParse(synthetic).success, true);
  assert.equal(meeting.safeParse({ ...synthetic, state: 'unknown' }).success, false);
  assert.equal(participant.safeParse(w05Fixture.participants[0]).success, true);
  assert.equal(participant.safeParse({ ...w05Fixture.participants[0], role: 'operator' }).success, false);
  const session = { roomId: synthetic.roomId, policyEpoch: 1, expiresAt: synthetic.expiresAt,
    participantId: 'speaker-a', deviceId: 'local', scopes: ['private:self'], version: 1, idleExpiresAt: synthetic.expiresAt };
  assert.equal(participantSession.safeParse(session).success, true);
  assert.equal(participantSession.safeParse({ ...session, scopes: ['victim:all'] }).success, false);
  assert.equal(participantSession.safeParse({ ...session, admin: true }).success, false);
});

test('R12/R15 固定時計・JST月境界・整数の予約と精算', () => {
  assert.equal(beforeDeadline(w05Fixture.expiredAt, fixedClock), false);
  assert.equal(beforeDeadline(synthetic.expiresAt, fixedClock), true);
  assert.equal(beforeDeadline('never', fixedClock), false);
  assert.equal(billingMonth(() => Date.parse('2026-11-30T14:59:59Z')), '2026-11');
  assert.equal(billingMonth(() => Date.parse('2026-11-30T15:00:00Z')), '2026-12');
  const held = { id: 'r1', month: '2026-11', rateVersion: 'local', maximum: 500_000, actual: null, status: 'reserved' };
  assert.equal(reservation.safeParse(held).success, true);
  assert.equal(reservation.safeParse({ ...held, status: 'settled', actual: 495_000 }).success, true);
  for (const maximum of [-1, 7.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(reservation.safeParse({ ...held, maximum }).success, false);
  }
});

test('W04の28ケースとW05派生の合成ケースを識別できる', () => {
  assert.equal(w04Cases.synthetic, true);
  assert.equal(w04Cases.cases.length, 28);
  assert.equal(new Set(w04Cases.cases.map(({ id }) => id)).size, 28);
  assert.equal(w05Fixture.participants.length, 4);
  assert.equal(w05Fixture.unknownTask.assigneeId, null);
  assert.ok(w05Fixture.gap.fromSeq < w05Fixture.gap.toSeq);
});

test('R16 実プロジェクト・資格・外部ホスト・外部URLを拒否', () => {
  assert.doesNotThrow(() => assertLocalEnvironment({ FIREBASE_PROJECT_ID: local.projectId,
    FIRESTORE_EMULATOR_HOST: local.firestoreHost, FIREBASE_AUTH_EMULATOR_HOST: local.authHost }));
  for (const forbidden of [
    { GCLOUD_PROJECT: 'live-project' }, { FIREBASE_CONFIG: '{}' },
    { FIRESTORE_EMULATOR_HOST: 'example.invalid:8180' }, { VITE_FIREBASE_API_KEY: 'placeholder' },
    { GOOGLE_APPLICATION_CREDENTIALS: '/fixture' }, { OPENAI_API_KEY: 'placeholder' },
    { NODE_USE_ENV_PROXY: '1' }, { VITE_API_BASE_URL: 'https://example.invalid' }
  ]) assert.throws(() => assertLocalEnvironment(forbidden), /unsafe-local-configuration/);
  assert.throws(() => emulatorRequest('auth', 'https://example.invalid/'), /emulator-destination-rejected/);
});

test('R08/R11/R16 ヘルスチェック以外を拒否し、本文・資格は応答やログに出さない', async () => {
  const logs: string[] = [];
  const server = foundationServer(code => logs.push(code)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${url}/api/health`);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await health.json(), { status: 'ok', mode: 'local', ai: 'mock' });
    for (const path of ['/api/rooms', '/api/rooms/other/private', '/api/capture/batch', '/api/documents']) {
      const denied = await fetch(url + path, { method: 'POST', body: 'PRIVATE-ONLY-17',
        headers: { Authorization: 'Bearer synthetic-credential' } });
      assert.equal(denied.status, 404);
      assert.equal(denied.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await denied.json(), { error: 'not-found' });
    }
    assert.deepEqual(logs, ['health', 'denied', 'denied', 'denied', 'denied']);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
