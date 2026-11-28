import type { Clock } from '@kpn/contracts';
import type { HostSession, Ledger, Room, Tombstone } from './models';
import { aiKey, deletionOwnerProof, hour, ledgerKey, minutesKey, roomKey } from './rooms';
import { captionCollection } from './caption-storage';
import type { Store, TransactionReads } from './store';

export const maintenancePage = 50;

// Deleted IDs can still be replayed by the creating session, whose lifetime is at most eight hours.
export const minimumTombstoneAge = 8 * hour;
export type RecoveryWindow = {
  minimumAgeMs: number;
  // Confirm all recoverable copies containing pre-deletion data are gone.
  // This policy is only supplied explicitly in synthetic/offline maintenance.
  copiesExpired(roomId: string, deletedAt: number): boolean;
};

export function clearRoomCredentials(room: Room, now: number) {
  let count = 0;
  if (room.invite.hash && now >= room.invite.expires) {
    room.invite.hash = '';
    count++;
  }
  if (room.pair && now >= room.pair.expires) {
    room.pair = null;
    count++;
  }
  for (const member of room.members) {
    if (member.credential && (member.status === 'revoked' || now >= member.expires)) {
      member.credential = '';
      member.csrf = '';
      count++;
    }
  }
  // The capture ID and generation are required by snapshot/evidence and receipt history.
  // A stopped lease alone still permits an authenticated repeat of a durable ACK.
  for (const capture of room.captures) {
    if (capture.credential && now >= capture.expires) {
      capture.credential = '';
      capture.key = '';
      capture.nonces = [];
      count++;
    }
  }
  return count;
}

export function retentionService(store: Store, clock: Clock) {
  async function reapSessions() {
    if (!store.dueSessions) return 0;
    const keys = await store.dueSessions(clock(), maintenancePage);
    if (!keys.length) return 0;
    return sweepSessions(keys, false);
  }

  function sweepSessions(keys: string[], migrate: boolean) {
    return store.transact(keys, records => {
      const now = clock();
      let removed = 0;
      const writes: Record<string, HostSession | null> = {};
      for (const key of keys) {
        const session = records.get(key) as HostSession | undefined;
        if (!session) continue;
        if (session.revoked || !Number.isFinite(session.expires) || session.expires <= now) {
          writes[key] = null;
          removed++;
        } else if (migrate) writes[key] = session;
      }
      return { value: removed, writes };
    });
  }

  async function migrateSessions(cursor?: string) {
    const page = await store.listLegacySessions?.(cursor);
    const removed = page?.keys.length ? await sweepSessions(page.keys, true) : 0;
    return { cursor: page?.cursor, removed };
  }

  function reapRoom(roomId: string) {
    const key = roomKey(roomId);
    const control = ledgerKey(roomId);
    return store.transact([key, control], records => {
      const ledger = records.get(control) as Ledger | undefined;
      const room = records.get(key) as Room | undefined;
      const now = clock();
      if (!ledger) return { value: 0 };
      if (ledger.deleted) {
        // Start the retention clock at migration for legacy tombstones of unknown age.
        if (!('owner' in ledger) || room) return { value: 0 };
        const tombstone: Tombstone = { deleted: true, requested: true, deletedAt: now,
          generation: ledger.generation, ownerProof: deletionOwnerProof(roomId, ledger.owner) };
        return { value: 0, writes: { [control]: tombstone } };
      }
      if (!room || ledger.requested || ledger.expires <= now || room.state === 'quarantined') return { value: 0 };
      const count = clearRoomCredentials(room, now);
      return { value: count, ...(count > 0 && { writes: { [key]: room } }) };
    });
  }

  function validWindow(window: RecoveryWindow) {
    return Number.isSafeInteger(window.minimumAgeMs) && window.minimumAgeMs >= minimumTombstoneAge;
  }

  async function reapTombstone(roomId: string, window: RecoveryWindow) {
    if (!validWindow(window)) return 0;
    const key = ledgerKey(roomId);
    const body = roomKey(roomId);
    return store.transact([key, body], (records, reads) => {
      const tombstone = records.get(key) as Tombstone | undefined;
      if (!tombstone?.deleted || records.get(body) || !Number.isFinite(tombstone.deletedAt) ||
          clock() - tombstone.deletedAt < window.minimumAgeMs ||
          !window.copiesExpired(roomId, tombstone.deletedAt)) return { value: 0 };
      return verifyEmpty(roomId, key, reads);
    });
  }

  async function reapTombstones(window: RecoveryWindow) {
    if (!store.dueTombstones || !validWindow(window)) return 0;
    const keys = await store.dueTombstones(clock() - window.minimumAgeMs, maintenancePage);
    let removed = 0;
    for (const key of keys) removed += await reapTombstone(key.slice('ledgers/'.length), window);
    return removed;
  }

  return { reapSessions, migrateSessions, reapRoom, reapTombstone, reapTombstones };
}

async function verifyEmpty(roomId: string, key: string, reads: TransactionReads) {
  const records = await reads.get([aiKey(roomId), minutesKey(roomId)]);
  if ([...records.values()].some(Boolean) ||
      (await reads.page(captionCollection(roomId), { limit: 1, keysOnly: true })).size) return { value: 0 };
  return { value: 1, writes: { [key]: null } };
}
