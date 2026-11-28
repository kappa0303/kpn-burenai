import { meetingPrivateRequest, privateQuestionInput } from '@kpn/contracts';
import type { Clock, MeetingPrivateProvider } from '@kpn/contracts';
import { meetingPrivateMock } from '@kpn/ai-mock';
import { gaps, searchableContext, selectContext } from './ai-context';
import { active, checkVersion, eligible, readBudget, requestBase, requestKeys, reserveAi, runMock, settleAi } from './ai-gate';
import { publicOutput } from './ai-state';
import { aiBudgetPolicy, budgetKey } from './lifecycle';
import type { RequestIdentity } from './models';
import { schema } from './rooms';
import { digest, reject, token } from './security';
import type { Store } from './store';

export function privateMeetingAi(store: Store, clock: Clock, provider: MeetingPrivateProvider = meetingPrivateMock()) {
  const inFlight = new Set<string>();
  const quotas = new Map<string, { until: number; seen: Set<string> }>();
  return async (roomId: string, actor: RequestIdentity, raw: unknown) => {
    const { requestId, question } = schema(privateQuestionInput, raw);
    const key = digest(roomId + ':' + actor.credential);
    const now = clock();
    for (const [other, quota] of quotas) if (quota.until <= now) quotas.delete(other);
    if (inFlight.has(key) || quotas.size >= 512 && !quotas.has(key)) reject(429, 'limit');
    inFlight.add(key);
    try {
      const reservationId = token();
      const keys = requestKeys(roomId, actor);
      const { lines, input } = await store.transact([...keys, budgetKey], async (records, reads) => {
        const started = clock();
        const { room, ledger } = active(eligible(records, roomId, actor, started, true), started);
        const budget = readBudget(records);
        const policy = aiBudgetPolicy(budget, started);
        const maximum = Math.min(4, policy.maxPerMinute);
        const quota = quotas.get(key);
        if (quota?.seen.has(requestId)) reject(409, 'conflict');
        if (quota && quota.seen.size >= maximum) reject(429, 'limit');
        const questionBytes = Buffer.byteLength(JSON.stringify(question));
        const lines = selectContext(await searchableContext(room, reads, question), Math.min(12000, 22000 - questionBytes), question);
        const input = schema(meetingPrivateRequest, { ...requestBase(roomId, room, Math.min(ledger.expires, started + 15000),
          requestId, reservationId, lines, (await gaps(room, reads)).length > 0), scope: 'private', purpose: 'private-chat', question });
        if (Buffer.byteLength(JSON.stringify(input)) > input.limits.inputBytes) reject(413, 'limit');
        return { value: { lines, input },
          writes: reserveAi(budget, started, reservationId, 'support', 'private-chat') };
      });
      const quota = quotas.get(key) ?? { until: now + 60_000, seen: new Set<string>() };
      quota.seen.add(requestId);
      quotas.set(key, quota);
      try {
        await store.transact(keys, records => {
          checkVersion(eligible(records, roomId, actor, clock(), true), input, clock());
          return { value: null };
        });
      } catch (error) {
        await settleAi(store, clock, reservationId, 'not-dispatched');
        throw error;
      }
      const outcome = await runMock(input, lines, signal => provider.generatePrivate(input, signal));
      await settleAi(store, clock, reservationId, outcome.usage);
      return store.transact(keys, records => {
        checkVersion(eligible(records, roomId, actor, clock(), true), input, clock());
        if (!outcome.result) reject(outcome.status === 'rate-limited' ? 429 : 503,
          outcome.status === 'rate-limited' ? 'limit' : 'unavailable');
        return { value: publicOutput(outcome.result) };
      });
    } finally {
      inFlight.delete(key);
    }
  };
}
