import { z } from 'zod';
import { captionBatch, id, positive } from '@kpn/contracts';
import type { CaptionAck, Clock } from '@kpn/contracts';
import { headKey, orderKey, receiptKey, receive, sequenceKey } from './caption-storage';
import type { CaptionHead, Receipt, RevisionOrder, Sequence } from './caption-storage';
import { maxTransactionWrites } from './store';
import type { Store } from './store';
import type { Capture, Room } from './models';
import { checkProof, digest, equal, proofInput, reject, token } from './security';
import { currentRoom, notify, roomKey, roomKeys, schema } from './rooms';

const credentialShape = z.string().regex(/^[a-f0-9]{32}$|^[A-Za-z0-9_-]{32}$/);
const proofShape = z.strictObject({
  timestamp: z.int().nonnegative(), nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/)
});
export type Proof = z.output<typeof proofShape>;
export const leaseDuration = 20_000;
export const grantDuration = 120_000;
const proofWindow = 15_000;

function eligible(room: Room, generation: number, now: number) {
  return room.state === 'active' && room.generation === generation &&
    room.hostConsent === room.consentVersion && room.explainedVersion === room.consentVersion &&
    room.capturer !== null && room.members.every(member =>
      member.status !== 'approved' || member.consent === room.consentVersion && now < member.expires);
}

function verifySigned(key: string, credential: string, path: string, raw: string, supplied: unknown, now: number) {
  const proof = schema(proofShape, supplied);
  if (Math.abs(now - proof.timestamp) > proofWindow) reject(403, 'forbidden');
  checkProof(key, proof.signature, proofInput(path, credential, raw, proof.timestamp, proof.nonce));
  return { hash: digest(proof.nonce), expires: proof.timestamp + proofWindow };
}

