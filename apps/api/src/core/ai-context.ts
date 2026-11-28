import type { MeetingEvidence } from '@kpn/contracts';
import { missingRanges } from './captions';
import type { Room } from './models';
import { digest } from './security';

export const evidenceKey = (ref: MeetingEvidence) => [ref.sessionId, ref.eventId].join(':');

export function captionContext(room: Room) {
  return room.captures.flatMap(capture => Object.values(capture.events).flatMap(({ latest }) =>
    latest.meetingId === room.id && latest.sessionId === capture.id && latest.state === 'final' ? [{
      ref: { roomId: room.id, sessionId: capture.id, eventId: latest.eventId, seq: latest.seq,
        revision: latest.revision, span: { start: 0, end: latest.text.length } },
      text: latest.text,
      speaker: latest.speakerDisplayName,
      observedAt: latest.firstSeenAt,
      generation: capture.generation,
      hash: digest(JSON.stringify([latest.text, latest.speakerDisplayName, latest.attribution]))
    }] : [])).sort((a, b) => a.generation - b.generation ||
      a.observedAt.localeCompare(b.observedAt) || a.ref.seq - b.ref.seq);
}

export type CaptionLine = ReturnType<typeof captionContext>[number];
export function evidenceMatches(line: CaptionLine | undefined, ref: MeetingEvidence) {
  return !!line && line.ref.roomId === ref.roomId && line.ref.sessionId === ref.sessionId &&
    line.ref.eventId === ref.eventId && line.ref.seq === ref.seq && line.ref.revision === ref.revision &&
    ref.span.start >= 0 && ref.span.end > ref.span.start && ref.span.end <= line.text.length &&
    ![ref.span.start, ref.span.end].some(offset => {
      const unit = line.text.charCodeAt(offset);
      return unit >= 0xdc00 && unit <= 0xdfff;
    });
}

export function gaps(room: Room) {
  return room.captures.flatMap(capture => missingRanges(capture)
    .map(range => ({ sessionId: capture.id, generation: capture.generation, ...range })));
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
