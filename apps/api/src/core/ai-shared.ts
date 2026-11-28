import { billingMonth, explicitShareInput, id, meetingAgendaInput, meetingEvidence, meetingSharedRequest,
  meetingSupportInput, sharedQuestionInput } from '@kpn/contracts';
import type { Clock, MeetingSharedProvider, MeetingSharedRequest } from '@kpn/contracts';
import { meetingSharedMock } from '@kpn/ai-mock';
import { z } from 'zod';
import { changedContext, chronological, evidenceKey, evidenceMatches, gaps, referencedContext, searchableContext, selectContext } from './ai-context';
import type { CaptionLine } from './ai-context';
import { active, aiTimeout, checkVersion, eligible, requestBase, requestKeys,
  reserveAi, runMock, settleAi } from './ai-gate';
import { assertAiSize, foldSummary, publicOutput, readAi, stateReferences, validatedState } from './ai-state';
import type { Job, MeetingAi } from './ai-state';
import { aiBudgetPolicy, budgetKey, budgetRateVersion, budgetSummary, claimMock, reservationKey, verifyMockClaim } from './budget';
import type { RequestIdentity, Room } from './models';
import { aiKey, currentRoom, notify, roomKey, roomKeys, schema } from './rooms';
import { digest, reject, token } from './security';
import type { Store } from './store';

const keyInput = z.strictObject({ id });

const supportSettings = {
  recap: [12, 9000], gaps: [10, 12000], unresolved: [8, 9000], perspective: [8, 12000],
  ideas: [8, 12000], 'next-topic': [8, 11000], contradictions: [14, 12000],
  decisions: [10, 10000], tasks: [10, 10000], 'wrap-up': [14, 12000]
} as const;

function sharedWrite(room: Room, state: MeetingAi) {
  state.version++;
  assertAiSize(state);
  notify(room, { kind: 'ai' });
  return { [aiKey(room.id)]: state, [roomKey(room.id)]: room };
}

