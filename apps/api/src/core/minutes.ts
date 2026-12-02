import { z } from 'zod';
import { billingMonth, meetingSharedRequest } from '@kpn/contracts';
import type { Clock, MeetingEvidence, MeetingSharedProvider } from '@kpn/contracts';
import { meetingSharedMock } from '@kpn/ai-mock';
import { gaps, pendingContext, recentContext, referencedContext, selectContext } from './ai-context';
import { eligible, requestBase, requestKeys, reserveAi, runMock } from './ai-gate';
import { readAi, stateReferences, validatedState, versionProcessed } from './ai-state';
import { aiBudgetPolicy, budgetKey, budgetSummary, claimMock, mockMaximum, readReservation, reservationKey, settleMock, verifyMockClaim } from './budget';
import type { MockUsage } from './budget';
import type { RequestIdentity, Room } from './models';
import { aiKey, currentRoom, minutesKey, notify, roomKey, roomKeys, schema } from './rooms';
import { Refused, reject, token } from './security';
import type { Store } from './store';

type Job = {
  id: string; until: number; generation: number; consentVersion: number; dataVersion: number;
  endedAt: number; expiresAt: number; stage: 'reserved' | 'dispatching';
};
type MinutesStatus = 'refused' | 'revoked' | 'budget' | 'failed' | 'manual';
type Minutes = {
  version: number; state: 'queued' | 'running' | 'draft' | 'confirmed';
  job?: Job; text?: string; refs?: MeetingEvidence[];
  source?: 'structured' | 'mock' | 'human'; failed?: boolean; aiStatus?: MinutesStatus
};
export const queuedMinutes: Minutes = { version: 1, state: 'queued' };
const editInput = z.strictObject({
  expectedVersion: z.number().int().positive(), text: z.string().trim().min(1).max(18000), confirmed: z.boolean()
});

function consented(room: Room, now: number) {
  const consent = room.minutesConsent;
  return room.state === 'ended' && room.endedAt !== null && room.generation > 0 && consent?.purpose === 'minutes' && consent.endedAt === room.endedAt &&
    consent.generation === room.generation && consent.version === room.consentVersion &&
    room.captureConsentVersion === consent.version && room.hostConsent === consent.version &&
    room.members.every(member => member.status !== 'approved' || member.consent === consent.version && now < member.expires);
}

function available(records: ReadonlyMap<string, unknown>, roomId: string, now: number) {
  try {
    return currentRoom(records, roomId, now);
  } catch (error) {
    if (!(error instanceof Refused) || error.status !== 404 && error.status !== 410) throw error;
    return undefined;
  }
}

function reservationFor(records: ReadonlyMap<string, unknown>, id: string) {
  const entry = readReservation(records, id);
  return entry?.purpose === 'minutes' && entry.feature === 'minutes' && entry.source !== 'manual' && entry.maximum === mockMaximum ? entry : undefined;
}

function authorized(records: ReadonlyMap<string, unknown>, roomId: string, job: Job, now: number) {
  const current = available(records, roomId, now);
  const minutes = records.get(minutesKey(roomId)) as Minutes | undefined;
  if (!current || minutes?.state !== 'running' || minutes.job?.id !== job.id || minutes.job.stage !== job.stage ||
      now >= job.until || job.expiresAt !== current.ledger.expires || current.room.endedAt !== job.endedAt ||
      minutes.job.expiresAt !== job.expiresAt || minutes.job.endedAt !== job.endedAt ||
      minutes.job.until !== job.until || minutes.job.generation !== job.generation ||
      minutes.job.consentVersion !== job.consentVersion || minutes.job.dataVersion !== job.dataVersion ||
      !consented(current.room, now) || current.room.generation !== job.generation ||
      current.room.consentVersion !== job.consentVersion || current.room.cursor !== job.dataVersion ||
      reservationFor(records, job.id)?.status !== 'reserved' ||
      job.stage === 'dispatching' && !verifyMockClaim(records, job.id, now)) return undefined;
  return current;
}

function fallback(version: number, status: MinutesStatus): Minutes {
  return { version: version + 1, state: 'draft', text: '', aiStatus: status, failed: true };
}

