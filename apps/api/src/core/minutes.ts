import { z } from 'zod';
import { meetingSharedRequest } from '@kpn/contracts';
import type { Clock, MeetingEvidence } from '@kpn/contracts';
import { meetingSharedMock } from '@kpn/ai-mock';
import { gaps, recentContext, referencedContext, selectContext } from './ai-context';
import { eligible, readBudget, requestBase, requestKeys, reserveAi, runMock, settleAi } from './ai-gate';
import { readAi, stateReferences, validatedState } from './ai-state';
import { aiBudgetPolicy, budgetKey } from './lifecycle';
import type { RequestIdentity } from './models';
import { aiKey, currentRoom, minutesKey, notify, roomKey, roomKeys, schema } from './rooms';
import { Refused, reject, token } from './security';
import type { Store } from './store';

type Minutes = {
  version: number; state: 'queued' | 'running' | 'draft' | 'confirmed';
  job?: { id: string; until: number }; text?: string; refs?: MeetingEvidence[];
  source?: 'structured' | 'mock' | 'human'; failed?: boolean
};
export const queuedMinutes: Minutes = { version: 1, state: 'queued' };
const editInput = z.strictObject({
  expectedVersion: z.number().int().positive(), text: z.string().trim().min(1).max(18000), confirmed: z.boolean()
});