export function captionService(store: Store, clock: Clock) {
  async function submit(roomId: string, action: 'claim' | 'lease' | 'rotate' | 'batch', grant: string, proof: unknown, raw: string) {
    schema(credentialShape, grant);
    if (Buffer.byteLength(raw) > 65_536) reject(413, 'limit');
    let body: unknown;
    try { body = JSON.parse(raw); } catch { reject(400, 'invalid-input'); }
    const path = `/api/capture/${roomId}/${action}`;
    const sessionInput = z.strictObject({ sessionId: id, generation: positive });
    const claim = action === 'claim' ? schema(z.strictObject({ generation: positive }), body) : null;
    const batch = action === 'batch' ? schema(captionBatch.safeExtend({ sessionId: id }), body) : null;
    const lease = action === 'lease' || action === 'rotate' ? schema(sessionInput, body) : null;
    const grantHash = digest(grant);
    return store.transact<object>(roomKeys(roomId), async (records, reads) => {
      const now = clock();
      const { room } = currentRoom(records, roomId, now);
      const writes: Record<string, object> = { [roomKey(roomId)]: room };
      if (claim) {
        const pair = room.pair;
        if (!pair || !equal(grantHash, pair.hash) || now >= pair.expires || !eligible(room, claim.generation, now) ||
            room.captures.some(item => item.generation === claim.generation)) reject(403, 'forbidden');
        if (room.captures.length >= 32) reject(429, 'limit');
        verifySigned(pair.key, grant, path, raw, proof, now);
        const credential = token();
        const capture: Capture = {
          id: token(), generation: claim.generation, key: pair.key, credential: digest(credential),
          expires: now + grantDuration, lease: now + leaseDuration, nonces: []
        };
        room.pair = null;
        room.captures.push(capture);
        notify(room);
        return { value: { credential, sessionId: capture.id, generation: capture.generation,
          leaseUntil: capture.lease, expiresAt: capture.expires, consentVersion: room.consentVersion }, writes };
      }
      const context = (batch ?? lease)!;
      const capture = room.captures.find(item => item.id === context.sessionId && item.generation === context.generation);
      if (!capture || !equal(capture.credential, grantHash)) reject(403, 'forbidden');
      if (now >= capture.expires) reject(410, 'expired');
      const nonce = verifySigned(capture.key, grant, path, raw, proof, now);
      capture.nonces = capture.nonces.filter(item => item.expires >= now);
      if (capture.nonces.some(item => equal(item.hash, nonce.hash))) reject(409, 'conflict');
      if (capture.nonces.length >= 160) reject(429, 'limit');
      capture.nonces.push(nonce);
      let active = eligible(room, context.generation, now) && now < capture.lease;
      if (!batch) {
        if (!active) reject(403, 'forbidden');
        if (action === 'rotate') {
          const credential = token();
          capture.credential = digest(credential);
          capture.expires = now + grantDuration;
          capture.lease = now + leaseDuration;
          return { value: { credential, leaseUntil: capture.lease, expiresAt: capture.expires }, writes };
        }
        capture.lease = Math.min(now + leaseDuration, capture.expires);
        return { value: { leaseUntil: capture.lease, expiresAt: capture.expires }, writes };
      }
      if (batch.events.some(event => event.meetingId !== roomId || event.sessionId !== capture.id)) reject(403, 'forbidden');
      const sequencePath = sequenceKey(roomId, capture.id);
      const targets = new Set([sequencePath]);
      for (const event of batch.events) {
        targets.add(receiptKey(roomId, capture.id, event.seq));
        targets.add(headKey(roomId, capture.id, event.eventId));
      }
      const values = await reads.get([...targets]);
      const repeated = new Set<string>();
      const orders = await reads.get([...new Set(batch.events.flatMap(event => {
        const head = headKey(roomId, capture.id, event.eventId);
        const needed = repeated.has(head) || values.get(head) && !values.get(receiptKey(roomId, capture.id, event.seq));
        repeated.add(head);
        return needed ? [orderKey(head)] : [];
      }))]);
      const checkedAt = clock();
      currentRoom(records, roomId, checkedAt);
      if (checkedAt >= capture.expires) reject(410, 'expired');
      verifySigned(capture.key, grant, path, raw, proof, checkedAt);
      active = eligible(room, context.generation, checkedAt) && checkedAt < capture.lease;
      const sequence = (values.get(sequencePath) as Sequence | undefined) ?? { highest: 0, missing: [] };
      const acks: CaptionAck[] = [];
      let accepted = 0;
      for (const event of batch.events) {
        const hash = digest(JSON.stringify(event));
        const receiptPath = receiptKey(roomId, capture.id, event.seq);
        const prior = (writes[receiptPath] ?? values.get(receiptPath)) as Receipt | undefined;
        if (prior?.hash === hash) {
          acks.push({ ...prior.ack, status: 'duplicate' });
          continue;
        }
        if (!active) reject(403, 'forbidden');
        const eventPath = headKey(roomId, capture.id, event.eventId);
        const observed = (writes[eventPath] ?? values.get(eventPath)) as CaptionHead | undefined;
        const orderPath = orderKey(eventPath);
        const savedOrder = (writes[orderPath] ?? orders.get(orderPath)) as RevisionOrder | undefined;
        const order = savedOrder?.entries ?? (observed ? [[observed.latest.revision, observed.latest.seq]] : []);
        if (prior || observed && (event.firstSeenAt !== observed.latest.firstSeenAt || order.some(([revision, seq]) =>
          revision === event.revision || (seq > event.seq) !== (revision > event.revision)))) reject(409, 'conflict');
        const stale = observed && observed.latest.revision > event.revision;
        const ack: CaptionAck = {
          meetingId: roomId, sessionId: capture.id, generation: capture.generation, eventId: event.eventId,
          seq: event.seq, revision: event.revision, status: stale ? 'stale' : 'accepted'
        };
        const changeCursor = stale ? observed.changeCursor : room.cursor + 1;
        writes[receiptPath] = { hash, ack, event, ...(!stale && { changeCursor }) };
        if (order.length >= 8192) reject(429, 'limit');
        if (observed) writes[orderPath] = { entries: [...order, [event.revision, event.seq]] };
        if (!stale) writes[eventPath] = { latest: event, generation: capture.generation,
          createdCursor: observed?.createdCursor ?? changeCursor, changeCursor };
        const gapChanged = event.seq <= sequence.highest || event.seq - sequence.highest > 1;
        receive(sequence, event.seq);
        if (!stale && event.state === 'final') {
          sequence.highestFinal = Math.max(sequence.highestFinal ?? 0, event.seq);
          room.finalCaptionChanges = (room.finalCaptionChanges ?? 0) + 1;
        }
        if (!stale) {
          capture.lastCaptionAt = Math.max(capture.lastCaptionAt ?? room.activeSince ?? now, Date.parse(event.capturedAt));
          notify(room, { kind: 'caption', sessionId: capture.id, seq: event.seq });
          if (event.state === 'final' || observed || gapChanged) room.aiViewCursor = room.cursor;
        } else if (gapChanged) notify(room);
        acks.push(ack);
        accepted++;
      }
      if (accepted) writes[sequencePath] = sequence;
      if (Object.keys(writes).length > maxTransactionWrites || Buffer.byteLength(JSON.stringify(sequence)) > 350_000 ||
          Buffer.byteLength(JSON.stringify(writes)) > 3_000_000) reject(429, 'limit');
      return { value: { acks, accepted, missing: sequence.missing }, writes };
    });
  }
  return { submit };
}
