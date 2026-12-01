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
