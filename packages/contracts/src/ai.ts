import { z } from 'zod';
import { id, nonnegative, positive, sourceRef, text } from './domain';

export const supportPurpose = z.enum(['recap', 'gaps', 'unresolved', 'perspective', 'ideas',
  'next-topic', 'contradictions', 'decisions', 'tasks', 'wrap-up']);

const sharedPurpose = z.enum(['summary', 'timeline', 'agenda', 'shared-chat', 'minutes', ...supportPurpose.options]);
const contextItem = z.strictObject({
  scope: z.literal('shared'), kind: z.enum(['caption', 'agenda', 'shared-message']),
  source: sourceRef, text: text(4096)
});
const common = {
  requestId: id, context: z.array(contextItem).max(64),
  limits: z.strictObject({ inputTokens: positive.max(6000), outputTokens: positive.max(1000) })
};

const sharedAnalysis = z.strictObject({
  ...common, scope: z.literal('shared'), purpose: sharedPurpose.exclude(['shared-chat'])
});
const sharedQuestion = z.strictObject({
  ...common, scope: z.literal('shared'), purpose: z.literal('shared-chat'), sharedMessage: text(4096)
});
export const sharedAiRequest = z.union([sharedAnalysis, sharedQuestion]);
export const privateAiRequest = z.strictObject({
  ...common, scope: z.literal('private'), purpose: z.literal('private-chat'), question: text(4096)
});

const response = {
  requestId: id,
  status: z.enum(['ok', 'invalid-output', 'timeout', 'rate-limited', 'invalid-input']),
  structured: z.strictObject({
    classification: z.literal('synthetic'), text: text(4096), sourceRefs: z.array(sourceRef).max(64)
  }).nullable(),
  usage: z.strictObject({ inputTokens: nonnegative, outputTokens: nonnegative })
};
export const sharedAiResponse = z.strictObject({ ...response, scope: z.literal('shared') })
  .refine(value => (value.status === 'ok') === (value.structured !== null));
export const privateAiResponse = z.strictObject({ ...response, scope: z.literal('private') })
  .refine(value => (value.status === 'ok') === (value.structured !== null));
export type SharedAiRequest = z.infer<typeof sharedAiRequest>;
export type PrivateAiRequest = z.infer<typeof privateAiRequest>;
export type SharedAiResponse = z.infer<typeof sharedAiResponse>;
export type PrivateAiResponse = z.infer<typeof privateAiResponse>;
export interface SharedAiProvider { generateShared(request: SharedAiRequest): Promise<SharedAiResponse> }
export interface PrivateAiProvider { generatePrivate(request: PrivateAiRequest): Promise<PrivateAiResponse> }

// Phase 3. The foundation schemas above remain available to Phase 0 callers.
export const meetingEvidence = z.strictObject({
  roomId: id, sessionId: id, eventId: id, revision: positive, seq: positive,
  span: z.strictObject({ start: nonnegative, end: positive }).refine(s => s.start < s.end)
});
export type MeetingEvidence = z.infer<typeof meetingEvidence>;
const evidence = z.array(meetingEvidence).max(6);
export const candidateKind = z.enum(['observation', 'issue', 'decision', 'deferred', 'task',
  'proposal', 'agenda', 'split', 'merge']);
export const meetingCandidate = z.strictObject({
  kind: candidateKind, text: text(740), refs: evidence, assigneeId: z.null(), dueAt: z.null(),
  suggestedAgendaStatus: z.enum(['pending', 'discussing', 'discussed', 'confirmed']).nullable()
}).refine(item => (item.refs.length > 0 || item.kind === 'proposal') &&
  (item.kind === 'agenda') === (item.suggestedAgendaStatus !== null));

export const mockUsageReceipt = z.strictObject({
  reservationId: id, rateVersion: id, reference: id, input: nonnegative, output: nonnegative
}).refine(value => Number.isSafeInteger(value.input + value.output));
export type MockUsageReceipt = z.infer<typeof mockUsageReceipt>;

