import { z } from 'zod';
import { id, positive, text } from '@kpn/contracts';
import type { Clock } from '@kpn/contracts';
import type { MeetingAi } from './ai-state';
import { captionCollection, receiptKey, sequenceKey } from './caption-storage';
import type { CaptionHead, Receipt, Sequence } from './caption-storage';
import type { Store } from './store';
import type { HostSession, Ledger, Member, RequestIdentity, RetentionRecord, Room } from './models';
import { digest, equal, mac, publicKey, reject, token } from './security';
import type { VerifyAccount } from './security';

export const hour = 3_600_000;
export const day = 24 * hour;
const credentials = /^[A-Za-z0-9_-]{32}$/;
export const roomKey = (id: string) => `rooms/${id}`;
export const ledgerKey = (id: string) => `ledgers/${id}`;
export const deletionOwnerProof = (roomId: string, owner: string) => digest(JSON.stringify([roomId, owner]));
export const sessionKey = (value: string) => `sessions/${digest(value)}`;
export const aiKey = (id: string) => `meetingai/${id}`;
export const minutesKey = (id: string) => `minutes/${id}`;
export const roomKeys = (id: string) => [roomKey(id), ledgerKey(id)];

export function schema<T extends z.ZodType>(validator: T, raw: unknown): z.output<T> {
  const parsed = validator.safeParse(raw);
  if (!parsed.success) reject(400, 'invalid-input');
  return parsed.data;
}

export function notify(room: Room, change: Omit<Room['changes'][number], 'cursor'> = { kind: 'state' }) {
  room.changes.push({ ...change, cursor: ++room.cursor });
  if (change.kind !== 'caption') room.aiViewCursor = room.cursor;
  if (room.changes.length > 200) room.changes.shift();
}

export function stopCapture(room: Room) {
  room.pair = null;
  room.explainedVersion = 0;
  if (room.state === 'active') room.state = 'paused';
}

export function invalidateConsent(room: Room) {
  room.consentVersion++;
  stopCapture(room);
}

export function currentRoom(records: ReadonlyMap<string, unknown>, roomId: string, now: number) {
  const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
  const room = records.get(roomKey(roomId)) as Room | undefined;
  if (!ledger || !room || room.id !== roomId || ledger.owner !== room.owner || ledger.generation !== room.generation) {
    reject(404, 'not-found');
  }
  if (!Number.isFinite(now) || !Number.isFinite(ledger.expires) || now >= ledger.expires || ledger.requested || ledger.deleted ||
      room.state === 'quarantined' || room.recoveryHold || room.captionStorage !== 2) reject(410, 'expired');
  return { room, ledger };
}

function checkCsrf(hash: string, identity: RequestIdentity) {
  if (!identity.csrf || !equal(digest(identity.csrf), hash)) reject(403, 'forbidden');
}

export function hostSession(records: ReadonlyMap<string, unknown>, actor: RequestIdentity, now: number, mutation: boolean) {
  if (!credentials.test(actor.credential)) reject(401, 'unauthenticated');
  const session = records.get(sessionKey(actor.credential)) as HostSession | undefined;
  if (!session || session.revoked || !Number.isFinite(session.expires) || now >= session.expires) reject(401, 'unauthenticated');
  if (mutation) checkCsrf(session.csrf, actor);
  return session.principal;
}

function memberSession(room: Room, identity: RequestIdentity, now: number, mutation: boolean) {
  if (!credentials.test(identity.credential)) reject(401, 'unauthenticated');
  const member = room.members.find(value => equal(value.credential, digest(identity.credential)));
  if (!member || member.status === 'revoked' || !Number.isFinite(member.expires) || now >= member.expires) reject(401, 'unauthenticated');
  if (mutation) checkCsrf(member.csrf, identity);
  return member;
}

export function caller(records: ReadonlyMap<string, unknown>, room: Room, identity: RequestIdentity, now: number, mutation: boolean) {
  if (records.get(sessionKey(identity.credential))) {
    const principal = hostSession(records, identity, now, mutation);
    if (principal.role !== 'host' || principal.id !== room.owner) reject(403, 'forbidden');
    return { id: principal.id, host: true, member: null } as const;
  }
  const member = memberSession(room, identity, now, mutation);
  return { id: member.id, host: false, member } as const;
}

