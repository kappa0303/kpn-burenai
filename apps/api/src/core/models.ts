import type { CaptionAck, CaptionEvent, MeetingState } from '@kpn/contracts';
import type { Principal } from './security';

export type HostSession = { principal: Principal; csrf: string; expires: number; revoked: boolean };
export type Member = {
  id: string; name: string; status: 'waiting' | 'approved' | 'revoked';
  consent: number; credential: string; csrf: string; expires: number;
};
export type Capture = {
  id: string; generation: number; key: string; credential: string; expires: number; lease: number;
  nonces: { hash: string; expires: number }[];
  receipts: Record<string, { hash: string; ack: CaptionAck }>;
  events: Record<string, { latest: CaptionEvent; revisions: CaptionEvent[] }>;
};
export type Room = {
  id: string; owner: string; creationHash: string; title: string; state: MeetingState; version: number; generation: number;
  consentVersion: number; hostConsent: number; endedAt: number | null; startedAt?: number; activeSince?: number;
  members: Member[]; invite: { hash: string; expires: number };
  attempts: { count: number; until: number };
  capturer: string | null; explainedVersion: number;
  pair: { hash: string; key: string; expires: number } | null;
  captures: Capture[];
  cursor: number; changes: { cursor: number; kind: 'state' | 'caption' | 'ai'; sessionId?: string; eventId?: string; revision?: number }[];
  operations: { actor: string; id: string; hash: string; result: object }[];
};
export type Ledger = {
  owner: string; expires: number; generation: number; requested: boolean; deleted: boolean;
  attempts: number; nextAt: number; lease?: { id: string; until: number };
};
export type RequestIdentity = { credential: string; csrf?: string };
