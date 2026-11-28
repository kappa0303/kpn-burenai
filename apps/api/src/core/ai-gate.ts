import { billingMonth, meetingAiResult, mockUsageReceipt } from '@kpn/contracts';
import type { BudgetFeature, MeetingPrivateRequest, MeetingSharedRequest } from '@kpn/contracts';
import { evidenceKey, evidenceMatches } from './ai-context';
import type { CaptionLine } from './ai-context';
import { budgetKey, budgetRateVersion, mockMaximum, reservationKey, reserveBudget, settleMock } from './budget';
import type { MockUsage } from './budget';
import type { RequestIdentity } from './models';
import { caller, currentRoom, roomKeys, sessionKey } from './rooms';
import { reject } from './security';
import type { Store, TransactionReads } from './store';

export const aiTimeout = 8000;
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

export async function reserveAi(records: ReadonlyMap<string, unknown>, reads: TransactionReads, now: number,
  reservationId: string, feature: BudgetFeature, expires: number) {
  const purpose = feature === 'minutes' ? 'minutes' : 'support';
  return (await reserveBudget(records, reads, billingMonth(() => now), {
    id: reservationId, maximum: mockMaximum, purpose, rateVersion: budgetRateVersion(records)
  }, feature, 'mock', expires)).writes;
}

export async function settleAi(store: Store, reservationId: string, result: MockUsage, invokedAt?: number) {
  await store.transact([budgetKey, reservationKey(reservationId)], (records, reads) => settleMock(records, reads, reservationId, result, invokedAt));
}

export function requestKeys(roomId: string, actor: RequestIdentity) {
  return [...roomKeys(roomId), sessionKey(actor.credential)];
}

export function checkVersion(current: ReturnType<typeof eligible>, input: MeetingPrivateRequest | MeetingSharedRequest,
  now: number, allowCaptionChanges = false) {
  active(current, now);
  const cursorChanged = current.room.cursor !== input.dataVersion;
  const changes = allowCaptionChanges && cursorChanged ? current.room.changes.filter(change => change.cursor > input.dataVersion) : [];
  const captionsOnly = changes[0]?.cursor === input.dataVersion + 1 &&
    changes.at(-1)?.cursor === current.room.cursor && changes.every(change => change.kind === 'caption');
  if (current.room.generation !== input.generation || current.room.consentVersion !== input.consentVersion ||
      (cursorChanged && !captionsOnly) || now >= input.deadline) reject(409, 'conflict');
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
  const envelope = raw && typeof raw === 'object' && 'usageReceipt' in raw ? mockUsageReceipt.safeParse(raw.usageReceipt) : undefined;
  const receipt = envelope?.success && envelope.data.reservationId === input.reservationId &&
    envelope.data.rateVersion === input.rateVersion ? envelope.data : undefined;
  const parsed = meetingAiResult.safeParse(raw);
  if (!parsed.success) return { usage: receipt ?? 'unknown' as const, result: null, status: 'invalid-output' as const };
  const output = parsed.data;
  const unbound = output.status === 'ok' && (output.requestId !== input.requestId || output.scope !== input.scope);
  const inconsistent = !!envelope && (!receipt || output.usage !== receipt.input + receipt.output);
  const usage = receipt ?? (unbound || inconsistent ? 'unknown' as const : output.usage ?? 'unknown');
  if (output.status !== 'ok') return { usage, result: null, status: output.status };
  const byKey = new Map(lines.map(line => [evidenceKey(line.ref), line]));
  if (unbound || inconsistent ||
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
  requestId: string, reservationId: string, lines: CaptionLine[], hasGaps: boolean, rateVersion: string, inputBytes = 24000) {
  return { roomId, deadline, requestId, reservationId, rateVersion, generation: room.generation, consentVersion: room.consentVersion,
    policyVersion: 1 as const, dataVersion: room.cursor, hasGaps,
    limits: { inputBytes, outputBytes: 12000 }, context: lines.map(({ ref, text }) => ({ ref, text })) };
}
