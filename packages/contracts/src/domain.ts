import { z } from 'zod';

export const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const instant = z.iso.datetime().refine(value => Number.isFinite(Date.parse(value)));
export const positive = z.int().positive();
export const nonnegative = z.int().nonnegative();
export const text = (maxBytes: number) => z.string().min(1).max(maxBytes)
  .refine(value => value.trim().length > 0 && new TextEncoder().encode(value).length <= maxBytes);
export const meetingState = z.enum(['prepared', 'active', 'paused', 'ended', 'quarantined']);
export const role = z.enum(['host', 'participant', 'operator']);
export const permission = z.enum(['room:manage', 'shared:read', 'shared:write', 'private:self', 'capture:write', 'budget:manage']);
export const consent = z.strictObject({ version: positive, state: z.enum(['pending', 'accepted', 'revoked']), changedAt: instant });
export const generation = positive;
const roomScope = { roomId: id, policyEpoch: nonnegative, expiresAt: instant };

export const host = z.strictObject({ id, issuer: text(256), subject: text(256), enabled: z.boolean() });
export const participant = z.strictObject({
  ...roomScope, id, displayName: text(256), role: z.enum(['host', 'participant']),
  approval: z.enum(['waiting', 'approved', 'revoked']), consent
});
export const meeting = z.strictObject({
  ...roomScope, ownerId: id, title: text(512), state: meetingState, version: positive,
  consentVersion: positive, endedAt: instant.nullable(), sharedCursor: nonnegative
});
export const participantSession = z.strictObject({
  ...roomScope, participantId: id, deviceId: id, scopes: z.array(permission).max(6),
  version: positive, idleExpiresAt: instant
});
export const captureSession = z.strictObject({
  ...roomScope, sessionId: id, generation, consentVersion: positive, holderId: id,
  leaseUntil: instant, highestSeq: nonnegative, state: z.enum(['active', 'revoked'])
});

export const sourceRef = z.strictObject({
  sourceId: id, revision: positive,
  span: z.strictObject({ start: nonnegative, end: positive }).refine(span => span.start < span.end)
});
const refs = z.array(sourceRef).max(100);
const content = { ...roomScope, id, version: positive, title: text(512), sourceRefs: refs };
export const topic = z.strictObject({ ...content, intervals: z.array(z.strictObject({
  from: instant, to: instant
}).refine(interval => Date.parse(interval.from) <= Date.parse(interval.to))).max(100) });
export const timeline = z.strictObject({ ...content, topicId: id, summary: text(4096), observedAt: instant });
export const agenda = z.strictObject({
  ...content, status: z.enum(['pending', 'discussing', 'discussed', 'confirmed']),
  humanConfirmed: z.boolean()
});
export const decision = z.strictObject({ ...content, humanConfirmed: z.boolean() });
export const unresolvedIssue = z.strictObject({ ...content, reason: text(4096).nullable(), resolved: z.boolean() });
export const task = z.strictObject({ ...content, assigneeId: id.nullable(), dueAt: instant.nullable(), humanConfirmed: z.boolean() });
export const sharedChat = z.strictObject({
  ...roomScope, scope: z.literal('shared'), id, authorId: id, text: text(4096), version: positive, sourceRefs: refs
});
export const privateChat = z.strictObject({
  ...roomScope, scope: z.literal('private'), ownerId: id, question: text(4096), answer: text(4096), sourceRefs: refs
});
export const minutes = z.strictObject({
  ...roomScope, version: positive, state: z.enum(['draft', 'confirmed']),
  editorId: id.nullable(), sections: z.array(z.strictObject({ title: text(512), text: text(4096), sourceRefs: refs })).max(30)
});

export const moneyMicroyen = nonnegative;
export const jstMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const reservation = z.strictObject({
  id, month: jstMonth, rateVersion: id, maximum: moneyMicroyen,
  status: z.enum(['reserved', 'settled', 'pending', 'released']), actual: moneyMicroyen.nullable()
}).refine(value => value.status === 'settled' ? value.actual !== null : value.actual === null);
export const usage = z.strictObject({
  month: jstMonth, inputTokens: nonnegative, outputTokens: nonnegative, actual: moneyMicroyen, reserved: moneyMicroyen
});
export const retention = z.strictObject({
  roomId: id, expiresAt: instant, inviteExpiresAt: instant, revokedEpoch: nonnegative,
  deletion: z.enum(['scheduled', 'in-progress', 'verified', 'quarantined']), attempts: nonnegative
});
export const errorCode = z.enum(['invalid-input', 'unauthenticated', 'forbidden', 'not-found',
  'conflict', 'expired', 'limit', 'unavailable']);
export const errorResponse = z.strictObject({ error: errorCode });

export type Meeting = z.infer<typeof meeting>;
export type Participant = z.infer<typeof participant>;
export type Host = z.infer<typeof host>;
export type Consent = z.infer<typeof consent>;
export type MeetingState = z.infer<typeof meetingState>;
export type ParticipantSession = z.infer<typeof participantSession>;
export type CaptureSession = z.infer<typeof captureSession>;
export type Timeline = z.infer<typeof timeline>;
export type Topic = z.infer<typeof topic>;
export type Agenda = z.infer<typeof agenda>;
export type Decision = z.infer<typeof decision>;
export type UnresolvedIssue = z.infer<typeof unresolvedIssue>;
export type Task = z.infer<typeof task>;
export type SharedChat = z.infer<typeof sharedChat>;
export type PrivateChat = z.infer<typeof privateChat>;
export type Minutes = z.infer<typeof minutes>;
export type Reservation = z.infer<typeof reservation>;
export type Usage = z.infer<typeof usage>;
export type Retention = z.infer<typeof retention>;
export type ErrorCode = z.infer<typeof errorCode>;
export type Permission = z.infer<typeof permission>;
export type Role = z.infer<typeof role>;
export type Generation = z.infer<typeof generation>;
export type SourceRef = z.infer<typeof sourceRef>;

export type Clock = () => number;
export const beforeDeadline = (deadline: unknown, clock: Clock) => {
  const parsed = instant.safeParse(deadline);
  const now = clock();
  return parsed.success && Number.isFinite(now) && now < Date.parse(parsed.data);
};
export function billingMonth(clock: Clock) {
  return new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Tokyo' })
    .format(new Date(clock()));
}
