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
