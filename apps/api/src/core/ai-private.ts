import { billingMonth, meetingPrivateRequest, privateQuestionInput } from '@kpn/contracts';
import type { Clock, MeetingPrivateProvider } from '@kpn/contracts';
import { meetingPrivateMock } from '@kpn/ai-mock';
import { gaps, searchableContext, selectContext } from './ai-context';
import { active, checkVersion, eligible, requestBase, requestKeys, reserveAi, runMock, settleAi } from './ai-gate';
import { publicOutput } from './ai-state';
import { aiBudgetPolicy, budgetKey, budgetRateVersion, budgetSummary, claimMock, reservationKey, verifyMockClaim } from './budget';
import type { RequestIdentity } from './models';
import { schema } from './rooms';
import { digest, reject } from './security';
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
      const keys = requestKeys(roomId, actor);
      const { lines, input } = await store.transact([...keys, budgetKey], async (records, reads) => {
        const started = clock();
        const { room, ledger, person } = active(eligible(records, roomId, actor, started, true), started);
        const policy = aiBudgetPolicy(await budgetSummary(records, reads, billingMonth(() => started)));
        const reservationId = digest(JSON.stringify(['private-budget', roomId, person.id, requestId]));
        const maximum = Math.min(4, policy.maxPerMinute);
        const quota = quotas.get(key);
        if (quota?.seen.has(requestId)) reject(409, 'conflict');
        if (quota && quota.seen.size >= maximum) reject(429, 'limit');
        const questionBytes = Buffer.byteLength(JSON.stringify(question));
        const lines = selectContext(await searchableContext(room, reads, question), Math.min(12000, 22000 - questionBytes), question);
        const input = schema(meetingPrivateRequest, { ...requestBase(roomId, room, Math.min(ledger.expires, started + 15000),
          requestId, reservationId, lines, (await gaps(room, reads)).length > 0, budgetRateVersion(records)), scope: 'private', purpose: 'private-chat', question });
        if (Buffer.byteLength(JSON.stringify(input)) > input.limits.inputBytes) reject(413, 'limit');
        return { value: { lines, input },
          writes: await reserveAi(new Map([...records, ...await reads.get([reservationKey(reservationId)])]), reads, clock(),
            reservationId, 'private-chat', input.deadline) };
      });
      const quota = quotas.get(key) ?? { until: now + 60_000, seen: new Set<string>() };
      quota.seen.add(requestId);
      quotas.set(key, quota);
      const dispatchKeys = [...keys, budgetKey, reservationKey(input.reservationId)];
      try {
        await store.transact(dispatchKeys, records => {
          const now = clock();
          checkVersion(eligible(records, roomId, actor, now, true), input, now);
          return { value: null, writes: claimMock(records, input.reservationId, now) };
        });
        await store.transact(dispatchKeys, records => {
          const now = clock();
          checkVersion(eligible(records, roomId, actor, now, true), input, now);
          if (!verifyMockClaim(records, input.reservationId, now)) reject(409, 'conflict');
          return { value: null };
        });
        if (clock() >= input.deadline) reject(409, 'conflict');
      } catch (error) {
        await settleAi(store, input.reservationId, 'not-dispatched');
        throw error;
      }
      const invokedAt = clock();
      const revalidate = async () => {
        await store.transact(keys, records => {
          const now = clock();
          checkVersion(eligible(records, roomId, actor, now, true), input, now);
          return { value: null };
        });
      };
      const outcome = await runMock(input, lines, signal => provider.generatePrivate(input, signal, revalidate));
      await settleAi(store, input.reservationId, outcome.usage, invokedAt);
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