const meetingInput = {
  roomId: id, requestId: id, reservationId: id, rateVersion: id.optional(), consentVersion: positive, policyVersion: z.literal(1),
  generation: positive, dataVersion: nonnegative, deadline: positive,
  limits: z.strictObject({ inputBytes: positive.max(24000), outputBytes: positive.max(12000) }),
  hasGaps: z.boolean(),
  context: z.array(z.strictObject({ ref: meetingEvidence, text: text(4096) })).max(64)
};
export const meetingSharedRequest = z.discriminatedUnion('purpose', [
  z.strictObject({ ...meetingInput, scope: z.literal('shared'), purpose: sharedPurpose.exclude(['shared-chat']),
    currentTopic: text(240).nullable(), agendaTitles: z.array(text(240)).max(24) }),
  z.strictObject({ ...meetingInput, scope: z.literal('shared'), purpose: z.literal('shared-chat'),
    question: text(4096), history: z.array(z.strictObject({ id, text: text(4096) })).max(4) })
]);
export const meetingPrivateRequest = z.strictObject({
  ...meetingInput, scope: z.literal('private'), purpose: z.literal('private-chat'), question: text(4096)
});
export const meetingAiResult = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ok'), scope: z.enum(['private', 'shared']), requestId: id,
    usage: nonnegative.nullable(), usageReceipt: mockUsageReceipt.optional(), certainty: z.enum(['limited', 'insufficient']),
    topic: z.strictObject({ title: text(240), summary: text(740), refs: evidence.min(1) }).nullable(),
    items: z.array(meetingCandidate).max(12)
  }),
  z.strictObject({
    status: z.enum(['refused', 'rate-limited', 'timeout', 'revoked']), usage: nonnegative.nullable(), usageReceipt: mockUsageReceipt.optional()
  })
]);
export type MeetingSharedRequest = z.infer<typeof meetingSharedRequest>;
export type MeetingPrivateRequest = z.infer<typeof meetingPrivateRequest>;
export type MeetingAiResult = z.infer<typeof meetingAiResult>;
export type MeetingCandidate = z.infer<typeof meetingCandidate>;
export interface MeetingSharedProvider {
  readonly kind?: 'real' | 'mock';
  generateShared(input: MeetingSharedRequest, signal: AbortSignal, revalidate?: () => Promise<void>): Promise<unknown>;
}
export interface MeetingPrivateProvider {
  generatePrivate(input: MeetingPrivateRequest, signal: AbortSignal, revalidate?: () => Promise<void>): Promise<unknown>;
}

export const privateQuestionInput = z.strictObject({ requestId: id, question: text(4096) });
export const sharedQuestionInput = z.strictObject({ requestId: id, text: text(4096) });
export const meetingSupportInput = z.strictObject({ requestId: id, function: supportPurpose });
export const explicitShareInput = z.strictObject({ opId: id, selectedText: text(4096), confirmation: z.literal('all-participants') });
export const meetingAgendaInput = z.strictObject({ opId: id, expectedVersion: nonnegative, agendaId: id.optional(),
  title: text(240), status: z.enum(['pending', 'discussing', 'discussed', 'confirmed']),
  topicIds: z.array(id).max(8), conclusion: text(740).nullable(), refs: z.array(meetingEvidence).max(6) })
  .refine(value => value.status === 'confirmed' ? value.conclusion !== null : value.conclusion === null);

export type PrivateQuestionInput = z.infer<typeof privateQuestionInput>;
export type SharedQuestionInput = z.infer<typeof sharedQuestionInput>;
export type MeetingSupportInput = z.infer<typeof meetingSupportInput>;
export type ExplicitShareInput = z.infer<typeof explicitShareInput>;
export type MeetingAgendaInput = z.infer<typeof meetingAgendaInput>;
export type MeetingAnswer = Omit<Extract<MeetingAiResult, { status: 'ok' }>, 'usage' | 'usageReceipt'>;
export type PrivateMeetingAnswer = MeetingAnswer & { scope: 'private'; topic: null };
export type SharedMeetingAnswer = MeetingAnswer & { scope: 'shared' };
