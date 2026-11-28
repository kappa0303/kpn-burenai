import { billingMonth, meetingAiResult } from '@kpn/contracts';
import type { Clock, MeetingPrivateRequest, MeetingSharedRequest } from '@kpn/contracts';
import { evidenceKey, evidenceMatches } from './ai-context';
import type { CaptionLine } from './ai-context';
import { budgetKey, updateBudget } from './lifecycle';
import type { Budget } from './lifecycle';
import type { RequestIdentity } from './models';
import { caller, currentRoom, roomKeys, sessionKey } from './rooms';
import { Refused, reject } from './security';
import type { Store } from './store';

export const aiTimeout = 8000;
export const mockMaximum = 250_000;
export const readBudget = (records: ReadonlyMap<string, unknown>) =>
  (records.get(budgetKey) as Budget | undefined) ?? { reservations: [] };

export function eligible(records: ReadonlyMap<string, unknown>, roomId: string,
  actor: RequestIdentity, now: number, mutation: boolean) {
  const { room, ledger } = currentRoom(records, roomId, now);
  const person = caller(records, room, actor, now, mutation);
  if (person.member && person.member.status !== 'approved') reject(403, 'forbidden');
  return { room, ledger, person };
}

export function active(eligibility: ReturnType<typeof eligible>, now: number) {
  const { room } = eligibility;
  if (room.state !== 'active' || room.explainedVersion !== room.consentVersion ||
      room.hostConsent !== room.consentVersion || room.members.some(member =>
        member.status === 'approved' && (member.consent !== room.consentVersion || member.expires <= now))) {
    reject(403, 'forbidden');
  }
  return eligibility;
}

export function reserveAi(budget: Budget, now: number, reservationId: string,
  purpose: 'support' | 'minutes', feature: string) {
  try {
    return updateBudget(budget, billingMonth(() => now), {
      id: reservationId, maximum: mockMaximum, purpose, rateVersion: `mock-p3-${feature}`
    }).writes;
  } catch (error) {
    if (error instanceof Refused && error.status === 429) reject(429, 'budget');
    throw error;
  }
}

export async function settleAi(store: Store, clock: Clock, reservationId: string,
  result: number | 'unknown' | 'not-dispatched') {
  await store.transact<object>([budgetKey], records => updateBudget(readBudget(records), billingMonth(clock), null, {
    id: reservationId, outcome: typeof result === 'number' ? 'known' : result,
    actual: typeof result === 'number' ? result : null
  }));
}

export function requestKeys(roomId: string, actor: RequestIdentity) {
  return [...roomKeys(roomId), sessionKey(actor.credential)];
}

export function checkVersion(current: ReturnType<typeof eligible>, input: MeetingPrivateRequest | MeetingSharedRequest,
  now: number) {
  active(current, now);
  if (current.room.generation !== input.generation || current.room.consentVersion !== input.consentVersion ||
      current.room.cursor !== input.dataVersion || now >= input.deadline) reject(409, 'conflict');
}

export async function runMock(input: MeetingPrivateRequest | MeetingSharedRequest, lines: CaptionLine[],
  generate: (signal: AbortSignal) => Promise<unknown>) {
  if (Buffer.byteLength(JSON.stringify(input)) > input.limits.inputBytes) reject(413, 'limit');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let raw: unknown;
  try {
    raw = await Promise.race([generate(controller.signal), new Promise(resolve => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ status: 'timeout', usage: null });
      }, aiTimeout);
    })]);
  } catch {
    raw = null;
  } finally {
    clearTimeout(timer);
  }
  const parsed = meetingAiResult.safeParse(raw);
  if (!parsed.success) return { usage: 'unknown' as const, result: null, status: 'invalid-output' as const };
  const output = parsed.data;
  const usage: number | 'unknown' = output.usage !== null && output.usage <= mockMaximum ? output.usage : 'unknown';
  if (output.status !== 'ok') return { usage: output.status === 'timeout' ? 'unknown' as const : usage,
    result: null, status: output.status };
  const byKey = new Map(lines.map(line => [evidenceKey(line.ref), line]));
  if (output.scope !== input.scope || output.requestId !== input.requestId ||
      Buffer.byteLength(JSON.stringify(output)) > input.limits.outputBytes ||
      (output.topic && !['summary', 'timeline', 'agenda'].includes(input.purpose)) ||
      [...output.items.flatMap(item => item.refs), ...(output.topic?.refs ?? [])]
        .some(ref => !evidenceMatches(byKey.get(evidenceKey(ref)), ref)) ||
      output.items.some(item => item.kind !== 'proposal' && !item.refs.some(ref =>
        byKey.get(evidenceKey(ref))?.text.slice(ref.span.start, ref.span.end) === item.text)) ||
      (output.topic && !output.topic.refs.some(ref =>
        byKey.get(evidenceKey(ref))?.text.slice(ref.span.start, ref.span.end).startsWith(output.topic!.summary)))) {
    return { usage, result: null, status: 'invalid-output' as const };
  }
  const status = output.usage !== null && output.usage > mockMaximum ? 'invalid-output' : 'ok';
  return { usage, status, result: status === 'ok' ? output : null };
}

export function requestBase(roomId: string, room: ReturnType<typeof eligible>['room'], deadline: number,
  requestId: string, reservationId: string, lines: CaptionLine[], hasGaps: boolean, inputBytes = 24000) {
  return { roomId, deadline, requestId, reservationId, generation: room.generation, consentVersion: room.consentVersion,
    policyVersion: 1 as const, dataVersion: room.cursor, hasGaps,
    limits: { inputBytes, outputBytes: 12000 }, context: lines.map(({ ref, text }) => ({ ref, text })) };
}
