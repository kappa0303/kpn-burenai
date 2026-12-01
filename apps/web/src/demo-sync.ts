import { parsePublicMessage, publicScenario } from './demo-scenario';
import type { DemoPublicMessage } from './demo-scenario';
import type { PublicBoard } from './demo-display';

const titles = ['会場を決める', '参加費を決める', '広報の担当を決める', '募集人数を確認する', '当日の運営を考える'] as const;
const states = ['未着手', '議論中', '検討済み・結論未定', '結論確定'] as const;
export type WireSnapshot = DemoPublicMessage & { agenda: number[]; updatedAt: number };
export const validSession = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const channelName = (session: string) => `kpn-synthetic-v1-${session}`;
export function encodeAgenda(items: readonly string[]): number[] {
  const selected = new Map<number, number>();
  for (const item of items) {
    const [state, title, extra] = item.split(' · ');
    const i = titles.findIndex(value => value === title), j = states.findIndex(value => value === state);
    if (extra === undefined && i >= 0 && j >= 0) selected.set(i, i * states.length + j);
  }
  return [...selected.values()];
}

export function parseSnapshot(value: unknown, session: string): WireSnapshot | undefined {
  if (!validSession(session) || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(',') !== 'agenda,kind,sequence,session,stage,state,updatedAt') return undefined;
  const base = parsePublicMessage({ kind: v.kind, session: v.session, stage: v.stage, state: v.state, sequence: v.sequence }, session);
  if (!base || !Array.isArray(v.agenda) || v.agenda.length > titles.length ||
      !v.agenda.every(n => Number.isInteger(n) && n >= 0 && n < titles.length * states.length) ||
      new Set(v.agenda.map(n => Math.floor(n / states.length))).size !== v.agenda.length ||
      !Number.isSafeInteger(v.updatedAt) || (v.updatedAt as number) <= 0 || (v.updatedAt as number) > Date.now() + 60_000) return undefined;
  return { ...base, agenda: [...v.agenda] as number[], updatedAt: v.updatedAt as number };
}
export function validControl(value: unknown, session: string, kind: 'request' | 'bye'): boolean {
  if (!validSession(session) || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).sort().join(',') === 'kind,session' && v.kind === kind && v.session === session;
}
export function snapshotBoard(snapshot: WireSnapshot): PublicBoard {
  const view = publicScenario(snapshot.stage, snapshot.state);
  const labels = { prepared: '準備中', active: '会議中', paused: '一時停止中', ended: '終了' };
  return { topic: view.topic, summary: view.summary, state: labels[snapshot.state],
    updated: new Date(snapshot.updatedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    agenda: snapshot.agenda.map(n => `${states[n % states.length]} · ${titles[Math.floor(n / states.length)]}`),
    timeline: view.timeline.slice(-3).reverse().map(item => `${item.stage + 1} · ${item.title}（第${item.version}版）`),
    decisions: view.decisions, issues: view.issues, todos: view.todos, confirmedPosts: [] };
}
