import type { MeetingCandidate, MeetingEvidence } from '@kpn/contracts';
import { evidenceKey, evidenceMatches } from './ai-context';
import type { CaptionLine } from './ai-context';
import { reject, token } from './security';

export type Output = Extract<import('@kpn/contracts').MeetingAiResult, { status: 'ok' }>;
export type PublicOutput = Omit<Output, 'usage'>;
export type AgendaStatus = 'pending' | 'discussing' | 'discussed' | 'confirmed';
export type AgendaItem = { id: string; version: number; title: string; status: AgendaStatus;
  topicIds: string[]; conclusion: string | null; refs: MeetingEvidence[]; editorId: string };
type Topic = NonNullable<Output['topic']> & { id: string; version: number; intervals: {
  id: string; from: string; to: string; generation: number; refs: MeetingEvidence[]
}[] };
export type Job = { id: string; actorId: string; purpose: string; fingerprint: string;
  state: 'running' | 'complete' | 'failed' | 'cancelled'; until: number; reason: string | null };
type Processed = [hash: string, seq: number, revision: number, generation: number, consentVersion: number];

export type MeetingAi = {
  version: number; captionCursor?: number; lastPeriodic: number | null; currentTopicId: string | null; topics: Topic[];
  processed: Record<string, Processed | string>;
  latestProcessed?: { generation: number; at: string };
  lastWindow?: { selected: number; received: number; rebound: number; arrivalWatermark: number }; candidates: MeetingCandidate[]; agenda: AgendaItem[];
  agendaHistory: AgendaItem[];
  summary: PublicOutput | null; messages: { id: string; version: number; author: string;
    kind: 'post' | 'question'; text: string; answer: PublicOutput | null }[];
  jobs: Job[];
  operations: { id: string; fingerprint: string; version: number }[];
};

export const readAi = (value: unknown): MeetingAi => (value as MeetingAi | undefined) ?? {
  version: 0, lastPeriodic: null, topics: [], currentTopicId: null, processed: {},
  candidates: [], agenda: [], agendaHistory: [], summary: null, messages: [], jobs: [], operations: []
};

export function assertAiSize(value: MeetingAi) {
  if (Buffer.byteLength(JSON.stringify(value)) > 360_000) reject(429, 'limit');
}

export function publicOutput(output: Output): PublicOutput {
  return { status: output.status, scope: output.scope, requestId: output.requestId,
    certainty: output.certainty, items: output.items, topic: output.topic };
}

function markProcessed(state: MeetingAi, line: CaptionLine, consentVersion: number) {
  const { seq, revision } = line.ref;
  state.processed[evidenceKey(line.ref)] = [line.hash, seq, revision, line.generation, consentVersion];
  if (state.latestProcessed?.generation !== line.generation || state.latestProcessed.at < line.observedAt) {
    state.latestProcessed = { generation: line.generation, at: line.observedAt };
  }
}

export function versionProcessed(state: MeetingAi, line: CaptionLine) {
  const old = state.processed[evidenceKey(line.ref)];
  if (!Array.isArray(old)) return false;
  const [hash, seq, revision, generation] = old;
  return generation === line.generation && seq === line.ref.seq && revision === line.ref.revision && hash === line.hash;
}

export function rebindSummaryEvidence(state: MeetingAi, line: CaptionLine, consentVersion: number) {
  const old = state.processed[evidenceKey(line.ref)];
  if (!Array.isArray(old)) return false;
  const [hash, seq, revision, generation, consent] = old;
  if (generation !== line.generation || consent !== consentVersion || hash !== line.hash ||
      seq >= line.ref.seq || revision >= line.ref.revision) return false;
  function replace(refs: MeetingEvidence[]) {
    let changed = false;
    const next = refs.map(ref => {
      if (ref.roomId !== line.ref.roomId || evidenceKey(ref) !== evidenceKey(line.ref) ||
          ref.seq !== seq || ref.revision !== revision) return ref;
      const updated = { ...ref, seq: line.ref.seq, revision: line.ref.revision };
      if (!evidenceMatches(line, updated)) return ref;
      changed = true;
      return updated;
    });
    return changed ? next : refs;
  }
  const replaceRefs = (item: { refs: MeetingEvidence[] }) => { item.refs = replace(item.refs); };
  if (state.summary?.topic) replaceRefs(state.summary.topic);
  state.summary?.items.forEach(replaceRefs);
  state.candidates.forEach(replaceRefs);
  for (const topic of state.topics) {
    const refs = replace(topic.refs);
    if (refs !== topic.refs) topic.version++;
    topic.refs = refs;
    topic.intervals.forEach(replaceRefs);
  }
  markProcessed(state, line, consentVersion);
  return true;
}

