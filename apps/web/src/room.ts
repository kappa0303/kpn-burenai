import type { CaptionEvent } from '@kpn/contracts';

export type State = 'prepared' | 'active' | 'paused' | 'ended' | 'quarantined';
export type Member = { id: string; name: string; status: 'waiting' | 'approved' | 'revoked'; consentConfirmed: boolean };
export type Summary = {
  roomId: string; title: string; state: State; version: number; startedAt?: number | null; endedAt: number | null; expiresAt?: number; privateSaveDeadline?: number | null;
  generation: number; consentVersion: number; explained: boolean; allConsented: boolean;
  myConsent: boolean; capturing: boolean; cursor: string; aiViewCursor?: number;
};
export type Status = { participation: 'waiting' } | (Summary & { captureStatus?: { designated: boolean; claimed: boolean; leaseUntil: number | null; lastReceiptSeq: number | null } } & (
  { participation: 'host'; capturerId: string | null; members: Member[] } |
  { participation: 'approved'; memberId: string }
));
type Snapshot = Summary & { captions: CaptionEvent[]; nextPage?: string };
type Delta = Summary & { snapshotRequired: boolean; changes: { cursor: number; caption?: CaptionEvent }[] };
export type Projection = { summary: Summary; captions: CaptionEvent[] };
export type Connection = 'checking' | 'online' | 'offline' | 'denied';
export const pollMs = { active: 2500, hidden: 15000, ended: 15000, offline: 5000 };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code?: string) { super('会議 API エラー'); }
}

export async function api<T>(path: string, options: { body?: object; csrf?: string; signal?: AbortSignal } = {}): Promise<T> {
  const { body, csrf, signal } = options;
  const response = await fetch('/api' + path, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
    ...(body && { method: 'POST', headers: {
      'Content-Type': 'application/json', ...(csrf && { 'X-CSRF-Token': csrf })
    }, body: JSON.stringify(body) })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as { error?: string } | undefined;
    throw new ApiError(response.status, error?.error);
  }
  return response.json() as Promise<T>;
}

export const validRoom = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const roomPath = (roomId: string) => '/rooms/' + encodeURIComponent(roomId);
export const unavailable = (error: unknown) => error instanceof ApiError && [401, 403, 404, 410].includes(error.status);

function cursor(summary: Summary) {
  const [roomId, value] = summary.cursor.split(':');
  if (roomId !== summary.roomId || !value || !/^\d{1,15}$/.test(value)) throw new Error('同期カーソルが無効です');
  return Number(value);
}

export function project(previous: Projection | undefined, roomId: string, update: Snapshot | Delta): Projection {
  if (update.roomId !== roomId) throw new Error('対象会議が異なります');
  const next = cursor(update);
  if (previous && (next < cursor(previous.summary) || update.version < previous.summary.version)) return previous;
  if ('changes' in update && update.snapshotRequired) throw new Error('再同期が必要です');
  const unchanged = 'changes' in update && !update.changes.some(change => change.caption) && previous;
  const captions = new Map<string, CaptionEvent>();
  function apply(caption: CaptionEvent) {
    if (caption.meetingId !== roomId) return;
    const key = JSON.stringify([caption.sessionId, caption.eventId]);
    if ((captions.get(key)?.revision ?? 0) < caption.revision) captions.set(key, caption);
  }
  if ('captions' in update) update.captions.forEach(apply);
  else if (!unchanged) {
    previous?.captions.forEach(apply);
    const after = previous ? cursor(previous.summary) : 0;
    for (const change of update.changes) {
      if (change.caption && change.cursor > after && change.cursor <= next) apply(change.caption);
    }
  }
  const { roomId: id, title, state, version, startedAt, endedAt, expiresAt, privateSaveDeadline, generation, consentVersion, explained,
    allConsented, myConsent, capturing, cursor: position, aiViewCursor } = update;
  return { summary: { roomId: id, title, state, version, startedAt, endedAt, expiresAt, privateSaveDeadline, generation, consentVersion,
    explained, allConsented, myConsent, capturing, cursor: position, aiViewCursor }, captions: unchanged ? unchanged.captions : [...captions.values()] };
}

export async function synchronize(roomId: string, previous: Projection | undefined, status: Status, signal: AbortSignal) {
  if (status.participation === 'waiting') return undefined;
  if (previous && (status.version < previous.summary.version || cursor(status) < cursor(previous.summary))) {
    throw new Error('会議の状態を再確認できませんでした');
  }
  if (previous && previous.summary.cursor === status.cursor) {
    return project(previous, roomId, { ...status, snapshotRequired: false, changes: [] });
  }
  const path = roomPath(roomId);
  if (previous) {
    try {
      const delta = await api<Delta>(path + '/sync?after=' + encodeURIComponent(previous.summary.cursor), { signal });
      if (!delta.snapshotRequired && delta.version >= status.version && cursor(delta) >= cursor(status)) {
        return project(previous, roomId, delta);
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 400)) throw error;
    }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await api<Snapshot>(path + '/snapshot', { signal });
    if (snapshot.version < status.version || cursor(snapshot) < cursor(status) ||
        previous && (snapshot.version < previous.summary.version || cursor(snapshot) < cursor(previous.summary))) {
      throw new Error('同期結果が古くなりました');
    }
    let page = snapshot;
    while (page.nextPage) {
      page = await api<Snapshot>(path + '/snapshot?page=' + encodeURIComponent(page.nextPage), { signal });
      if (page.roomId !== roomId || page.cursor !== snapshot.cursor) throw new Error('同期カーソルが無効です');
      snapshot.captions.push(...page.captions);
    }
    const projected = project(previous, roomId, snapshot);
    if (page === snapshot) return projected;
    const delta = await api<Delta>(path + '/sync?after=' + encodeURIComponent(snapshot.cursor), { signal });
    if (!delta.snapshotRequired) return project(projected, roomId, delta);
  }
  throw new Error('同期中に字幕が更新されました');
}

export function errorText(error: unknown) {
  if (!(error instanceof ApiError)) return '接続を確認してから、操作の結果を画面で確認してください。';
  switch (error.status) {
    case 400: return '入力内容を確認してください。';
    case 401: return '資格が失効したか、認証情報が正しくありません。';
    case 403: return '操作できません。参加資格・同意を確認し、必要なら再接続してください。';
    case 404: return 'この会議は利用できません。';
    case 409: return '状態が変わったか、操作条件を満たしていません。更新された画面を確認してから操作してください。';
    case 410: return '保存期限切れ、または削除要求により利用できません。';
    case 429: return '利用回数の上限に達しました。時間をおいて再試行してください。';
    default: return '会議 API に接続できません。';
  }
}
