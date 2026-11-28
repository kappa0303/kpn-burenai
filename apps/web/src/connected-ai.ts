import { meetingEvidence } from '@kpn/contracts';
import type { MeetingAgendaInput, MeetingAnswer, MeetingCandidate, MeetingEvidence } from '@kpn/contracts';
import { agendaStates } from './ai';
import type { AiState, Answer, Coverage, MeetingAi, Request, SharedPost } from './ai';
import { ApiError, api, roomPath } from './room';

const statuses = ['pending', 'discussing', 'discussed', 'confirmed'] as const;
type Agenda = Required<Pick<MeetingAgendaInput, 'title' | 'status' | 'conclusion' | 'topicIds' | 'refs'>> &
  { id: string; version: number; needsReview: boolean };
type Topic = NonNullable<MeetingAnswer['topic']> & {
  id: string; version: number; needsReview: boolean; intervals: { to: string }[];
};
type Candidate = MeetingCandidate & { needsReview: boolean };
type Job = { jobId?: string; status: 'running' | 'failed' | 'cancelled' | 'complete'; answer?: MeetingAnswer;
  confirmed?: { conclusion: string | null }[]; reason?: string;
  coverage?: { from: string | null; to: string | null } };
const labels: Record<MeetingCandidate['kind'], string> = {
  observation: '発言に基づく整理', issue: '未解決事項の候補', decision: '決定候補',
  deferred: '保留候補', task: 'タスク候補', proposal: 'AI提案', agenda: '議題変更候補',
  split: '話題分割候補', merge: '話題統合候補'
};
const refId = (ref: MeetingEvidence | undefined) => ref && JSON.stringify(ref);
function refFromId(value: string) {
  return meetingEvidence.parse(JSON.parse(value));
}

function answerView(value: MeetingAnswer): Answer {
  const first = value.items[0];
  return {
    state: value.certainty === 'insufficient' ? 'insufficient' : 'ready',
    conclusion: first ? labels[first.kind] + '　' + first.text : value.topic?.summary,
    detail: value.items.slice(1).map(item => labels[item.kind] + '　' + item.text).join('\n') || undefined,
    evidenceId: refId(first?.refs[0] ?? value.topic?.refs[0]),
    refs: [...(value.topic?.refs ?? []), ...value.items.flatMap(item => item.refs)]
  };
}

export function aiErrorState(error: unknown): AiState {
  if (!(error instanceof ApiError)) return 'failed';
  if (error.status === 410) return 'expired';
  if (error.code === 'budget') return 'budget';
  if ([401, 403, 409].includes(error.status)) return 'stopped';
  return 'failed';
}

