import type { Store } from '../apps/api/src/core/store';
import { memoryStore } from '../apps/api/src/core/store';
import { roomService } from '../apps/api/src/core/rooms';
import { captionService } from '../apps/api/src/core/captions';
import { lifecycleService } from '../apps/api/src/core/lifecycle';
import type { RequestIdentity } from '../apps/api/src/core/models';
import { reject, token } from '../apps/api/src/core/security';
import { caption, fixedNow } from '@kpn/test-fixtures';
import { syntheticCaptureClient } from '../scripts/synthetic-capture';

export const verifySynthetic = async (email: string, password: string) => {
  if (password !== 'synthetic-password') reject(401, 'unauthenticated');
  return { id: email, role: email === 'operator@example.invalid' ? 'operator' as const : 'host' as const };
};

export async function phaseOneFixture(store: Store = memoryStore(), startTime = fixedNow) {
  let now = startTime;
  const clock = () => now;
  const rooms = roomService(store, clock, verifySynthetic);
  const captions = captionService(store, clock);
  const lifecycle = lifecycleService(store, clock);
  const login = (email: string) => rooms.login({ email, password: 'synthetic-password' });
  const host = await login('host@example.invalid');
  const operator = await login('operator@example.invalid');
  const outsider = await login('host-two@example.invalid');
  const { roomId, invite } = await rooms.create(host, { title: '架空会議', opId: token() });
  const status = async (actor = host) => await rooms.view(roomId, actor, 'status') as {
    version: number; consentVersion: number; state: string; cursor: string; generation: number; endedAt: number | null
  };
  async function operate(actor: RequestIdentity, action: string, data: object) {
    const expectedVersion = (await status()).version;
    return await rooms.mutate(roomId, actor, action, { expectedVersion, opId: token(), data }) as { code?: string };
  }
  const join = () => rooms.join({ roomId, code: invite, displayName: '合成話者' });
  async function prepare(action: 'start' | 'resume' = 'start', members: RequestIdentity[] = []) {
    if (action === 'start') await operate(host, 'designate', { memberId: null });
    const version = (await status()).consentVersion;
    for (const actor of [host, ...members]) await operate(actor, 'consent', { version, accept: true });
    await operate(host, 'explain', { version, confirmed: true });
    await operate(host, 'state', { action });
  }
  async function pair() {
    const client = syntheticCaptureClient();
    const { code } = await operate(host, 'pair', { key: client.key });
    const generation = (await status()).generation;
    const claim = { generation };
    const signed = client.request(`/api/capture/${roomId}/claim`, code!, claim, now);
    const grant = await captions.submit(roomId, 'claim', code!, signed.proof, signed.raw) as {
      credential: string; sessionId: string; generation: number
    };
    const event = (patch: Parameters<typeof caption>[0] = {}) => caption({ meetingId: roomId, sessionId: grant.sessionId, ...patch });
    async function send(events: ReturnType<typeof caption>[], nonce?: string) {
      const body = { sessionId: grant.sessionId, generation, events };
      const message = client.request(`/api/capture/${roomId}/batch`, grant.credential, body, now, nonce);
      return await captions.submit(roomId, 'batch', grant.credential, message.proof, message.raw) as {
        accepted: number; acks: { status: string }[]; missing: { from: number; to: number }[]
      };
    }
    return { event, send, grant, client, claim, signed, code };
  }
  return { store, rooms, captions, lifecycle, host, operator, outsider, roomId, invite, status, operate, join, prepare,
    pair, clock, advance: (ms: number) => { now += ms; } };
}
