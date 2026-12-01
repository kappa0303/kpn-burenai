import { mockAi } from './ai';
import type { AgendaItem, MeetingAi } from './ai';
import { scenario, scenarioTimeline } from './demo-scenario';

const at = Date.UTC(2026, 10, 30, 12);
const agendaStates: readonly [AgendaItem['state'], AgendaItem['state']][] = [
  ['議論中', '未着手'], ['検討済み・結論未定', '未着手'], ['検討済み・結論未定', '議論中'],
  ['議論中', '検討済み・結論未定'], ['結論確定', '検討済み・結論未定']
];

/** Demo-only adapter. Explicit user edits take precedence over scenario progress. */
export function createScenarioAdapter(getStage: () => number): MeetingAi {
  const base = mockAi([]);
  const edits = new Map<string, AgendaItem>();
  function agenda(): AgendaItem[] {
    const states = agendaStates[getStage()]!;
    const items: AgendaItem[] = ['会場を決める', '参加費を決める'].map((title, index) => ({
      id: String(index), title, state: states[index]!, confirmed: false
    }));
    return [...items.map(item => edits.get(item.id) ?? item), ...[...edits.values()].filter(item => !items.some(baseItem => baseItem.id === item.id))];
  }
  return {
    ...base,
    async timeline({ signal }) { signal.throwIfAborted(); return scenarioTimeline(getStage(), at); },
    async agenda({ signal }) { signal.throwIfAborted(); return agenda(); },
    async updateAgenda({ item, signal }) { signal.throwIfAborted(); edits.set(item.id, item); return agenda(); },
    async support({ signal }) { signal.throwIfAborted(); return { state: 'ready', conclusion: scenario[getStage()]!.summary, scopeNote: '固定合成シナリオの要約です。' }; },
    async askPrivate({ signal }) { signal.throwIfAborted(); return { state: 'ready', conclusion: scenario[getStage()]!.summary, scopeNote: '固定合成シナリオの要約です。' }; },
    async askShared({ signal, requestId, author, question }) { signal.throwIfAborted(); return { id: requestId, author, text: question, state: 'ready', answer: { state: 'ready', conclusion: scenario[getStage()]!.summary } }; },
    async evidence({ id, scope, signal }) {
      signal.throwIfAborted();
      if (scope !== 'meeting') return undefined;
      const found = scenario.slice(0, getStage() + 1).filter(item => item.topic === id).at(-1);
      const caption = found?.captions[0];
      return caption ? { speaker: caption.speaker, excerpt: caption.text, at: '合成シナリオ' } : undefined;
    },
    async minutes({ endedAt, signal }) {
      signal.throwIfAborted();
      const current = scenario[getStage()]!;
      const text = ['# 合成議事録', '', `現在の話題: ${current.title}`, current.summary,
        `決定事項: ${current.decisions.join(' / ') || 'なし'}`, `未解決: ${current.issues.join(' / ') || 'なし'}`,
        `ToDo: ${current.todos.join(' / ') || 'なし'}`].join('\n');
      return { state: Date.now() < endedAt + 3000 ? 'queued' : 'draft', version: 1, text };
    }
  };
}