export function sharedMeetingAi(store: Store, clock: Clock, provider: MeetingSharedProvider = meetingSharedMock()) {
  const keysFor = (roomId: string, actor: RequestIdentity) => [...requestKeys(roomId, actor), aiKey(roomId)];

  function read(roomId: string, actor: RequestIdentity, action: string, raw?: unknown) {
    if (action === 'ai-limits') {
      return store.transact<object>([...requestKeys(roomId, actor), budgetKey], async (records, reads) => {
        const now = clock();
        eligible(records, roomId, actor, now, false);
        return { value: aiBudgetPolicy(await budgetSummary(records, reads, billingMonth(() => now))) };
      });
    }
    return store.transact<object>(keysFor(roomId, actor), async (records, reads) => {
      const now = clock();
      const { room, person } = eligible(records, roomId, actor, now, action === 'evidence');
      const state = readAi(records.get(aiKey(roomId)));
      const cursor = `${roomId}:${room.cursor}`;
      if (action === 'ai-job') {
        const job = state.jobs.find(job => job.id === schema(keyInput, raw).id);
        if (!job || job.actorId !== person.id) reject(404, 'not-found');
        const status = job.state === 'running' && job.until <= now ? 'failed' : job.state;
        return { value: { jobId: job.id, status, reason: status === 'failed' && !job.reason ? 'interrupted' : job.reason } };
      }
      if (action === 'evidence') {
        const ref = schema(meetingEvidence, raw);
        const line = (await referencedContext(room, reads, [ref])).find(line => evidenceMatches(line, ref));
        eligible(records, roomId, actor, clock(), true);
        if (!line) reject(404, 'not-found');
        return { value: { ref, text: line.text.slice(ref.span.start, ref.span.end),
          speakerDisplayName: line.speaker, observedAt: line.observedAt } };
      }
      const processed = action === 'timeline' ? Object.keys(state.processed).map(key => {
        const [sessionId, eventId] = key.split(':') as [string, string];
        return { roomId, sessionId, eventId };
      }) : [];
      const lines = await referencedContext(room, reads, [...stateReferences(state, action), ...processed]);
      eligible(records, roomId, actor, clock(), false);
      const view = validatedState(state, lines);
      const agenda = view.agenda.map(({ id, title, status, version, topicIds, refs, conclusion, needsReview }) => ({
        id, title, status, version, topicIds, needsReview,
        conclusion: needsReview ? null : conclusion, refs: needsReview ? [] : refs
      }));
      if (action === 'agenda') return { value: { cursor, version: state.version, items: agenda } };
      if (action === 'shared') return { value: { cursor, version: state.version, messages: view.messages.map(message => {
        const job = state.jobs.find(job => job.id === message.id);
        return { ...message, jobState: job?.state === 'running' && job.until <= now ? 'failed' : job?.state };
      }) } };
      return { value: { cursor, version: state.version, title: room.title, currentTopicId: view.currentTopicId,
        topics: view.topics.map(topic => ({
          ...topic, ...(topic.needsReview && { title: '要再確認の話題', summary: '', refs: [] }),
          intervals: topic.intervals.map(interval => ({ ...interval, ...(interval.needsReview && { refs: [] }) }))
        })), summary: view.summary, candidates: view.candidates.filter(item => !item.needsReview), agenda,
        gaps: await gaps(room, reads), processed: lines.filter(line => state.processed[evidenceKey(line.ref)] === line.hash)
          .map(line => line.ref) } };
    });
  }

  function edit(roomId: string, actor: RequestIdentity, action: 'agenda' | 'share', raw: unknown) {
    const input = action === 'agenda' ? schema(meetingAgendaInput, raw) : schema(explicitShareInput, raw);
    const fingerprint = digest(JSON.stringify([action, input]));
    return store.transact(keysFor(roomId, actor), async (records, reads) => {
      const now = clock();
      const access = eligible(records, roomId, actor, now, true);
      const { room, person } = access;
      const state = readAi(records.get(aiKey(roomId)));
      if ('selectedText' in input) active(access, now);
      else if (!person.host) reject(403, 'forbidden');
      const operationId = digest(JSON.stringify([person.id, input.opId]));
      const previous = state.operations.find(operation => operation.id === operationId);
      if (previous) {
        if (previous.fingerprint !== fingerprint) reject(409, 'conflict');
        return { value: { version: previous.version } };
      }
      if (state.operations.length >= 256) reject(429, 'limit');
      if ('selectedText' in input) {
        if (state.messages.length >= 64) reject(429, 'limit');
        state.messages.push({ id: token(), version: 1, kind: 'post', author: person.member?.name ?? '主催者',
          text: input.selectedText, answer: null });
      } else {
        const before = state.agenda.find(item => item.id === input.agendaId);
        if (input.agendaId && !before || (before?.version ?? 0) !== input.expectedVersion) reject(409, 'conflict');
        if (!before && state.agenda.length >= 24 || state.agendaHistory.length >= 128) reject(429, 'limit');
        const lines = await referencedContext(room, reads, input.refs);
        if (input.topicIds.some(id => !state.topics.some(topic => topic.id === id)) ||
            input.refs.some(ref => !lines.some(line => evidenceMatches(line, ref)))) reject(400, 'invalid-input');
        const item = { id: before?.id ?? token(), version: (before?.version ?? 0) + 1, title: input.title,
          status: input.status, topicIds: input.topicIds, conclusion: input.conclusion, refs: input.refs, editorId: person.id };
        if (before) {
          state.agendaHistory.push({ ...before });
          Object.assign(before, item);
        } else state.agenda.push(item);
      }
      state.operations.push({ id: operationId, fingerprint, version: state.version + 1 });
      const writes = sharedWrite(room, state);
      return { value: { version: state.version }, writes };
    });
  }

  async function execute(roomId: string, actor: RequestIdentity | undefined, mode: 'periodic' | 'support' | 'shared', raw?: unknown) {
    const support = mode === 'support' ? schema(meetingSupportInput, raw) : null;
    const question = mode === 'shared' ? schema(sharedQuestionInput, raw) : null;
    const purpose = support?.function ?? (question ? 'shared-chat' : 'summary');
    const fingerprint = digest(JSON.stringify([mode, support, question]));
    if (!actor && mode !== 'periodic') reject(401, 'unauthenticated');
    const keys = actor ? keysFor(roomId, actor) : [...roomKeys(roomId), aiKey(roomId)];
    function accessFor(records: ReadonlyMap<string, unknown>, now: number) {
      if (actor) return eligible(records, roomId, actor, now, true);
      const current = currentRoom(records, roomId, now);
      return { ...current, person: { id: current.room.owner, host: true, member: null } as const };
    }
    type Dispatch = { input: MeetingSharedRequest; jobId: string; lines: CaptionLine[]; startedAt: number; through: number };
    type Immediate = { skipped: string } | { jobId: string; status: Job['state'] } |
      { status: 'complete'; answer: object; confirmed: object[] };
    const start = await store.transact<Dispatch | Immediate>([...keys, budgetKey], async (records, reads) => {
      const now = clock();
      const access = accessFor(records, now);
      const { room, ledger, person } = access;
      if (mode === 'periodic' && !person.host) reject(403, 'forbidden');
      if (mode === 'periodic' && room.state !== 'active') return { value: { skipped: 'inactive' } };
      active(access, now);
      const state = readAi(records.get(aiKey(roomId)));
      const window = Math.floor((now - (room.activeSince ?? 0)) / 120_000);
      const requestId = support?.requestId ?? question?.requestId ?? `periodic-${room.generation}-${window}`;
      const jobId = digest(JSON.stringify([roomId, mode === 'periodic' ? mode : person.id, requestId]));
      const previous = state.jobs.find(job => job.id === jobId);
      if (previous) {
        if (previous.fingerprint !== fingerprint) reject(409, 'conflict');
        return { value: { jobId, status: previous.state === 'running' && previous.until <= now ? 'failed' : previous.state } };
      }
      if (mode === 'periodic' && !room.captures.some(capture =>
        capture.generation === room.generation && capture.lease > now && capture.expires > now)) {
        return { value: { skipped: 'capture-unavailable' } };
      }
      const policy = aiBudgetPolicy(await budgetSummary(records, reads, billingMonth(() => now)));
      if (mode === 'periodic' && !actor && room.activeSince !== undefined &&
          now - room.activeSince < policy.periodicSeconds * 1000) return { value: { skipped: 'interval' } };
      if (mode === 'periodic' && state.lastPeriodic !== null && now - state.lastPeriodic < policy.periodicSeconds * 1000) {
        return { value: { skipped: 'interval' } };
      }
      const checkpoint = Math.max(state.captionCursor ?? 0, room.generationStartCursor ?? 0);
      const scanned = mode === 'periodic' || support && ['decisions', 'tasks', 'unresolved'].includes(support.function) ?
        await changedContext(room, reads, checkpoint) : [];
      const changed = scanned.filter(line => line.generation === room.generation &&
        state.processed[evidenceKey(line.ref)] !== line.hash);
      if (mode === 'periodic' && changed.length === 0) {
        if (!scanned.length) return { value: { skipped: 'no-final-change' } };
        state.captionCursor = scanned.at(-1)!.changeCursor;
        return { value: { skipped: 'no-final-change' }, writes: { [aiKey(roomId)]: state } };
      }
      if (support && ['decisions', 'tasks', 'unresolved'].includes(support.function) &&
        state.summary && changed.length === 0) {
        const kinds = support.function === 'decisions' ? ['decision'] :
          support.function === 'tasks' ? ['task'] : ['issue', 'deferred'];
        const view = validatedState(state, await referencedContext(room, reads, stateReferences(state)));
        const items = view.candidates.filter(item => !item.needsReview && kinds.includes(item.kind));
        return { value: { status: 'complete', answer: { scope: 'shared', requestId, items,
          certainty: items.length ? 'limited' : 'insufficient', topic: null },
          confirmed: support.function === 'decisions' ? view.agenda.filter(item => !item.needsReview && item.status === 'confirmed').map(({ conclusion }) => ({ conclusion })) : [] } };
      }
      if (!policy.highLoadAllowed && support?.function === 'contradictions') reject(429, 'budget');
      if (state.jobs.some(job => job.state === 'running' && job.until > now) ||
          state.jobs.length >= 240 || state.jobs.filter(job => job.actorId === person.id &&
            job.until > now - 60_000 && job.purpose !== 'summary').length >= policy.maxPerMinute ||
          mode !== 'periodic' && state.jobs.filter(job => job.actorId === person.id &&
            job.until > now - 60_000 && job.purpose === purpose).length >= 4 ||
          question && state.messages.length >= 64) reject(429, 'limit');
      const [count, bytes] = support ? supportSettings[support.function] : [12, 12000];
      const currentTopic = state.topics.find(topic => topic.id === state.currentTopicId)?.title ?? null;
      const history = question ? state.messages.slice(-4).filter(message => Buffer.byteLength(message.text) <= 1024)
        .map(({ id, text }) => ({ id, text })) : [];
      const questionBytes = question ? Buffer.byteLength(JSON.stringify([question.text, history])) : 0;
      const contextBytes = Math.min(bytes, 22000 - questionBytes);
      const query = question?.text ?? (support?.function === 'contradictions' ? currentTopic ?? '' : '');
      const lines = mode === 'periodic' ? chronological(selectContext(changed.slice(0, 8).reverse(), 12000).reverse()) :
        selectContext(await searchableContext(room, reads, query), contextBytes, query, count);
      let through = checkpoint;
      if (mode === 'periodic') for (const line of scanned) {
        if (changed.includes(line) && !lines.includes(line)) break;
        through = line.changeCursor;
      }
      const gapList = await gaps(room, reads);
      active(accessFor(records, clock()), clock());
      const reservationId = digest('shared-budget:' + jobId);
      const posted = question ? { id: jobId, version: 1, author: person.member?.name ?? '主催者',
        kind: 'question' as const, text: question.text, answer: null } : null;
      if (posted) state.messages.push(posted);
      const sharedChanges = posted ? sharedWrite(room, state) : {};
      const base = requestBase(roomId, room, Math.min(ledger.expires, now + aiTimeout + 4000),
        requestId, reservationId, lines, gapList.length > 0, budgetRateVersion(records));
      const input = schema(meetingSharedRequest, question ? { ...base, scope: 'shared', purpose: 'shared-chat', question: question.text, history } :
        { ...base, scope: 'shared', purpose, currentTopic, agendaTitles: state.agenda.map(item => item.title) });
      const job: Job = { id: jobId, actorId: person.id, purpose, fingerprint, state: 'running',
        until: input.deadline, reason: null };
      if (Buffer.byteLength(JSON.stringify(input)) > input.limits.inputBytes) reject(413, 'limit');
      // Support is requester-only. Its durable job contains metadata, never an answer.
      state.jobs.push(job);
      assertAiSize(state);
      return { value: { input, jobId, lines, startedAt: now, through }, writes: {
        [aiKey(roomId)]: state, ...sharedChanges, ...await reserveAi(new Map([...records, ...await reads.get([reservationKey(reservationId)])]), reads, clock(),
          reservationId, mode === 'periodic' ? 'summary' : mode === 'shared' ? 'shared-chat' : 'support', input.deadline)
      } };
    });
    if (!('input' in start) || !start.input || !start.lines) return start;
    const { input, jobId, lines, startedAt, through } = start;

    function verify(records: ReadonlyMap<string, unknown>, now: number) {
      const current = accessFor(records, now);
      checkVersion(current, input, now);
      if (mode === 'periodic' && !current.room.captures.some(capture =>
        capture.generation === input.generation && capture.lease > now && capture.expires > now)) reject(409, 'conflict');
      return current;
    }
    async function finish(state: 'failed' | 'cancelled', reason: string) {
      await store.transact(keys, records => {
        const data = records.get(aiKey(roomId));
        if (!data) return { value: null };
        const meeting = readAi(data);
        const job = meeting.jobs.find(job => job.id === jobId);
        if (job?.state !== 'running') return { value: null };
        job.state = state;
        job.reason = reason;
        const room = records.get(roomKey(roomId)) as Room | undefined;
        return { value: null, writes: question && room ? sharedWrite(room, meeting) : { [aiKey(roomId)]: meeting } };
      });
    }

    const dispatchKeys = [...keys, budgetKey, reservationKey(input.reservationId)];
    try {
      await store.transact(dispatchKeys, records => {
        const now = clock();
        verify(records, now);
        return { value: null, writes: claimMock(records, input.reservationId, now) };
      });
      await store.transact(dispatchKeys, records => {
        const now = clock();
        verify(records, now);
        if (!verifyMockClaim(records, input.reservationId, now)) reject(409, 'conflict');
        return { value: null };
      });
      if (clock() >= input.deadline) reject(409, 'conflict');
    } catch (error) {
      await settleAi(store, input.reservationId, 'not-dispatched');
      await finish('cancelled', 'eligibility');
      throw error;
    }
    const invokedAt = clock();
    const outcome = await runMock(input, lines, signal => provider.generateShared(input, signal));
    try {
      await settleAi(store, input.reservationId, outcome.usage, invokedAt);
    } catch (error) {
      await finish('failed', 'settlement');
      throw error;
    }
    if (!outcome.result) {
      try {
        await store.transact(keys, records => {
          verify(records, clock());
          return { value: null };
        });
      } catch (error) {
        await finish('cancelled', 'eligibility');
        throw error;
      }
      await finish(outcome.status === 'revoked' ? 'cancelled' : 'failed', outcome.status);
      return { jobId, status: outcome.status === 'revoked' ? 'cancelled' : 'failed', reason: outcome.status };
    }
    const output = outcome.result;
    try {
      return await store.transact<object>(keys, records => {
        const now = clock();
        const { room } = verify(records, now);
        const state = readAi(records.get(aiKey(roomId)));
        const job = state.jobs.find(job => job.id === jobId);
        if (job?.state !== 'running') reject(409, 'conflict');
        job.state = 'complete';
        if (mode === 'periodic') {
          foldSummary(state, output, lines, startedAt, input.generation);
          // Advance only over the contiguous prefix that was either already processed or selected.
          state.captionCursor = through;
        }
        if (question) {
          const post = state.messages.find(message => message.id === jobId);
          if (!post) reject(409, 'conflict');
          post.answer = publicOutput(output);
          post.version++;
        }
        return { value: { jobId, status: 'complete', ...(support ? { answer: publicOutput(output) } : {}) },
          writes: support ? { [aiKey(roomId)]: state } : sharedWrite(room, state) };
      });
    } catch (error) {
      await finish('cancelled', 'publication');
      throw error;
    }
  }

  return { read, edit, execute,
    runPeriodic: (roomId: string, owner?: RequestIdentity) => execute(roomId, owner, 'periodic') };
}