const actions = {
  settings: z.strictObject({ title: text(512) }),
  invite: z.strictObject({}),
  approve: z.strictObject({ memberId: id }),
  revoke: z.strictObject({ memberId: id }),
  consent: z.strictObject({ version: positive, accept: z.boolean() }),
  designate: z.strictObject({ memberId: id.nullable() }),
  explain: z.strictObject({ version: positive, confirmed: z.literal(true) }),
  state: z.strictObject({ action: z.enum(['start', 'pause', 'resume', 'end']) }),
  pair: z.strictObject({ key: z.string().regex(/^[A-Za-z0-9_-]{59}$/) }),
  leave: z.strictObject({}),
  delete: z.strictObject({})
};
type Action = keyof typeof actions;
const hostOnly: ReadonlySet<Action> = new Set(['settings', 'invite', 'approve', 'revoke', 'designate', 'state', 'pair', 'delete']);
const operation = z.strictObject({ opId: id, expectedVersion: positive, data: z.unknown() });
const inviteToken = (identity: RequestIdentity, roomId: string, opId: string) =>
  mac(identity.credential, `invite:${roomId}:${opId}`).slice(0, 32);

export function roomService(store: Store, clock: Clock, verifyAccount: VerifyAccount, privateSaveMs = 300_000, renewConsentOnPause = false) {
  async function login(raw: unknown) {
    const input = schema(z.strictObject({ email: z.email().max(120), password: text(200) }), raw);
    const principal = await verifyAccount(input.email, input.password);
    const credential = token();
    const csrf = token();
    const key = sessionKey(credential);
    await store.transact([key], () => ({
      value: null, writes: { [key]: { principal, csrf: digest(csrf), expires: clock() + 8 * hour, revoked: false } }
    }));
    return { credential, csrf, role: principal.role };
  }

  async function logout(identity: RequestIdentity) {
    const key = sessionKey(identity.credential);
    return store.transact([key], records => {
      hostSession(records, identity, clock(), true);
      return { value: {}, writes: { [key]: null } };
    });
  }

  async function create(identity: RequestIdentity, raw: unknown) {
    const input = schema(z.strictObject({ title: text(512), opId: id }), raw);
    // Bind the operation to the session, without persisting a raw invitation.
    const roomId = mac(identity.credential, 'room:' + input.opId).slice(0, 32);
    const invite = inviteToken(identity, roomId, input.opId);
    return store.transact([...roomKeys(roomId), sessionKey(identity.credential)], records => {
      const now = clock();
      const actor = hostSession(records, identity, now, true);
      if (actor.role !== 'host') reject(403, 'forbidden');
      const existing = records.get(ledgerKey(roomId));
      if (existing) {
        const { room } = currentRoom(records, roomId, now);
        if (room.owner !== actor.id || room.creationHash !== digest(input.title) ||
            room.invite.hash !== digest(invite) || now >= room.invite.expires) reject(409, 'conflict');
        return { value: { roomId, invite } };
      }
      const room: Room = {
        captionStorage: 2, id: roomId, owner: actor.id, creationHash: digest(input.title), title: input.title, state: 'prepared', version: 1, generation: 0,
        consentVersion: 1, hostConsent: 0, endedAt: null, members: [],
        invite: { hash: digest(invite), expires: now + day }, attempts: { count: 0, until: 0 },
        capturer: null, explainedVersion: 0, pair: null, captures: [], cursor: 0, aiViewCursor: 0, changes: [],
        operations: []
      };
      const ledger: Ledger = { owner: actor.id, expires: now + day, generation: 0,
        requested: false, deleted: false, attempts: 0, nextAt: now + day };
      return { value: { roomId, invite }, writes: { [roomKey(roomId)]: room, [ledgerKey(roomId)]: ledger } };
    });
  }

  async function join(raw: unknown) {
    const input = schema(z.strictObject({ roomId: id, code: z.string().min(1).max(128), displayName: text(256) }), raw);
    const credential = token();
    const csrf = token();
    const key = roomKey(input.roomId);
    const output = await store.transact(roomKeys(input.roomId), records => {
      const now = clock();
      const { room } = currentRoom(records, input.roomId, now);
      if (now >= room.invite.expires) reject(410, 'expired');
      if (now >= room.attempts.until) room.attempts = { count: 0, until: now + 60_000 };
      if (room.attempts.count >= 8) reject(429, 'limit');
      room.attempts.count++;
      if (!equal(room.invite.hash, digest(input.code))) return { value: null, writes: { [key]: room } };
      if (room.members.length >= 16) reject(429, 'limit');
      const member: Member = { id: token(), name: input.displayName, status: 'waiting', consent: 0,
        credential: digest(credential), csrf: digest(csrf), expires: now + 8 * hour };
      room.members.push(member);
      room.version++;
      return { value: { credential, csrf, memberId: member.id }, writes: { [key]: room } };
    });
    if (!output) reject(403, 'forbidden');
    return output;
  }

  function reconnect(roomId: string, identity: RequestIdentity) {
    const credentialKey = sessionKey(identity.credential);
    return store.transact([...roomKeys(roomId), credentialKey], records => {
      const now = clock();
      const { room } = currentRoom(records, roomId, now);
      const actor = caller(records, room, identity, now, false);
      const csrf = token();
      if (actor.member) {
        actor.member.csrf = digest(csrf);
        return { value: { csrf }, writes: { [roomKey(roomId)]: room } };
      }
      return { value: { csrf }, writes: { [credentialKey]: { ...(records.get(credentialKey) as HostSession), csrf: digest(csrf) } } };
    });
  }

  async function view(roomId: string, identity: RequestIdentity, kind: 'status' | 'snapshot' | 'sync', after?: string) {
    return store.transact<object>([...roomKeys(roomId), sessionKey(identity.credential)], async (records, reads) => {
      let now = clock();
      const { room, ledger } = currentRoom(records, roomId, now);
      const actor = caller(records, room, identity, now, false);
      if (actor.member?.status === 'waiting') {
        if (kind !== 'status') reject(403, 'forbidden');
        return { value: { participation: 'waiting' } };
      }
      const designated = actor.id === room.capturer;
      const capture = kind === 'status' && (actor.host || designated)
        ? room.captures.find(item => item.generation === room.generation)
        : undefined;
      let lastReceiptSeq: number | null = null;
      if (capture) {
        const key = sequenceKey(roomId, capture.id);
        const sequence = (await reads.get([key])).get(key) as Sequence | undefined;
        now = clock();
        currentRoom(records, roomId, now);
        caller(records, room, identity, now, false);
        lastReceiptSeq = sequence?.highest || null;
      }
      const summary = { roomId, title: room.title, state: room.state, version: room.version, startedAt: room.startedAt ?? null, endedAt: room.endedAt, expiresAt: ledger.expires,
        privateSaveDeadline: room.endedAt === null ? null : room.endedAt + privateSaveMs,
        generation: room.generation, consentVersion: room.consentVersion,
        explained: room.explainedVersion === room.consentVersion,
        allConsented: room.hostConsent === room.consentVersion && room.members.every(member =>
          member.status !== 'approved' || member.consent === room.consentVersion && now < member.expires),
        myConsent: (actor.host ? room.hostConsent : actor.member?.consent) === room.consentVersion,
        capturing: room.state === 'active' && room.members.every(member => member.status !== 'approved' || now < member.expires) &&
          room.captures.some(capture =>
          capture.generation === room.generation && capture.lease > now && capture.expires > now),
        cursor: `${roomId}:${room.cursor}`, aiViewCursor: room.aiViewCursor
      };
      if (kind === 'sync') {
        const match = /^([A-Za-z0-9_-]{1,128}):(0|[1-9][0-9]{0,14})$/.exec(after ?? '');
        if (!match || match[1] !== roomId || Number(match[2]) > room.cursor) reject(400, 'invalid-input');
        const cursor = Number(match[2]);
        const snapshotRequired = cursor < (room.changes[0]?.cursor ?? 1) - 1;
        const changes = snapshotRequired ? [] : room.changes.filter(item => item.cursor > cursor);
        const receipts = await reads.get(changes.flatMap(item => item.kind === 'caption' ?
          [receiptKey(roomId, item.sessionId!, item.seq!)] : []));
        currentRoom(records, roomId, clock());
        caller(records, room, identity, clock(), false);
        return { value: { ...summary, snapshotRequired, changes: changes.map(({ seq, ...item }) => {
          if (item.kind !== 'caption') return item;
          const receipt = receipts.get(receiptKey(roomId, item.sessionId!, seq!)) as Receipt | undefined;
          if (!receipt || receipt.changeCursor !== item.cursor || receipt.event.meetingId !== roomId ||
              receipt.event.sessionId !== item.sessionId || receipt.event.seq !== seq) reject(503, 'unavailable');
          return { ...item, eventId: receipt.event.eventId, revision: receipt.event.revision, caption: receipt.event };
        }) } };
      }
      if (kind === 'snapshot') {
        const collection = captionCollection(roomId);
        const match = /^([A-Za-z0-9_-]{1,128}):(0|[1-9][0-9]{0,14}):(0|[1-9][0-9]{0,14})$/.exec(after ?? '');
        if (after !== undefined && (!match || match[1] !== roomId ||
            Number(match[2]) > room.cursor || Number(match[3]) > Number(match[2]))) reject(400, 'invalid-input');
        const anchor = match ? Number(match[2]) : room.cursor;
        const page = await reads.page(collection, { limit: 51, snapshot: { after: Number(match?.[3] ?? 0), through: anchor } });
        currentRoom(records, roomId, clock());
        caller(records, room, identity, clock(), false);
        const rows = [...page.values()].slice(0, 50) as CaptionHead[];
        const nextPage = page.size > rows.length ? `${roomId}:${anchor}:${rows.at(-1)!.createdCursor}` : undefined;
        const captions = rows.map(({ latest, generation }) => {
          if (latest.meetingId !== roomId || !room.captures.some(capture =>
            capture.id === latest.sessionId && capture.generation === generation)) reject(503, 'unavailable');
          return latest;
        });
        return { value: { ...summary, cursor: `${roomId}:${anchor}`, captions, ...(nextPage && { nextPage }) } };
      }
      return { value: { ...summary, participation: actor.host ? 'host' : 'approved',
        ...(actor.host || designated ? { captureStatus: {
          designated, claimed: Boolean(capture), leaseUntil: summary.capturing ? capture?.lease ?? null : null,
          lastReceiptSeq
        } } : {}),
        ...(actor.host ? { capturerId: room.capturer, members: room.members.map(member => ({
          id: member.id, name: member.name, status: member.status,
          consentConfirmed: member.consent === room.consentVersion && now < member.expires
        })) } :
          { memberId: actor.id }) } };
    });
  }

  async function mutate(roomId: string, identity: RequestIdentity, action: string, raw: unknown) {
    if (!Object.hasOwn(actions, action)) reject(404, 'not-found');
    const name = action as Action;
    const input = schema(operation, raw);
    const data = schema(actions[name], input.data);
    const fingerprint = digest(JSON.stringify([name, input.expectedVersion, data]));
    const capability = name === 'invite' || name === 'pair' ? mac(identity.credential, `${name}:${roomId}:${input.opId}`).slice(0, 32) : '';
    const ending = name === 'state' && (data as z.output<typeof actions.state>).action === 'end';
    return store.transact<object>([...roomKeys(roomId), sessionKey(identity.credential),
      ...(ending ? [aiKey(roomId), minutesKey(roomId)] : [])], records => {
      const now = clock();
      const priorLedger = records.get(ledgerKey(roomId)) as RetentionRecord | undefined;
      if (name === 'delete' && priorLedger?.requested) {
        const principal = hostSession(records, identity, now, true);
        const ownsDeletion = 'owner' in priorLedger ? principal.id === priorLedger.owner :
          priorLedger.ownerProof === deletionOwnerProof(roomId, principal.id);
        if (principal.role !== 'host' || !ownsDeletion) reject(403, 'forbidden');
        return { value: { state: 'quarantined', deleted: priorLedger.deleted } };
      }
      const { room, ledger } = currentRoom(records, roomId, now);
      const actor = caller(records, room, identity, now, true);
      if ((hostOnly.has(name) && !actor.host) || actor.member?.status === 'waiting' && name !== 'leave') {
        reject(403, 'forbidden');
      }
      const previous = room.operations.find(op => op.actor === actor.id && op.id === input.opId);
      const output = (result: object) => ({ ...result, ...(capability ? { code: capability } : {}) });
      if (previous) {
        if (previous.hash !== fingerprint || name === 'invite' && (room.invite.hash !== digest(capability) || now >= room.invite.expires) ||
            name === 'pair' && (!room.pair || room.pair.hash !== digest(capability) || now >= room.pair.expires)) reject(409, 'conflict');
        return { value: output(previous.result) };
      }
      if (room.version !== input.expectedVersion) reject(409, 'conflict');
      const withdrawing = name === 'consent' && !(data as z.output<typeof actions.consent>).accept;
      if (room.state === 'ended' && name !== 'delete' && name !== 'leave' && !withdrawing) reject(409, 'conflict');
      const sideEffects: Record<string, object | null> = {};
      switch (name) {
        case 'settings':
          room.title = (data as z.output<typeof actions.settings>).title;
          break;
        case 'invite':
          room.invite = { hash: digest(capability), expires: Math.min(now + day, ledger.expires) };
          break;
        case 'approve':
        case 'revoke': {
          const member = room.members.find(value => value.id === (data as z.output<typeof actions.approve>).memberId);
          if (!member || member.status === 'revoked' || now >= member.expires ||
              (name === 'approve' && member.status !== 'waiting')) reject(409, 'conflict');
          const affectsConsent = name === 'approve' || member.status === 'approved';
          member.status = name === 'approve' ? 'approved' : 'revoked';
          if (member.id === room.capturer && name === 'revoke') room.capturer = null;
          if (affectsConsent) invalidateConsent(room);
          break;
        }
        case 'consent': {
          const consent = data as z.output<typeof actions.consent>;
          if (consent.version !== room.consentVersion) reject(409, 'conflict');
          if (!consent.accept) invalidateConsent(room);
          if (actor.member) actor.member.consent = consent.accept ? consent.version : 0;
          else room.hostConsent = consent.accept ? consent.version : 0;
          break;
        }
        case 'designate': {
          const { memberId } = data as z.output<typeof actions.designate>;
          if (memberId && !room.members.some(value => value.id === memberId && value.status === 'approved' && now < value.expires)) {
            reject(403, 'forbidden');
          }
          if (room.capturer !== (memberId ?? room.owner)) invalidateConsent(room);
          room.capturer = memberId ?? room.owner;
          break;
        }
        case 'explain':
          if (actor.id !== room.capturer || (data as z.output<typeof actions.explain>).version !== room.consentVersion) {
            reject(403, 'forbidden');
          }
          room.explainedVersion = room.consentVersion;
          break;
        case 'state': {
          const { action: transition } = data as z.output<typeof actions.state>;
          if (transition === 'start' || transition === 'resume') {
            if (room.state !== (transition === 'start' ? 'prepared' : 'paused')) reject(409, 'conflict');
            if (!room.capturer || room.explainedVersion !== room.consentVersion || room.hostConsent !== room.consentVersion ||
                room.members.some(member => member.status === 'approved' && (member.consent !== room.consentVersion ||
                  now >= member.expires))) reject(403, 'forbidden');
            room.state = 'active';
            room.startedAt ??= now;
            room.activeSince = now;
            room.generationStartCursor = room.cursor;
            ledger.generation = ++room.generation;
            room.captureConsentVersion = room.consentVersion;
          } else if (transition === 'pause') {
            if (room.state !== 'active') reject(409, 'conflict');
            if (renewConsentOnPause) invalidateConsent(room);
            else stopCapture(room);
          } else {
            stopCapture(room);
            room.state = 'ended';
            room.endedAt = now;
            if (room.generation > 0 && room.captureConsentVersion === room.consentVersion &&
                room.hostConsent === room.consentVersion && room.members.every(member =>
                  member.status !== 'approved' || member.consent === room.consentVersion && now < member.expires)) {
              room.minutesConsent = { purpose: 'minutes', version: room.consentVersion, generation: room.generation, endedAt: now };
            }
            for (const capture of room.captures) capture.lease = Math.min(now, capture.lease);
            const ai = records.get(aiKey(roomId)) as MeetingAi | undefined;
            if (ai) {
              for (const job of ai.jobs) if (job.state === 'running') {
                job.state = 'cancelled';
                job.reason = 'meeting-ended';
              }
              sideEffects[aiKey(roomId)] = ai;
            }
            sideEffects[minutesKey(roomId)] = { version: 1, state: 'queued' };
            if (room.invite.expires <= now) room.invite.hash = '';
            else room.invite.expires = now + hour;
            ledger.expires = now + 7 * day;
            ledger.nextAt = ledger.expires;
            for (const member of room.members) {
              if (member.status === 'approved' && member.expires > now) member.expires = ledger.expires;
            }
          }
          break;
        }
        case 'pair': {
          const { key } = data as z.output<typeof actions.pair>;
          publicKey(key);
          if (room.state !== 'active' || room.captures.some(value => value.generation === room.generation)) reject(409, 'conflict');
          room.pair = { hash: digest(capability), key, expires: now + 60_000 };
          break;
        }
        case 'leave':
          if (!actor.member) reject(403, 'forbidden');
          if (actor.member.status === 'approved') invalidateConsent(room);
          actor.member.status = 'revoked';
          if (room.capturer === actor.id) room.capturer = null;
          break;
        case 'delete':
          stopCapture(room);
          room.state = 'quarantined';
          ledger.requested = true;
          ledger.requestedAt = now;
          ledger.nextAt = now;
          break;
      }
      const result = { version: ++room.version, consentVersion: room.consentVersion, state: room.state, generation: room.generation };
      notify(room);
      room.operations.push({ actor: actor.id, id: input.opId, hash: fingerprint, result });
      if (room.operations.length > 256) room.operations.shift();
      return { value: output(result), writes: { ...sideEffects, [roomKey(roomId)]: room, [ledgerKey(roomId)]: ledger } };
    });
  }

  return { login, logout, create, join, view, mutate, reconnect };
}
