import type { CaptionEvent, Meeting, Participant } from '@kpn/contracts';
import w04Cases from './w04-synthetic-meetings.json';

export { w04Cases };
export const fixedNow = Date.parse('2026-11-28T12:00:00Z');
export const fixedClock = () => fixedNow;

export const synthetic: Meeting = {
  roomId: 'synthetic-meeting', ownerId: 'speaker-a', title: '架空の交流会',
  state: 'active', version: 1, policyEpoch: 1, consentVersion: 1, endedAt: null,
  expiresAt: '2026-12-05T12:00:00Z', sharedCursor: 0
};
export const participants: Participant[] = ['A', 'B', 'C', 'D'].map(label => ({
  roomId: synthetic.roomId, policyEpoch: synthetic.policyEpoch, expiresAt: synthetic.expiresAt,
  id: `speaker-${label.toLowerCase()}`, displayName: `合成話者${label}`,
  role: label === 'A' ? 'host' : 'participant', approval: 'approved',
  consent: { version: 1, state: 'accepted', changedAt: '2026-11-28T11:59:00Z' }
}));

export const caption = (patch: Partial<CaptionEvent> = {}): CaptionEvent => ({
  meetingId: synthetic.roomId, sessionId: 'capture-1', eventId: 'line-1', seq: 1, revision: 1,
  speakerDisplayName: '合成話者A', attribution: 'displayed',
  firstSeenAt: '2026-11-28T12:00:00Z', capturedAt: '2026-11-28T12:00:00Z',
  state: 'provisional', finalReason: null, text: '青ホールか白ホールを検討します。',
  ...patch
});

const exchange = [
  '会場は青ホールか白ホールです。', '青は30席、白は50席です。', '参加費500円案です。',
  '会場費は1万円です。', '訂正、1万2千円です。', '白ホールに決定します。',
  '空きは金曜までに確認します。', '広報の担当と期限は未定です。',
  '参加費に戻りましょう。', '無料案も検討します。', '参加費は保留です。'
];
export const w05Fixture = {
  participants,
  topics: ['会場', '参加費', '広報', '参加費'],
  utterances: exchange,
  decision: '白ホール',
  unresolved: '参加費',
  unknownTask: { title: '広報', assigneeId: null, dueAt: null },
  gap: { fromSeq: 12, toSeq: 13 },
  privateQuestion: 'PRIVATE-ONLY-17',
  sharedMessage: '交流会の案内を確認しましょう。',
  consentRevoked: true,
  budgetInsufficient: { availableMicroyen: 100, requestedMicroyen: 200 },
  expiredAt: '2026-11-28T12:00:00Z'
};