export function connectedAi(roomId: string, csrf: () => string): MeetingAi {
  const path = roomPath(roomId);
  function get<T>(route: string, request: Request) {
    return api<T>(path + route, { signal: request.signal });
  }
  function post<T>(route: string, body: object, request: Request) {
    return api<T>(path + route, { body, csrf: csrf(), signal: request.signal });
  }
  const getAgenda: MeetingAi['agenda'] = async request => {
    const { items } = await get<{ items: Agenda[] }>('/agenda', request);
    return items.map(item => ({
      id: item.id, version: item.version, title: item.title, state: agendaStates[statuses.indexOf(item.status)]!,
      confirmed: item.status === 'confirmed', conclusion: item.conclusion ?? undefined, topicIds: item.topicIds,
      evidenceId: item.needsReview ? undefined : refId(item.refs[0]),
      issue: item.needsReview ? '根拠を再確認してください。' : undefined
    }));
  };

  async function jobState(job: Job, request: Request): Promise<AiState> {
    while (job.status === 'running' && job.jobId) {
      await new Promise(resolve => setTimeout(resolve, 750));
      request.signal.throwIfAborted();
      job = await get<Job>('/ai-job?id=' + encodeURIComponent(job.jobId), request);
    }
    return job.status === 'complete' ? 'ready' : job.status === 'cancelled' ? 'stopped' :
      job.reason === 'budget' ? 'budget' : 'failed';
  }

  return {
    mode: 'connected',
    async timeline(request) {
      const view = await get<{ currentTopicId: string | null; topics: Topic[]; candidates: Candidate[];
        agenda: Agenda[]; coverage?: Coverage }>('/timeline?view=compact', request);
      const candidates = (kind: Candidate['kind']) => view.candidates.filter(item => !item.needsReview && item.kind === kind)
        .map(item => item.text).join('\n');
      return {
        coverage: view.coverage,
        current: view.currentTopicId ?? '',
        agendaSuggestions: view.candidates.filter(item => !item.needsReview && item.kind === 'agenda' && item.suggestedAgendaStatus)
          .map(item => ({ text: item.text, state: agendaStates[statuses.indexOf(item.suggestedAgendaStatus!)]!,
            evidenceId: refId(item.refs[0]) })),
        topics: view.topics.map(item => ({
          id: item.id, version: item.version, title: item.needsReview ? '要再確認の話題' : item.title,
          summary: item.needsReview ? '字幕が改訂されました。' : item.summary,
          corrected: item.needsReview, confirmed: false,
          updatedAt: Date.parse(item.intervals.at(-1)!.to),
          evidenceId: item.needsReview ? undefined : refId(item.refs[0])
        })),
        decision: view.agenda.filter(item => !item.needsReview && item.status === 'confirmed').map(item => item.conclusion).join('\n'),
        deferred: candidates('deferred'), issue: candidates('issue'), task: candidates('task')
      };
    },
    agenda: getAgenda,
    async updateAgenda(request) {
      const { item } = request;
      const status = statuses[agendaStates.indexOf(item.state)]!;
      const body: MeetingAgendaInput = {
        opId: request.requestId, expectedVersion: item.version ?? 0,
        ...(item.version && { agendaId: item.id }), title: item.title, status,
        topicIds: item.topicIds ?? [], conclusion: status === 'confirmed' ? item.conclusion?.trim() || null : null,
        refs: item.evidenceId ? [refFromId(item.evidenceId)] : []
      };
      await post('/agenda', body, request);
      return getAgenda(request);
    },
    async support(request) {
      const job = await post<Job>('/support', { requestId: request.requestId, function: request.feature }, request);
      const confirmed = job.confirmed?.flatMap(item => item.conclusion ?? []).join('\n');
      if (confirmed) return { state: 'ready', conclusion: '人が確認済み　' + confirmed };
      if (job.answer) {
        const range = job.coverage;
        const time = (value: string) => new Date(value).toLocaleTimeString('ja-JP');
        const scopeNote = range?.from && range.to ?
          `参照した字幕の時刻 ${time(range.from)}〜${time(range.to)}。範囲内にも未参照の発言があり得ます。` :
          '確認済みの根拠に基づく限定的な回答です。';
        return { ...answerView(job.answer), scopeNote };
      }
      const state = await jobState(job, request);
      return { state: state === 'ready' ? 'failed' : state };
    },
    async askPrivate(request) {
      return answerView(await post<MeetingAnswer>('/private', { requestId: request.requestId, question: request.question }, request));
    },
    async shared(request) {
      const { messages } = await get<{ messages: (Omit<SharedPost, 'state' | 'answer'> & {
        kind: 'question' | 'post'; answer: MeetingAnswer | null; jobState?: Job['status']
      })[] }>('/shared', request);
      return messages.map(({ answer, kind, jobState, ...message }) => ({
        ...message, state: message.needsReview ? 'stopped' : answer ? answerView(answer).state : kind === 'post' ? 'ready' :
        jobState === 'failed' ? 'failed' : jobState === 'cancelled' ? 'stopped' : 'running',
        answer: answer ? answerView(answer) : undefined
      }));
    },
    async askShared(request) {
      const job = await post<Job>('/shared', { requestId: request.requestId, text: request.question }, request);
      return { id: request.requestId, text: request.question, author: '', state: await jobState(job, request) };
    },
    async share(request) {
      await post('/share', { opId: request.requestId, selectedText: request.text, confirmation: 'all-participants' }, request);
      return { id: request.requestId, text: request.text, author: '', state: 'ready' };
    },
    async evidence(request) {
      const value = await post<{ speakerDisplayName: string | null; text: string; observedAt: string }>(
        '/evidence', refFromId(request.id), request);
      return { speaker: value.speakerDisplayName ?? '話者不明', excerpt: value.text,
        at: new Date(value.observedAt).toLocaleString('ja-JP') };
    },
    limits: request => get('/ai-limits', request),
    minutes: request => get('/minutes', request),
    saveMinutes: request => post('/minutes', {
      expectedVersion: request.expectedVersion, text: request.text, confirmed: request.confirmed
    }, request),
    regenerateMinutes: request => post('/minutes-regenerate', { expectedVersion: request.expectedVersion }, request)
  };
}