export function foldSummary(state: MeetingAi, output: Output, lines: CaptionLine[], now: number,
  generation: number, consentVersion: number) {
  state.lastPeriodic = now;
  state.summary = publicOutput(output);
  for (const line of lines) markProcessed(state, line, consentVersion);
  for (const item of output.items) {
    const ref = item.refs[0];
    const matching = state.candidates.findIndex(candidate => candidate.kind === item.kind && ref && candidate.refs[0] &&
      evidenceKey(candidate.refs[0]) === evidenceKey(ref));
    if (matching >= 0) state.candidates[matching] = item;
    else state.candidates.push(item);
  }
  // Retain the recent AI candidates. Human versions are stored independently.
  const unresolved = (item: MeetingCandidate) => item.kind === 'issue' || item.kind === 'deferred';
  state.candidates = [...state.candidates.filter(unresolved).slice(-96),
    ...state.candidates.filter(item => !unresolved(item)).slice(-48)];
  if (!output.topic) return;
  const from = lines[0]!.observedAt;
  const to = lines.at(-1)!.observedAt;
  const changingLine = lines.at(-1)!;
  let topic = state.topics.find(value => value.title.normalize('NFKC') === output.topic!.title.normalize('NFKC'));
  topic ??= state.topics.find(value => value.refs.some(ref => evidenceKey(ref) === evidenceKey(changingLine.ref)));
  if (!topic) {
    topic = { ...output.topic, id: token(), version: 0, intervals: [] };
    state.topics.push(topic);
  }
  let interval = topic.intervals.at(-1);
  if (!interval || state.currentTopicId !== topic.id || interval.generation !== generation) {
    interval = { id: token(), from, to, generation, refs: output.topic.refs };
    topic.intervals.push(interval);
  } else {
    interval.from = [interval.from, from].sort()[0]!;
    interval.to = [interval.to, to].sort().at(-1)!;
    interval.refs = [...interval.refs.filter(ref => !output.topic!.refs.some(newRef =>
      evidenceKey(ref) === evidenceKey(newRef))), ...output.topic.refs].slice(-6);
  }
  Object.assign(topic, output.topic, { version: topic.version + 1 });
  state.currentTopicId = topic.id;
}

export function stateReferences(state: MeetingAi, view: string = 'timeline'): MeetingEvidence[] {
  const refs = (output: PublicOutput | null) => output ?
    [...(output.topic?.refs ?? []), ...output.items.flatMap(item => item.refs)] : [];
  if (view === 'shared') return state.messages.flatMap(message => refs(message.answer));
  const agenda = state.agenda.flatMap(item => item.refs);
  if (view === 'agenda') return agenda;
  return [...refs(state.summary), ...state.topics.flatMap(topic =>
    [...topic.refs, ...topic.intervals.flatMap(interval => interval.refs)]),
  ...agenda, ...state.candidates.flatMap(item => item.refs)];
}

export function validatedState(state: MeetingAi, lines: CaptionLine[]) {
  const byKey = new Map(lines.map(line => [evidenceKey(line.ref), line]));
  const stale = (refs: MeetingEvidence[]) => refs.some(ref => !evidenceMatches(byKey.get(evidenceKey(ref)), ref));
  const validOutput = (output: PublicOutput | null) => output &&
    !stale([...(output.topic?.refs ?? []), ...output.items.flatMap(item => item.refs)]) ? output : null;
  return { currentTopicId: state.currentTopicId, summary: validOutput(state.summary),
    topics: state.topics.map(topic => ({ ...topic, needsReview: stale(topic.refs),
      intervals: topic.intervals.map(interval => ({ ...interval, needsReview: stale(interval.refs) })) })),
    agenda: state.agenda.map(item => ({ ...item, needsReview: stale(item.refs) })),
    candidates: state.candidates.map(item => ({ ...item, needsReview: stale(item.refs) })),
    messages: state.messages.map(message => ({ ...message, answer: validOutput(message.answer),
      needsReview: Boolean(message.answer && !validOutput(message.answer)) })) };
}
