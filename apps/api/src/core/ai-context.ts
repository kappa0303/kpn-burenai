import type { MeetingEvidence } from '@kpn/contracts';
import { captionCollection, headKey, sequenceKey } from './caption-storage';
import type { CaptionHead, Sequence } from './caption-storage';
import type { TransactionReads } from './store';
import type { Room } from './models';
import { digest } from './security';

export const evidenceKey = (ref: MeetingEvidence) => [ref.sessionId, ref.eventId].join(':');

function lineFromHead(room: Room, head: CaptionHead) {
  const { latest, generation, changeCursor } = head;
  if (latest.meetingId !== room.id || latest.state !== 'final' ||
      !room.captures.some(capture => capture.id === latest.sessionId && capture.generation === generation)) return [];
  return [{
    ref: { roomId: room.id, sessionId: latest.sessionId, eventId: latest.eventId, seq: latest.seq,
      revision: latest.revision, span: { start: 0, end: latest.text.length } },
    text: latest.text,
    speaker: latest.speakerDisplayName,
    observedAt: latest.firstSeenAt,
    generation,
    changeCursor,
    hash: digest(JSON.stringify([latest.text, latest.speakerDisplayName, latest.attribution]))
  }];
}

export type CaptionLine = ReturnType<typeof lineFromHead>[number];
export function chronological(lines: CaptionLine[]) {
  return lines.sort((a, b) => a.generation - b.generation ||
    a.observedAt.localeCompare(b.observedAt) || a.ref.seq - b.ref.seq);
}

export async function recentContext(room: Room, reads: TransactionReads, limit = 128) {
  const rows = await reads.page(captionCollection(room.id), { finalSince: 0, reverse: true, limit });
  return chronological([...rows.values()].flatMap(row => lineFromHead(room, row as CaptionHead)));
}

export async function searchableContext(room: Room, reads: TransactionReads, query: string) {
  if (!query) return recentContext(room, reads);
  const lines: CaptionLine[] = [];
  let after = 0;
  const limit = 128;
  for (;;) {
    const page = await reads.page(captionCollection(room.id), { finalSince: after, limit });
    const heads = [...page.values()] as CaptionHead[];
    for (const head of heads) lines.push(...lineFromHead(room, head));
    if (heads.length < limit) return chronological(lines);
    after = heads.at(-1)!.changeCursor;
  }
}

export async function changedContext(room: Room, reads: TransactionReads, after: number) {
  const rows = await reads.page(captionCollection(room.id), { finalSince: after, limit: 64 });
  return [...rows.values()].flatMap(row => lineFromHead(room, row as CaptionHead));
}

export async function pendingContext(room: Room, reads: TransactionReads, checkpoint: number,
  include = (line: CaptionLine) => line.generation === room.generation) {
  let after = checkpoint;
  let count = 0;
  let bytes = 0;
  let oldest: string | null = null;
  let latest: string | null = null;
  for (;;) {
    const rows = await reads.page(captionCollection(room.id), { finalSince: after, limit: 128 });
    const heads = [...rows.values()] as CaptionHead[];
    for (const line of heads.flatMap(head => lineFromHead(room, head))) {
      if (!include(line)) continue;
      count++;
      bytes += Buffer.byteLength(line.text);
      if (oldest === null || line.observedAt < oldest) oldest = line.observedAt;
      if (latest === null || line.observedAt > latest) latest = line.observedAt;
    }
    if (heads.length < 128) return { count, bytes, oldest, latest, through: heads.at(-1)?.changeCursor ?? after };
    after = heads.at(-1)!.changeCursor;
  }
}

export async function captionPositions(room: Room, reads: TransactionReads) {
  const captures = room.captures.filter(capture => capture.generation === room.generation);
  const rows = await reads.get(captures.map(capture => sequenceKey(room.id, capture.id)));
  return captures.map(capture => {
    const sequence = rows.get(sequenceKey(room.id, capture.id)) as Sequence | undefined;
    return { sessionId: capture.id, acceptedSeq: sequence?.highest ?? 0, finalSeq: sequence?.highestFinal ?? null };
  });
}

export async function referencedContext(room: Room, reads: TransactionReads,
  refs: readonly { roomId: string; sessionId: string; eventId: string }[]) {
  const keys = [...new Set(refs.filter(ref => ref.roomId === room.id)
    .map(ref => headKey(room.id, ref.sessionId, ref.eventId)))];
  const lines: CaptionLine[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const rows = await reads.get(keys.slice(i, i + 100));
    for (const row of rows.values()) if (row) lines.push(...lineFromHead(room, row as CaptionHead));
  }
  return chronological(lines);
}

export function evidenceMatches(line: CaptionLine | undefined, ref: MeetingEvidence) {
  return !!line && line.ref.roomId === ref.roomId && line.ref.sessionId === ref.sessionId &&
    line.ref.eventId === ref.eventId && line.ref.seq === ref.seq && line.ref.revision === ref.revision &&
    ref.span.start >= 0 && ref.span.end > ref.span.start && ref.span.end <= line.text.length &&
    ![ref.span.start, ref.span.end].some(offset => {
      const unit = line.text.charCodeAt(offset);
      return unit >= 0xdc00 && unit <= 0xdfff;
    });
}

export async function gaps(room: Room, reads: TransactionReads) {
  const rows = await reads.get(room.captures.map(capture => sequenceKey(room.id, capture.id)));
  return room.captures.flatMap(capture => {
    const sequence = rows.get(sequenceKey(room.id, capture.id)) as Sequence | undefined;
    return (sequence?.missing ?? []).map(range => ({ sessionId: capture.id, generation: capture.generation, ...range }));
  });
}

export function selectContext(lines: CaptionLine[], maxBytes: number, query = '', maxLines = 12) {
  const normalized = query.normalize('NFKC').toLowerCase();
  const words = normalized.match(/[\p{L}\p{N}]{2,24}/gu) ?? [];
  const grams = [...new Set(words.flatMap(word => [...word].slice(0, -1)
    .map((letter, i, chars) => letter + (chars[i + 1] ?? [...word].at(-1)!))))].slice(0, 96);
  const ranked = lines.map((line, index) => {
    const body = line.text.normalize('NFKC').toLowerCase();
    return { line, index, score: grams.filter(gram => body.includes(gram)).length };
  }).sort((a, b) => b.score - a.score || b.index - a.index);
  const selected: typeof ranked = [];
  let bytes = 0;
  for (const row of ranked) {
    const size = Buffer.byteLength(JSON.stringify({ ref: row.line.ref, text: row.line.text }));
    if (bytes + size > maxBytes) continue;
    selected.push(row);
    bytes += size;
    if (selected.length >= maxLines) break;
  }
  return selected.sort((a, b) => a.index - b.index).map(({ line }) => line);
}
