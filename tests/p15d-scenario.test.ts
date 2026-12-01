import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePublicMessage, scenario } from '../apps/web/src/demo-scenario';

test('synthetic scenario progresses, revisits a topic and resolves the venue issue', () => {
  assert.deepEqual(scenario.map(stage => stage.topic), ['venue', 'venue', 'fee', 'venue', 'venue']);
  assert.ok(scenario[0]!.issues.includes('会場の空き状況'));
  assert.ok(!scenario.at(-1)!.issues.includes('会場の空き状況'));
  assert.ok(scenario.at(-1)!.decisions.includes('会場は白ホール'));
  assert.ok(scenario[3]!.todos.some(item => item.includes('合成話者B') && item.includes('金曜日')));
});

test('public protocol rejects extra private fields, malformed stages and other sessions', () => {
  const value = { kind: 'snapshot', session: 'one', stage: 2, state: 'active', sequence: 4 };
  assert.deepEqual(parsePublicMessage(value, 'one'), value);
  assert.equal(parsePublicMessage({ ...value, privateChat: 'secret' }, 'one'), undefined);
  assert.equal(parsePublicMessage({ ...value, stage: 99 }, 'one'), undefined);
  assert.equal(parsePublicMessage({ ...value, sequence: -1 }, 'one'), undefined);
  assert.equal(parsePublicMessage(value, 'two'), undefined);
});

test('public projection is constructed from fixed scenario, without application state', async () => {
  const { publicScenario } = await import('../apps/web/src/demo-scenario');
  const result = publicScenario(3, 'active');
  assert.equal(result.timeline.length, 4);
  assert.deepEqual(result.timeline.map(item => item.topic), ['venue', 'venue', 'fee', 'venue']);
  assert.equal(JSON.stringify(result).includes('privateChat'), false);
  assert.throws(() => publicScenario(5, 'active'), RangeError);
});

test('timeline updates an existing topic and returns to it without duplicate topic IDs', async () => {
  const { scenarioTimeline } = await import('../apps/web/src/demo-scenario');
  const timeline = scenarioTimeline(3, 1_000);
  assert.equal(timeline.current, 'venue');
  assert.equal(timeline.topics.length, 2);
  assert.equal(timeline.topics.find(item => item.id === 'venue')?.version, 3);
  assert.throws(() => scenarioTimeline(-1, 1_000), RangeError);
});

test('scenario adapter keeps explicit agenda edits while scenario progresses', async () => {
  const { createScenarioAdapter } = await import('../apps/web/src/demo-adapter');
  let stage = 0;
  const adapter = createScenarioAdapter(() => stage);
  const request = { requestId: 'synthetic-test', signal: new AbortController().signal };
  const initial = await adapter.agenda(request);
  assert.equal(initial[0]?.state, '議論中');
  await adapter.updateAgenda({ ...request, item: { ...initial[0]!, state: '結論確定', confirmed: true, conclusion: '確認した結論' } });
  stage = 2;
  const updated = await adapter.agenda(request);
  assert.equal(updated[0]?.conclusion, '確認した結論');
  assert.equal(updated[0]?.state, '結論確定');
  assert.equal(updated[1]?.state, '議論中');
  assert.equal((await adapter.timeline(request)).current, 'fee');
  stage = 4;
  const minutes = await adapter.minutes({ ...request, endedAt: Date.now() - 4000 });
  assert.match(minutes.text ?? '', /会場は白ホール/);
  assert.match(minutes.text ?? '', /参加費/);
});

test('public agenda projection omits unknown titles and private agenda fields', async () => {
  const { publicAgenda } = await import('../apps/web/src/demo-scenario');
  const result = publicAgenda([
    { id: '0', title: '会場を決める', state: '議論中', confirmed: true, conclusion: '非公開の文字列' },
    { id: '1', title: '秘密の議題', state: '未着手', confirmed: false }
  ]);
  assert.deepEqual(result, ['議論中 · 会場を決める']);
});

test('sync protocol accepts only bounded synthetic values and isolates sessions', async () => {
  const { encodeAgenda, parseSnapshot, snapshotBoard, validControl } = await import('../apps/web/src/demo-sync');
  const session = '12345678-1234-4123-8123-123456789abc';
  const message = { kind: 'snapshot', session, sequence: 4, stage: 3, state: 'active',
    agenda: encodeAgenda(['議論中 · 会場を決める', '結論確定 · 会場を決める', '秘密 · 管理情報']), updatedAt: Date.now() };
  assert.deepEqual(message.agenda, [3]);
  const valid = parseSnapshot(message, session);
  assert.ok(valid);
  assert.deepEqual(snapshotBoard(valid).agenda, ['結論確定 · 会場を決める']);
  assert.equal(parseSnapshot({ ...message, privateChat: 'private' }, session), undefined);
  assert.equal(parseSnapshot({ ...message, agenda: [0, 1] }, session), undefined);
  assert.equal(parseSnapshot({ ...message, agenda: [100] }, session), undefined);
  assert.equal(parseSnapshot({ ...message, updatedAt: Infinity }, session), undefined);
  assert.equal(parseSnapshot(message, '87654321-4321-4321-8321-cba987654321'), undefined);
  assert.equal(validControl({ kind: 'request', session, action: 'end' }, session, 'request'), false);
});
