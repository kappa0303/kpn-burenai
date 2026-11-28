import type { MeetingState } from '@kpn/contracts';
import type { Principal } from './security';

export type HostSession = { principal: Principal; csrf: string; expires: number; revoked: boolean };
export type Member = {
  id: string; name: string; status: 'waiting' | 'approved' | 'revoked';
  consent: number; credential: string; csrf: string; expires: number;
};
export type Capture = {
  id: string; generation: number; key: string; credential: string; expires: number; lease: number;
  nonces: { hash: string; expires: number }[];
  lastCaptionAt?: number;
};
export type Room = {
  captionStorage: 2;
  recoveryHold?: true;
  id: string; owner: string; creationHash: string; title: string; state: MeetingState; version: number; generation: number;
  captureConsentVersion?: number; finalCaptionChanges?: number;
  minutesConsent?: { purpose: 'minutes'; version: number; generation: number; endedAt: number };
  consentVersion: number; hostConsent: number; endedAt: number | null; startedAt?: number; activeSince?: number; generationStartCursor?: number;
  members: Member[]; invite: { hash: string; expires: number };
  attempts: { count: number; until: number };
  capturer: string | null; explainedVersion: number;
  pair: { hash: string; key: string; expires: number } | null;
  captures: Capture[];
  cursor: number; aiViewCursor: number; changes: { cursor: number; kind: 'state' | 'caption' | 'ai'; sessionId?: string; seq?: number }[];
  operations: { actor: string; id: string; hash: string; result: object }[];
};
export type Ledger = {
  owner: string; expires: number; generation: number; requested: boolean; deleted: boolean;
  attempts: number; nextAt: number; requestedAt?: number; lease?: { id: string; until: number };
};
export type Tombstone = {
  requested: true; deleted: true; deletedAt: number; generation: number; ownerProof?: string;
};
export type RetentionRecord = Ledger | Tombstone;
export type RequestIdentity = { credential: string; csrf?: string };