export function minutesService(store: Store, clock: Clock, provider: MeetingSharedProvider = meetingSharedMock()) {
  async function process(roomId: string) {
    const key = minutesKey(roomId);
    const jobId = token();
    const keys = [...roomKeys(roomId), aiKey(roomId), key, budgetKey, reservationKey(jobId)];
    const job = await store.transact<Job | undefined>(keys, async (records, reads) => {
      const now = clock();
      const current = available(records, roomId, now);
      if (!current || current.room.state !== 'ended') return { value: undefined };
      const { room, ledger } = current;
      const before = records.get(key) as Minutes | undefined;
      if (!before || before.state !== 'queued' && before.state !== 'running') return { value: undefined };
      const complete = (status: MinutesStatus, settlement?: Record<string, object | null>) => {
        notify(room, { kind: 'ai' });
        return { value: undefined, writes: { ...settlement, [key]: fallback(before.version, status), [roomKey(roomId)]: room } };
      };
      if (before.state === 'running') {
        if (before.job && before.job.until > now) return { value: undefined };
        const previous = before.job;
        const budgetRecords = previous ? new Map([...records, ...await reads.get([reservationKey(previous.id)])]) : records;
        const entry = previous && reservationFor(budgetRecords, previous.id);
        const settlement = entry?.status === 'reserved' ? (await settleMock(budgetRecords, reads, entry.id,
          previous?.stage === 'reserved' ? 'not-dispatched' : 'unknown')).writes : undefined;
        return complete('revoked', settlement);
      }
      if (!consented(room, now)) return complete('refused');
      let reservation;
      try {
        reservation = await reserveAi(records, reads, now, jobId, 'minutes', Math.min(ledger.expires, now + 12000));
      } catch (error) {
        if (!(error instanceof Refused) || error.status !== 429 && error.status !== 503) throw error;
        return complete('budget');
      }
      const claimed: Job = {
        id: jobId, until: Math.min(ledger.expires, now + 12000), stage: 'reserved',
        generation: room.generation, consentVersion: room.consentVersion, dataVersion: room.cursor,
        endedAt: room.endedAt!, expiresAt: ledger.expires
      };
      return { value: claimed, writes: {
        ...reservation, [key]: { version: before.version + 1, state: 'running', job: claimed }
      } };
    });
    if (!job) return;

    async function finish(activeJob: Job, usage: MockUsage, draft?: Omit<Minutes, 'version'>, authorizedOnReceipt = false, invokedAt?: number) {
      await store.transact(keys, async (records, reads) => {
        const now = clock();
        const entry = reservationFor(records, jobId);
        const current = available(records, roomId, now);
        const active = records.get(key) as Minutes | undefined;
        const mayPublish = authorizedOnReceipt && !!authorized(records, roomId, activeJob, now);
        const canSettle = entry?.status === 'reserved' || entry?.status === 'pending' && typeof usage !== 'string';
        const settlement = canSettle ? (await settleMock(records, reads, jobId, usage, invokedAt)).writes : undefined;
        if (current?.room.state !== 'ended' || active?.job?.id !== jobId || active.state !== 'running') {
          return { value: null, writes: settlement };
        }
        const result = mayPublish && draft ? { ...draft, version: active.version + 1 } : fallback(active.version, 'revoked');
        notify(current.room, { kind: 'ai' });
        return { value: null, writes: { ...settlement, [key]: result, [roomKey(roomId)]: current.room } };
      });
    }

    const dispatch = await store.transact(keys, async (records, reads) => {
      const current = authorized(records, roomId, job, clock());
      if (!current) return { value: undefined };
      const { room } = current;
      const saved = readAi(records.get(aiKey(roomId)));
      const state = validatedState(saved, await referencedContext(room, reads, stateReferences(saved)));
      const gapList = await gaps(room, reads);
      const unchecked = await pendingContext(room, reads, 0, line => !versionProcessed(saved, line));
      const context = selectContext((await recentContext(room, reads))
        .filter(line => line.generation === job.generation), 12000);
      const coverage = '## 確認が必要な字幕範囲\n' +
        `定期要約の未確認または改訂後の再確認対象 ${unchecked.count} 件` +
        (unchecked.oldest ? `（${unchecked.oldest} ～ ${unchecked.latest}）` : '') +
        `。議事録AIが直接参照した確定字幕は ${context.length} 件です。録取できなかった区間、暫定字幕、選択範囲外の発言は原記録を確認してください。`;
      const candidates = state.candidates.filter(item => !item.needsReview);
      const list = (values: string[]) => values.length ? values.map(value => '- ' + value).join('\n') : '確認できた記録なし';
      const from = room.startedAt;
      const text = [
        '# ' + room.title,
        '開催日時（UTC） ' + (from === undefined ? '開始時刻の記録なし' : new Date(from).toISOString()) +
          ' ～ ' + new Date(room.endedAt!).toISOString(),
        '参加者 ' + ['主催者', ...room.members.filter(member => member.status === 'approved').map(member => member.name)].join('、'),
        coverage,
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
      const refs = [...state.topics.filter(item => !item.needsReview).flatMap(item => item.refs),
        ...candidates.flatMap(item => item.refs)].slice(0, 48);
      const draft: Omit<Minutes, 'version'> = { state: 'draft', text, refs, source: 'structured' };

      const input = schema(meetingSharedRequest, {
        ...requestBase(roomId, room, job.until, jobId, jobId, context, gapList.length > 0, reservationFor(records, job.id)!.rateVersion),
        scope: 'shared', purpose: 'minutes', currentTopic: null, agendaTitles: []
      });
      return { value: { input, context, draft } };
    });
    if (!dispatch) return finish(job, 'not-dispatched');
    const { input, context, draft } = dispatch;
    const dispatching: Job = { ...job, stage: 'dispatching' };
    const approved = await store.transact(keys, records => {
      if (!authorized(records, roomId, job, clock())) return { value: false };
      const active = records.get(key) as Minutes;
      return { value: true, writes: { ...claimMock(records, job.id, clock()), [key]: { ...active, job: dispatching } } };
    });
    // Re-read after claiming dispatch. No asynchronous work between the returned decision and invocation.
    if (!approved || !await store.transact(keys, records => ({
      value: !!authorized(records, roomId, dispatching, clock())
    })) || clock() >= job.until) return finish(dispatching, 'not-dispatched');

    const invokedAt = clock();
    const revalidate = async () => {
      const allowed = await store.transact(keys, records => ({
        value: !!authorized(records, roomId, dispatching, clock())
      }));
      if (!allowed) reject(403, 'forbidden');
    };
    const outcome = await runMock(input, context, signal => provider.generateShared(input, signal, revalidate));
    const authorizedOnReceipt = await store.transact(keys, records => ({
      value: !!authorized(records, roomId, dispatching, clock())
    }));
    draft.failed = !outcome.result;
    if (!outcome.result) draft.aiStatus = 'failed';
    else {
      draft.source = provider.kind === 'real' ? 'structured' : 'mock';
      const notes = outcome.result.items;
      if (notes.length) {
        draft.text += `\n\n## ${provider.kind === 'real' ? 'AI' : 'Mock AI'}による追記候補\n` + notes.map(item => '- ' + item.text).join('\n');
        draft.refs = [...(draft.refs ?? []), ...notes.flatMap(item => item.refs)].slice(0, 64);
      }
    }
    await finish(dispatching, outcome.usage, draft, authorizedOnReceipt, invokedAt);
  }

  function access(roomId: string, actor: RequestIdentity, action: 'read' | 'edit' | 'regenerate', raw?: unknown) {
    const key = minutesKey(roomId);
    return store.transact<object>([...requestKeys(roomId, actor), key, ...(action === 'regenerate' ? [budgetKey] : [])], async (records, reads) => {
      const { room, person, ledger } = eligible(records, roomId, actor, clock(), action !== 'read');
      if (room.state !== 'ended') reject(409, 'conflict');
      const before = (records.get(key) as Minutes | undefined) ?? queuedMinutes;
      const view = { version: before.version, state: before.state, text: before.text,
        refs: before.refs, source: before.source, failed: before.failed, aiStatus: before.aiStatus };
      if (action === 'read') return { value: { ...view, expiresAt: ledger.expires } };
      if (!person.host) reject(403, 'forbidden');
      if (action === 'regenerate') {
        if (!consented(room, clock())) reject(403, 'forbidden');
        if (!aiBudgetPolicy(await budgetSummary(records, reads, billingMonth(clock))).regenerationAllowed) reject(429, 'budget');
      }
      const edit = action === 'edit' ? schema(editInput, raw) : undefined;
      const input = edit ?? schema(z.strictObject({ expectedVersion: z.number().int().positive() }), raw);
      if (input.expectedVersion !== before.version ||
          (action === 'regenerate' && before.state !== 'draft')) reject(409, 'conflict');
      const revised: Minutes = edit ? {
        version: before.version + 1, state: edit.confirmed ? 'confirmed' : 'draft',
        text: edit.text, refs: view.refs, source: 'human', aiStatus: 'manual'
      } : { ...queuedMinutes, version: before.version + 1 };
      notify(room, { kind: 'ai' });
      return { value: revised, writes: { [key]: revised, [roomKey(roomId)]: room } };
    });
  }
  return { access, process };
}
