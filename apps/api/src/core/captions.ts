import { z } from 'zod';
import { captionBatch, id, positive } from '@kpn/contracts';
import type { CaptionAck, Clock } from '@kpn/contracts';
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

export function missingRanges(capture: Capture) {
  const seq = Object.keys(capture.receipts).map(Number).sort((a, b) => a - b);
  const missing: { from: number; to: number }[] = [];
  let prior = 0;
  for (const next of seq) {
    if (next - prior > 1) missing.push({ from: prior + 1, to: next - 1 });
    prior = next;
  }
  return missing;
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
    return store.transact<object>(roomKeys(roomId), records => {
      const now = clock();
      const { room } = currentRoom(records, roomId, now);
      const writes = { [roomKey(roomId)]: room };
      if (claim) {
        const pair = room.pair;
        if (!pair || !equal(grantHash, pair.hash) || now >= pair.expires || !eligible(room, claim.generation, now) ||
            room.captures.some(item => item.generation === claim.generation)) reject(403, 'forbidden');
        if (room.captures.length >= 32) reject(429, 'limit');
        verifySigned(pair.key, grant, path, raw, proof, now);
        const credential = token();
        const capture: Capture = {
          id: token(), generation: claim.generation, key: pair.key, credential: digest(credential),
          expires: now + grantDuration, lease: now + leaseDuration, nonces: [], receipts: {}, events: {}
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
      const active = eligible(room, context.generation, now) && now < capture.lease;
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
      const acks: CaptionAck[] = [];
      let accepted = 0;
      for (const event of batch.events) {
        if (event.meetingId !== roomId || event.sessionId !== capture.id) reject(403, 'forbidden');
        const hash = digest(JSON.stringify(event));
        const prior = capture.receipts[event.seq];
        if (prior?.hash === hash) {
          acks.push({ ...prior.ack, status: 'duplicate' });
          continue;
        }
        if (!active) reject(403, 'forbidden');
        const eventKey = 'event:' + event.eventId;
        const observed = capture.events[eventKey];
        if (prior || observed && (event.firstSeenAt !== observed.latest.firstSeenAt || observed.revisions.some(revision =>
          revision.revision === event.revision || (revision.seq > event.seq) !== (revision.revision > event.revision)))) {
          reject(409, 'conflict');
        }
        const stale = observed && observed.latest.revision > event.revision;
        const ack: CaptionAck = {
          meetingId: roomId, sessionId: capture.id, generation: capture.generation, eventId: event.eventId,
          seq: event.seq, revision: event.revision, status: stale ? 'stale' : 'accepted'
        };
        capture.receipts[event.seq] = { hash, ack };
        if (observed) {
          observed.revisions.push(event);
          if (!stale) observed.latest = event;
        } else {
          capture.events[eventKey] = { latest: event, revisions: [event] };
        }
        if (!stale) notify(room, { kind: 'caption', sessionId: capture.id, eventId: event.eventId, revision: event.revision });
        acks.push(ack);
        accepted++;
      }
      if (accepted && Buffer.byteLength(JSON.stringify(room)) > 550_000) reject(429, 'limit');
      return { value: { acks, accepted, missing: missingRanges(capture) }, writes };
    });
  }
  return { submit };
}