export function minutesService(store: Store, clock: Clock) {
  const provider = meetingSharedMock();
  async function process(roomId: string) {
    const key = minutesKey(roomId);
    const keys = [...roomKeys(roomId), aiKey(roomId), key, budgetKey];
    const jobId = token();
    const dispatch = await store.transact(keys, async (records, reads) => {
      const now = clock();
      const { room, ledger } = currentRoom(records, roomId, now);
      const before = (records.get(key) as Minutes | undefined) ?? queuedMinutes;
      if (room.state !== 'ended' || before.state !== 'queued' && before.state !== 'running' ||
          before.job && before.job.until > now) return { value: undefined };
      const saved = readAi(records.get(aiKey(roomId)));
      const state = validatedState(saved, await referencedContext(room, reads, stateReferences(saved)));
      const gapList = await gaps(room, reads);
      const candidates = state.candidates.filter(item => !item.needsReview);
      const list = (values: string[]) => values.length ? values.map(value => '- ' + value).join('\n') : '確認できた記録なし';
      const from = room.startedAt;
      const text = [
        '# ' + room.title,
        '開催日時（UTC） ' + (from === undefined ? '開始時刻の記録なし' : new Date(from).toISOString()) +
          ' ～ ' + new Date(room.endedAt!).toISOString(),
        '参加者 ' + ['主催者', ...room.members.filter(member => member.status === 'approved').map(member => member.name)].join('、'),
        '## 会議概要\n' + (state.summary?.topic?.summary ?? '概要の確認待ち'),
        '## アジェンダ\n' + list(state.agenda.map(item => item.title)),
        '## 議論の経緯と話題の要約\n' + list(state.topics.map(item => item.needsReview ? '字幕改訂のため要再確認' : item.title + '　' + item.summary)),
        '## 人が確認した決定事項\n' + list(state.agenda.filter(item => !item.needsReview && item.status === 'confirmed').map(item => item.conclusion!)),
        '## 確認待ちの決定候補\n' + list(candidates.filter(item => item.kind === 'decision').map(item => item.text)),
        '## 宿題・タスク候補\n' + list(candidates.filter(item => item.kind === 'task').map(item => item.text + '（担当者・期限ともに未確認）')),
        '## 保留・未解決候補\n' + list(candidates.filter(item => item.kind === 'issue' || item.kind === 'deferred').map(item => item.text)),
        '## 字幕欠損・未確認区間\n' + list(gapList.map(gap => `連番 ${gap.from}〜${gap.to}`)) +
          '\n字幕のない区間や暫定字幕は根拠未確認です。'
      ].join('\n\n').slice(0, 14000);
      const context = selectContext(await recentContext(room, reads), 12000);
      const refs = [...state.topics.filter(item => !item.needsReview).flatMap(item => item.refs),
        ...candidates.flatMap(item => item.refs)].slice(0, 48);
      const draft: Minutes = { version: before.version + 1, state: 'draft', text, refs, source: 'structured' };
      if (room.generation === 0 || before.state === 'running') {
        return { value: undefined, writes: { [key]: { ...draft, failed: before.state === 'running' } } };
      }
      let reservation;
      try {
        reservation = reserveAi(readBudget(records), now, jobId, 'minutes', 'minutes');
      } catch (error) {
        if (!(error instanceof Refused) || error.status !== 429) throw error;
        return { value: undefined, writes: { [key]: { ...draft, failed: true } } };
      }
      const until = Math.min(ledger.expires, now + 12000);
      const input = schema(meetingSharedRequest, {
        ...requestBase(roomId, room, until, jobId, jobId, context, gapList.length > 0),
        scope: 'shared', purpose: 'minutes', currentTopic: null, agendaTitles: []
      });
      return { value: { input, context, draft }, writes: {
        ...reservation, [key]: { ...draft, state: 'running', job: { id: jobId, until } }
      } };
    });
    if (!dispatch) return;
    const { input, context, draft } = dispatch;
    const outcome = await runMock(input, context, signal => provider.generateShared(input, signal));
    await settleAi(store, clock, jobId, outcome.usage);
    await store.transact(keys, records => {
      const { room } = currentRoom(records, roomId, clock());
      const active = records.get(key) as Minutes | undefined;
      if (active?.job?.id !== jobId || room.state !== 'ended' || active.job.until <= clock()) return { value: null };
      draft.version = active.version + 1;
      const notes = outcome.result?.items ?? [];
      draft.failed = !outcome.result;
      if (outcome.result) draft.source = 'mock';
      if (notes.length) {
        draft.text += '\n\n## Mock AIによる追記候補\n' + notes.map(item => '- ' + item.text).join('\n');
        draft.refs = [...(draft.refs ?? []), ...notes.flatMap(item => item.refs)].slice(0, 64);
      }
      notify(room, { kind: 'ai' });
      return { value: null, writes: { [key]: draft, [roomKey(roomId)]: room } };
    });
  }

  function access(roomId: string, actor: RequestIdentity, action: 'read' | 'edit' | 'regenerate', raw?: unknown) {
    const key = minutesKey(roomId);
    return store.transact<object>([...requestKeys(roomId, actor), key, budgetKey], records => {
      const { room, person, ledger } = eligible(records, roomId, actor, clock(), action !== 'read');
      if (room.state !== 'ended') reject(409, 'conflict');
      const before = (records.get(key) as Minutes | undefined) ?? queuedMinutes;
      const view = { version: before.version, state: before.state, text: before.text,
        refs: before.refs, source: before.source, failed: before.failed };
      if (action === 'read') return { value: { ...view, expiresAt: ledger.expires } };
      if (!person.host) reject(403, 'forbidden');
      if (action === 'regenerate' && !aiBudgetPolicy(readBudget(records), clock()).regenerationAllowed) reject(429, 'limit');
      const edit = action === 'edit' ? schema(editInput, raw) : undefined;
      const input = edit ?? schema(z.strictObject({ expectedVersion: z.number().int().positive() }), raw);
      if (input.expectedVersion !== before.version || before.state === 'queued' ||
          (action === 'regenerate' && (before.state === 'running' || before.state === 'confirmed'))) reject(409, 'conflict');
      const revised: Minutes = edit ? {
        version: before.version + 1, state: edit.confirmed ? 'confirmed' : 'draft',
        text: edit.text, refs: view.refs, source: 'human'
      } : { ...queuedMinutes, version: before.version + 1 };
      notify(room, { kind: 'ai' });
      return { value: revised, writes: { [key]: revised, [roomKey(roomId)]: room } };
    });
  }
  return { access, process };
}
