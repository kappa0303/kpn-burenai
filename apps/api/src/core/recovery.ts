import type { Clock } from '@kpn/contracts';
import { lifecycleService } from './lifecycle';
import type { Ledger, Room } from './models';
import { aiKey, ledgerKey, minutesKey, roomKey, roomKeys } from './rooms';
import type { Store } from './store';

export const recoveryIsolationKey = 'control/recovery';

export type RecoveryAuthority = {
  read(roomId: string): Promise<{
    roomId: string; expires: number; deleted: boolean; generation: number;
    version: number; consentVersion: number;
  } | undefined>;
};

// Offline only. The caller supplies a dedicated isolated copy and a source outside
// that copy. The process hosting it must keep isolatedRecovery set across restarts.
export function isolatedReconciler(copy: Store, authority: RecoveryAuthority, clock: Clock) {
  const lifecycle = lifecycleService(copy, clock);
  async function seal() {
    return copy.transact([recoveryIsolationKey], records => ({
      value: null, ...(!records.get(recoveryIsolationKey) && { writes: { [recoveryIsolationKey]: { isolated: true } } })
    }));
  }
  async function reconcile(roomId: string) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)) return 'blocked';
    await seal();
    const decision = await copy.transact([...roomKeys(roomId), aiKey(roomId), minutesKey(roomId)], async records => {
      const room = records.get(roomKey(roomId)) as Room | undefined;
      const old = records.get(ledgerKey(roomId)) as Ledger | undefined;
      let trusted;
      try { trusted = await authority.read(roomId); } catch { return { value: 'blocked' as const }; }
      const now = clock();
      if (!trusted || trusted.roomId !== roomId || !Number.isFinite(trusted.expires) ||
          !Number.isFinite(now) || typeof trusted.deleted !== 'boolean' ||
          !Number.isSafeInteger(trusted.generation) || trusted.generation < 0 ||
          !Number.isSafeInteger(trusted.version) || !Number.isSafeInteger(trusted.consentVersion)) return { value: 'blocked' as const };

      if (trusted.deleted || trusted.expires <= now || old?.deleted || old?.requested || room?.state === 'quarantined') {
        // Enumerate again even if the restored copy includes an apparent deletion completion.
        const ledger: Ledger = { owner: room?.owner ?? '', expires: trusted.expires,
          generation: trusted.generation, requested: true, deleted: false,
          attempts: old?.attempts ?? 0, requestedAt: old?.requestedAt ?? now,
          nextAt: old?.requested && !old.deleted ? old.nextAt : now,
          ...(old?.lease && { lease: old.lease }) };
        return { value: 'purge' as const, writes: { [ledgerKey(roomId)]: ledger } };
      }

      if (!room || !old || room.id !== roomId || room.owner !== old.owner || room.captionStorage !== 2 ||
          old.expires !== trusted.expires || old.generation !== trusted.generation ||
          room.generation !== trusted.generation || room.version !== trusted.version ||
          room.consentVersion !== trusted.consentVersion || room.state !== 'ended') return { value: 'blocked' as const };

      room.recoveryHold = true;
      room.invite.hash = '';
      room.pair = null;
      room.capturer = null;
      room.hostConsent = 0;
      delete room.captureConsentVersion;
      delete room.minutesConsent;
      room.explainedVersion = 0;
      room.operations = [];
      room.changes = [];
      for (const member of room.members) {
        member.credential = '';
        member.csrf = '';
        member.status = 'revoked';
        member.consent = 0;
      }
      for (const capture of room.captures) {
        capture.credential = '';
        capture.key = '';
        capture.lease = 0;
        capture.nonces = [];
      }
      return { value: 'review-required' as const, writes: {
        [roomKey(roomId)]: room, [aiKey(roomId)]: null, [minutesKey(roomId)]: null
      } };
    });
    if (decision !== 'purge') return decision;
    await lifecycle.deleteRoom(undefined, roomId);
    return 'purged';
  }
  return { seal, reconcile };
}
