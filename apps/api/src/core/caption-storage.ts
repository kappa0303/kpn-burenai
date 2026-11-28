import type { CaptionAck, CaptionEvent } from '@kpn/contracts';
import { digest } from './security';

export type Gap = { from: number; to: number };
export type Sequence = { highest: number; highestFinal?: number; missing: Gap[] };
export type Receipt = { hash: string; ack: CaptionAck; event: CaptionEvent; changeCursor?: number };
export type CaptionHead = { latest: CaptionEvent; generation: number; createdCursor: number; changeCursor: number };

export const captionCollection = (roomId: string) => `rooms/${roomId}/captionsplit`;
export const headKey = (roomId: string, sessionId: string, eventId: string) =>
  `${captionCollection(roomId)}/line-${digest(JSON.stringify([sessionId, eventId]))}`;
export type RevisionOrder = { entries: [number, number][] };
export const orderKey = (headPath: string) => headPath.replace(/\/line-([a-f0-9]+)$/, '/order-$1');
export const receiptKey = (roomId: string, sessionId: string, seq: number) =>
  `${captionCollection(roomId)}/receipt-${sessionId}-${seq}`;
export const sequenceKey = (roomId: string, sessionId: string) =>
  `${captionCollection(roomId)}/sequence-${sessionId}`;

export function receive(sequence: Sequence, seq: number) {
  if (seq > sequence.highest) {
    if (seq - sequence.highest > 1) sequence.missing.push({ from: sequence.highest + 1, to: seq - 1 });
    sequence.highest = seq;
    return;
  }
  const index = sequence.missing.findIndex(gap => gap.from <= seq && seq <= gap.to);
  if (index < 0) return;
  const gap = sequence.missing[index]!;
  sequence.missing.splice(index, 1,
    ...(gap.from < seq ? [{ from: gap.from, to: seq - 1 }] : []),
    ...(gap.to > seq ? [{ from: seq + 1, to: gap.to }] : []));
}
