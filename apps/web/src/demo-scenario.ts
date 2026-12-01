/** Fixed, synthetic scenario. These values contain no input from the meeting UI. */
export type ScenarioStage = {
  topic: 'venue' | 'fee'; title: string; summary: string; version: number;
  captions: readonly { speaker: string; text: string }[];
  agenda: readonly string[]; decisions: readonly string[]; issues: readonly string[]; todos: readonly string[];
};

export const scenario: readonly ScenarioStage[] = [
  { topic: 'venue', title: '会場の候補', summary: '青ホールと白ホールの収容人数を比較します。', version: 1,
    captions: [{ speaker: '合成話者A', text: '会場は青ホールか白ホールが候補です。' }, { speaker: '合成話者B', text: '青は30席、白は50席です。' }],
    agenda: ['議論中 · 会場', '未着手 · 参加費'], decisions: [], issues: ['会場の空き状況'], todos: [] },
  { topic: 'venue', title: '会場の候補', summary: '白ホール案で進め、空き状況を確認します。', version: 2,
    captions: [{ speaker: '合成話者C', text: '白ホール案で進め、空きを確認しましょう。' }],
    agenda: ['検討済み · 会場', '未着手 · 参加費'], decisions: ['白ホール案で進める'], issues: ['会場の空き状況'], todos: ['空き状況を確認 · 担当・期限未定'] },
  { topic: 'fee', title: '参加費の条件', summary: '会場費の見積もりを待って参加費を決めます。', version: 1,
    captions: [{ speaker: '合成話者D', text: '会場費の見積もりを見てから参加費を決めたいです。' }],
    agenda: ['検討済み · 会場', '議論中 · 参加費'], decisions: ['白ホール案で進める'], issues: ['会場の空き状況', '参加費'], todos: ['空き状況を確認 · 担当・期限未定', '会場費を確認 · 担当・期限未定'] },
  { topic: 'venue', title: '会場の候補', summary: '会場の空き確認に戻り、担当と期限を決めます。', version: 3,
    captions: [{ speaker: '合成話者A', text: '会場の空き確認に戻りましょう。' }, { speaker: '合成話者B', text: '私が金曜日までに確認します。' }],
    agenda: ['議論中 · 会場', '検討済み・結論未定 · 参加費'], decisions: ['白ホール案で進める'], issues: ['会場の空き状況', '参加費'], todos: ['空き状況を確認 · 合成話者B · 金曜日', '会場費を確認 · 担当・期限未定'] },
  { topic: 'venue', title: '会場の候補', summary: '白ホールの空きを確認しました。参加費は見積もり待ちです。', version: 4,
    captions: [{ speaker: '合成話者B', text: '白ホールは空いていました。' }, { speaker: '合成話者C', text: 'それでは白ホールに決めましょう。' }],
    agenda: ['結論確定 · 会場', '検討済み・結論未定 · 参加費'], decisions: ['白ホール案で進める', '会場は白ホール'], issues: ['参加費'], todos: ['会場費を確認 · 担当・期限未定'] }
];

export type DemoPublicMessage = { kind: 'snapshot'; session: string; stage: number; state: 'prepared' | 'active' | 'paused' | 'ended'; sequence: number };
/** Decode only the minimal public protocol; reject extra keys and untrusted shapes. */
export function parsePublicMessage(value: unknown, session: string): DemoPublicMessage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(',') !== 'kind,sequence,session,stage,state' || v.kind !== 'snapshot' || v.session !== session ||
      !Number.isSafeInteger(v.stage) || (v.stage as number) < 0 || (v.stage as number) >= scenario.length ||
      !Number.isSafeInteger(v.sequence) || (v.sequence as number) < 0 ||
      !['prepared', 'active', 'paused', 'ended'].includes(v.state as string)) return undefined;
  return v as DemoPublicMessage;
}

/** Construct the shared view only from the local fixed scenario and a validated index. */
export function publicScenario(stage: number, state: DemoPublicMessage['state']) {
  if (!Number.isInteger(stage) || stage < 0 || stage >= scenario.length) throw new RangeError('invalid scenario stage');
  const current = scenario[stage]!;
  return {
    topic: current.title, summary: current.summary, state,
    agenda: [...current.agenda], decisions: [...current.decisions], issues: [...current.issues], todos: [...current.todos],
    timeline: scenario.slice(0, stage + 1).map((item, index) => ({
      topic: item.topic, title: item.title, summary: item.summary, version: item.version, stage: index
    }))
  };
}

/** Demo-only adapter: existing chat/support functions remain local mocks. */
export function scenarioTimeline(stage: number, startedAt: number): import('./ai').Timeline {
  const snapshot = publicScenario(stage, 'active');
  const latest = new Map<string, import('./ai').Topic>();
  for (const item of snapshot.timeline) latest.set(item.topic, {
    id: item.topic, title: item.title, summary: item.summary, version: item.version,
    confirmed: item.topic === 'venue' && item.version >= 2,
    evidenceId: item.topic, updatedAt: startedAt + item.stage * 60_000
  });
  return {
    current: scenario[stage]!.topic, topics: [...latest.values()],
    decision: snapshot.decisions.join(' / '), deferred: '', issue: snapshot.issues.join(' / '), task: snapshot.todos.join(' / ')
  };
}

/** Only known synthetic agenda titles and known states may cross to the display. */
export function publicAgenda(items: readonly import('./ai').AgendaItem[]): string[] {
  const titles = new Set(['会場を決める', '参加費を決める', '広報の担当を決める', '募集人数を確認する', '当日の運営を考える']);
  const states = new Set(['未着手', '議論中', '検討済み・結論未定', '結論確定']);
  return items.filter(item => titles.has(item.title) && states.has(item.state))
    .map(item => `${item.state} · ${item.title}`);
}
