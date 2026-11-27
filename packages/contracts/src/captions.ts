import { z } from 'zod';
import { beforeDeadline, generation, id, instant, meetingState, positive, text } from './domain';
import type { Clock } from './domain';

export const captionEvent = z.strictObject({
  meetingId: id, sessionId: id, eventId: id, seq: positive, revision: positive,
  speakerDisplayName: text(4096).nullable(), attribution: z.enum(['displayed', 'unknown']),
  firstSeenAt: instant, capturedAt: instant, state: z.enum(['provisional', 'final']),
  finalReason: z.enum(['idle', 'row-removed', 'speaker-change']).nullable(), text: text(4096)
}).refine(value => (value.speakerDisplayName === null) === (value.attribution === 'unknown') &&
  (value.state === 'final') === (value.finalReason !== null) &&
  Date.parse(value.firstSeenAt) <= Date.parse(value.capturedAt));
export const captionRevision = captionEvent;
export const captionAck = z.strictObject({
  meetingId: id, sessionId: id, eventId: id, seq: positive, revision: positive, generation,
  status: z.enum(['accepted', 'duplicate', 'stale'])
});
export const captionBatch = z.strictObject({
  generation, events: z.array(captionRevision).min(1).max(300)
}).refine(batch => new TextEncoder().encode(JSON.stringify(batch)).length <= 64 * 1024);
export type CaptionEvent = z.infer<typeof captionEvent>;
export type CaptionRevision = z.infer<typeof captionRevision>;
export type CaptionAck = z.infer<typeof captionAck>;
export type CaptionBatch = z.infer<typeof captionBatch>;

export const captureContext = z.strictObject({
  meetingId: id, sessionId: id, generation, currentConsentVersion: positive, sessionConsentVersion: positive,
  state: meetingState, expiresAt: instant, leaseUntil: instant
});
type CaptureContext = z.infer<typeof captureContext>;
type Receipt = { fingerprint: string; ack: CaptionAck };

// In-memory contract reference for synthetic tests. Context is supplied by
// trusted server state in a future handler, never by the incoming envelope.
export function captionProjection(clock: Clock) {
  const sessions = new Map<string, {
    latest: Map<string, CaptionEvent>;
    receipts: Map<number, Receipt>;
    revisions: Map<string, Map<number, number>>;
  }>();
  const sessionKey = (context: CaptureContext) => JSON.stringify([context.meetingId, context.sessionId, context.generation]);

  function apply(context: CaptureContext, receivedGeneration: unknown, raw: unknown):
    { ok: true; ack: CaptionAck } | { ok: false; error: 'invalid-input' | 'forbidden' | 'expired' | 'conflict' } {
    const candidate = captionEvent.safeParse(raw);
    if (!candidate.success) return { ok: false, error: 'invalid-input' };
    const event = candidate.data;
    if (!captureContext.safeParse(context).success || context.meetingId !== event.meetingId ||
        context.sessionId !== event.sessionId || receivedGeneration !== context.generation || context.state === 'quarantined') {
      return { ok: false, error: 'forbidden' };
    }
    const now = clock();
    if (!beforeDeadline(context.expiresAt, () => now)) return { ok: false, error: 'expired' };
    const key = sessionKey(context);
    const session = sessions.get(key) ?? { latest: new Map(), receipts: new Map(), revisions: new Map() };
    const fingerprint = JSON.stringify(event);
    const previous = session.receipts.get(event.seq);
    if (previous?.fingerprint === fingerprint) return { ok: true, ack: { ...previous.ack, status: 'duplicate' } };
    if (context.state !== 'active' || context.currentConsentVersion !== context.sessionConsentVersion) {
      return { ok: false, error: 'forbidden' };
    }
    if (!beforeDeadline(context.leaseUntil, () => now)) return { ok: false, error: 'expired' };
    const byRevision = session.revisions.get(event.eventId) ?? new Map<number, number>();
    const latest = session.latest.get(event.eventId);
    if (previous || byRevision.has(event.revision) || (latest && latest.firstSeenAt !== event.firstSeenAt)) {
      return { ok: false, error: 'conflict' };
    }
    const stale = Boolean(latest && latest.revision > event.revision);
    for (const [priorRevision, priorSeq] of byRevision) {
      if ((priorSeq > event.seq) !== (priorRevision > event.revision)) return { ok: false, error: 'conflict' };
    }
    const ack: CaptionAck = {
      meetingId: event.meetingId, sessionId: event.sessionId, eventId: event.eventId, seq: event.seq,
      revision: event.revision, generation: context.generation, status: stale ? 'stale' : 'accepted'
    };
    byRevision.set(event.revision, event.seq);
    session.revisions.set(event.eventId, byRevision);
    session.receipts.set(event.seq, { fingerprint, ack });
    if (!stale) session.latest.set(event.eventId, event);
    sessions.set(key, session);
    return { ok: true, ack: { ...ack } };
  }

  return {
    apply,
    latest: (context: CaptureContext) => [...(sessions.get(sessionKey(context))?.latest.values() ?? [])]
      .map(event => ({ ...event }))
  };
}
