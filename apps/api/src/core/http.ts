import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { id } from '@kpn/contracts';
import type { Clock } from '@kpn/contracts';
import { safeLog } from '../http';
import type { SafeLogger } from '../http';
import { privateMeetingAi } from './ai-private';
import { realAiBudgetSummary } from './real-ai-budget';
import { sharedMeetingAi } from './ai-shared';
import { captionService } from './captions';
import { recoveryIsolationKey } from './recovery';
import { clearRoomCredentials, retentionService } from './retention';
import { lifecycleService } from './lifecycle';
import { minutesService } from './minutes';
import type { Ledger, Room, RequestIdentity } from './models';
import { roomService, schema, roomKeys, ledgerKey, roomKey, notify, stopCapture, invalidateConsent } from './rooms';
import { emulatorAccount, equal, Refused, reject } from './security';
import type { VerifyAccount } from './security';
import type { MeetingPrivateProvider, MeetingSharedProvider } from '@kpn/contracts';
import type { Store } from './store';

const localOrigin = 'http://127.0.0.1:5173';
const localCookie = 'kpn_local_session';
const maxBody = 65_536;

function identity(request: IncomingMessage, cookie: string): RequestIdentity {
  const cookies = (request.headers.cookie ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(cookie + '='));
  const credential = cookies.length === 1 ? cookies[0]!.slice(cookie.length + 1) : '';
  if (!/^[A-Za-z0-9_-]{32}$/.test(credential)) reject(401, 'unauthenticated');
  const csrf = request.headers['x-csrf-token'];
  return { credential, csrf: typeof csrf === 'string' ? csrf : undefined };
}

function readJson(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    reject(400, 'invalid-input');
  }
  if (Number(request.headers['content-length']) > maxBody) reject(413, 'limit');
  return new Promise<{ raw: string; data: unknown }>((resolve, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBody) {
        chunks.length = 0;
        fail(new Refused(413, 'limit'));
      } else {
        chunks.push(chunk);
      }
    });
    request.once('end', () => {
      if (size > maxBody) return;
      try {
        // Keep an initial BOM in the decoded text so JSON parsing rejects it.
        // A successful UTF-8 decode must round-trip the signed request bytes.
        const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
        resolve({ raw, data: JSON.parse(raw) as unknown });
      } catch {
        fail(new Refused(400, 'invalid-input'));
      }
    });
    request.once('aborted', () => fail(new Refused(400, 'invalid-input')));
    request.once('error', () => fail(new Refused(400, 'invalid-input')));
  });
}

function send(response: ServerResponse, status: number, data: object) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer' });
  response.end(JSON.stringify(data));
}

export function coreServer(store: Store, {
  clock = Date.now, account = emulatorAccount, log = safeLog, autoMaintenance = true, privateSaveMs = 300_000,
  syntheticExtension = false, isolatedRecovery = false, providers, webOrigin = localOrigin, secureCookies = false, captureExtensionId, maintenanceToken, realBudgetLimit, realMinutesBudgetLimit
}: {
  clock?: Clock; account?: VerifyAccount; log?: SafeLogger; autoMaintenance?: boolean; privateSaveMs?: number;
  syntheticExtension?: boolean; isolatedRecovery?: boolean;
  providers?: { private: MeetingPrivateProvider; shared: MeetingSharedProvider };
  webOrigin?: string; secureCookies?: boolean; captureExtensionId?: string; maintenanceToken?: string; realBudgetLimit?: number; realMinutesBudgetLimit?: number;
} = {}) {
  const origin = webOrigin;
  const hostingOrigin = origin === 'https://kpn-burenai.web.app' ||
    /^https:\/\/kpn-burenai--[a-z0-9-]+-[a-z0-9]+\.web\.app$/.test(origin);
  if (origin !== localOrigin && (!secureCookies || !hostingOrigin)) {
    throw new Error('invalid-web-origin');
  }
  if (syntheticExtension && origin !== localOrigin) throw new Error('invalid-extension-configuration');
  if (captureExtensionId && (origin === localOrigin || !/^[a-p]{32}$/.test(captureExtensionId))) {
    throw new Error('invalid-extension-configuration');
  }
  if (maintenanceToken && (origin === localOrigin || !/^[A-Za-z0-9_-]{43,128}$/.test(maintenanceToken))) {
    throw new Error('invalid-maintenance-configuration');
  }
  const cookieSecurity = secureCookies ? '; Secure' : '';
  const cookie = origin === localOrigin ? localCookie : '__session';
  const rooms = roomService(store, clock, account, privateSaveMs, syntheticExtension);
  const captions = captionService(store, clock);
  const lifecycle = lifecycleService(store, clock);
  const retention = retentionService(store, clock);
  let credentialCursor: string | undefined;
  let legacySessionsPending = Boolean(store.listLegacySessions);
  let nextCredentialSweep = -Infinity;
  let credentialsReaped = 0;
  const privateAi = privateMeetingAi(store, clock, providers?.private);
  const sharedAi = sharedMeetingAi(store, clock, providers?.shared);
  const minutes = minutesService(store, clock, providers?.shared);
  let checkedIsolation: Promise<boolean> | undefined;
  function isolated() {
    if (isolatedRecovery) return Promise.resolve(true);
    checkedIsolation ??= store.transact([recoveryIsolationKey], records => ({
      value: Boolean(records.get(recoveryIsolationKey))
    })).catch(() => {
      checkedIsolation = undefined;
      return true;
    });
    return checkedIsolation;
  }
  let ticking = false;
  let ledgerIndexing = Boolean(store.listLegacySessions);
  let workerCursor: string | undefined;
  const tick = async () => {
    if (ticking || !store.listLedgers) return false;
    ticking = true;
    let failed = false;
    try {
      if (await isolated()) return false;
      if (clock() >= nextCredentialSweep) {
        nextCredentialSweep = clock() + 60_000;
        try {
          credentialsReaped += await retention.reapSessions();
          if (legacySessionsPending) {
            const migration = await retention.migrateSessions(credentialCursor);
            credentialsReaped += migration.removed;
            credentialCursor = migration.cursor;
            legacySessionsPending = Boolean(credentialCursor);
          }
        } catch { failed = true; log('unexpected-error'); }
      }
      const page = await store.listLedgers(workerCursor);
      workerCursor = page.cursor;
      const unindexed = new Set(page.unindexed);
      for (const roomId of page.ids) {
        try {
          const decision = await store.transact(roomKeys(roomId), records => {
            const now = clock();
            const ledger = records.get(ledgerKey(roomId)) as Ledger | undefined;
            if (!ledger) return { value: { action: 'none', reaped: 0 } };
            if (ledger.deleted) return { value: { action: 'owner' in ledger ? 'retention' : 'none', reaped: 0 } };
            const writes: Record<string, object> = {};
            if (unindexed.has(roomId)) writes[ledgerKey(roomId)] = ledger;
            if (ledger.requested || ledger.expires <= now) {
              return { value: { action: ledger.nextAt <= now && (!ledger.lease || ledger.lease.until <= now) ? 'delete' : 'none', reaped: 0 }, writes };
            }
            const room = records.get(roomKey(roomId)) as Room | undefined;
            if (!room || room.recoveryHold || room.state === 'quarantined') return { value: { action: 'none', reaped: 0 }, writes };
            const reaped = clearRoomCredentials(room, now);
            if (reaped) writes[roomKey(roomId)] = room;
            if (room.state === 'ended') return { value: { action: 'minutes', reaped }, writes };
            if (room.state !== 'active') return { value: { action: 'none', reaped }, writes };
            const currentCapture = room.captures.find(capture => capture.generation === room.generation);
            const latest = currentCapture && (currentCapture.lastCaptionAt ?? room.activeSince ?? now);
            if (currentCapture && (currentCapture.lease <= now || currentCapture.expires <= now) ||
                room.activeSince !== undefined && now - room.activeSince >= 60 * 60_000 && !currentCapture ||
                latest !== undefined && now - latest >= 60 * 60_000 ||
                room.startedAt !== undefined && now - room.startedAt >= 4 * 60 * 60_000) {
              if (syntheticExtension) invalidateConsent(room);
              else stopCapture(room);
              room.version++;
              notify(room);
              return { value: { action: 'none', reaped }, writes: { ...writes, [roomKey(roomId)]: room } };
            }
            return { value: { action: 'periodic', reaped }, writes };
          });
          const { action, reaped } = decision;
          credentialsReaped += reaped;
          if (action === 'delete') await lifecycle.deleteRoom(undefined, roomId);
          if (action === 'retention') await retention.reapRoom(roomId);
          if (action === 'minutes') await minutes.process(roomId);
          if (action === 'periodic') await sharedAi.runPeriodic(roomId);
        } catch (error) {
          failed = true;
          if (!(error instanceof Refused)) log('unexpected-error');
        }
      }
      if (!workerCursor) ledgerIndexing = false;
      return !failed;
    } catch { log('unexpected-error'); return false; }
    finally { ticking = false; }
  };
  const attempts = new Map<string, { until: number; count: number }>();

  async function route(request: IncomingMessage, response: ServerResponse): Promise<object> {
    if (request.url === '/internal/maintenance' && request.method === 'POST' && maintenanceToken) {
      const supplied = /^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(request.headers.authorization ?? '')?.[1];
      if (!supplied || !equal(supplied, maintenanceToken)) reject(403, 'forbidden');
      if (!await tick()) reject(503, 'unavailable');
      return { status: 'processed' };
    }
    if (await isolated()) reject(503, 'unavailable');
    const target = request.url ?? '';
    if (!target.startsWith('/') || target.startsWith('//') || target.includes('\\')) reject(404, 'not-found');
    const url = new URL(target, origin);
    const path = url.pathname;
    const room = /^\/api\/rooms\/([A-Za-z0-9_-]{1,128})\/([a-z-]+)$/.exec(path);
    const capture = /^\/api\/capture\/([A-Za-z0-9_-]{1,128})\/(claim|lease|rotate|batch)$/.exec(path);
    const requestedOrigin = request.headers.origin;
    const extensionOrigin = typeof requestedOrigin === 'string' && (
      Boolean(captureExtensionId && requestedOrigin === `chrome-extension://${captureExtensionId}`) ||
      syntheticExtension && request.socket.localAddress === '127.0.0.1' && request.socket.remoteAddress === '127.0.0.1' &&
        /^chrome-extension:\/\/[a-p]{32}$/.test(requestedOrigin));
    if (extensionOrigin && path === target && (capture || path === '/api/health')) {
      response.setHeader('Access-Control-Allow-Origin', requestedOrigin);
      response.setHeader('Vary', 'Origin');
    }
    if (request.method === 'GET' && target === '/api/health') {
      log('health');
      return { status: 'ok', mode: origin === localOrigin ? 'local' : 'cloud', ai: providers ? 'configured' : 'mock',
        ...(syntheticExtension ? { extension: 'synthetic-p5a' } : captureExtensionId ? { extension: 'paired' } : {}) };
    }
    if (request.method === 'OPTIONS' && capture && path === target) {
      if (!extensionOrigin || request.headers.cookie !== undefined ||
          request.headers['access-control-request-method'] !== 'POST') reject(403, 'forbidden');
      response.setHeader('Access-Control-Allow-Methods', 'POST');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Capture-Time, X-Capture-Nonce, X-Capture-Signature');
      return {};
    }
    const reservation = /^\/api\/admin\/budget\/reservations\/([A-Za-z0-9_-]{1,128})$/.exec(path);
    const deletion = /^\/api\/admin\/deletion\/([A-Za-z0-9_-]{1,128})$/.exec(path);
    if (request.method === 'GET') {
      if (request.headers.origin && request.headers.origin !== origin) reject(403, 'forbidden');
      if (path === '/api/admin/deletion') return { ...await lifecycle.report(identity(request, cookie)), credentialsReaped,
        recovery: 'normal-synthetic', indexing: ledgerIndexing || legacySessionsPending };
      if (room?.[2] === 'minutes' && !url.search) return minutes.access(room[1]!, identity(request, cookie), 'read');
      if (reservation && !url.search) return lifecycle.budget(identity(request, cookie), 'lookup', reservation[1]);
      if (path === '/api/admin/budget') {
        const budget = await lifecycle.budget(identity(request, cookie), 'view');
        if (realBudgetLimit === undefined) return budget;
        return { ...budget, realAi: await realAiBudgetSummary(store, clock, realBudgetLimit),
          ...(realMinutesBudgetLimit === undefined ? {} : { realAiMinutes: await realAiBudgetSummary(store, clock, realMinutesBudgetLimit, 'minutes') }) };
      }
      if (room && (room[2] === 'status' || room[2] === 'snapshot' || room[2] === 'sync')) {
        const asOf = url.searchParams.getAll(room[2] === 'snapshot' ? 'page' : 'after');
        if (room[2] === 'sync' ? asOf.length !== 1 || url.searchParams.size !== 1 : room[2] === 'snapshot' ? url.searchParams.size !== asOf.length || asOf.length > 1 : url.searchParams.size !== 0) {
          reject(400, 'invalid-input');
        }
        return rooms.view(room[1]!, identity(request, cookie), room[2], asOf[0]);
      }
      if (room && ['timeline', 'agenda', 'shared', 'ai-job', 'ai-limits'].includes(room[2]!)) {
        const action = room[2]!;
        const compact = action === 'timeline' && url.searchParams.get('view') === 'compact';
        if (url.searchParams.size !== (action === 'ai-job' || compact ? 1 : 0)) reject(400, 'invalid-input');
        return sharedAi.read(room[1]!, identity(request, cookie), action, action === 'timeline' ? { compact } : { id: url.searchParams.get('id') });
      }
      return reject(404, 'not-found');
    }
    if (request.method !== 'POST' || url.search || path !== target) reject(404, 'not-found');
    if (capture ? (request.headers.origin !== undefined && !extensionOrigin) || request.headers.cookie !== undefined :
        request.headers.origin !== origin) reject(403, 'forbidden');
    const limited = path === '/api/auth/login' ? 'login' : path === '/api/join' ? 'join' : capture ? 'capture' : 'write';
    const now = clock();
    const rateKey = `${request.socket.remoteAddress ?? 'unknown'}:${limited}`;
    const history = attempts.get(rateKey);
    const rate = history && history.until > now ? history : { until: now + 60_000, count: 0 };
    if (++rate.count > ({ login: 12, join: 30, capture: 300, write: 240 }[limited])) reject(429, 'limit');
    attempts.set(rateKey, rate);
    // Private dispatch has its own handler and no shared AI entry point.
    if (room?.[2] === 'private') {
      const actor = identity(request, cookie);
      return privateAi(room[1]!, actor, (await readJson(request)).data);
    }
    const { raw, data } = await readJson(request);
    if (capture) {
      const bearer = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(request.headers.authorization ?? '')?.[1];
      if (!bearer) reject(401, 'unauthenticated');
      const stamp = request.headers['x-capture-time'];
      return captions.submit(capture[1]!, capture[2] as 'claim' | 'lease' | 'rotate' | 'batch', bearer, {
        timestamp: typeof stamp === 'string' && /^\d{1,16}$/.test(stamp) ? Number(stamp) : null,
        nonce: request.headers['x-capture-nonce'], signature: request.headers['x-capture-signature']
      }, raw);
    }
    if (path === '/api/auth/login' || path === '/api/join') {
      const { credential, csrf, ...result } = path === '/api/join' ? await rooms.join(data) : await rooms.login(data);
      response.setHeader('Set-Cookie', `${cookie}=${credential}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${path === '/api/join' ? 691200 : 28800}${cookieSecurity}`);
      return { ...result, csrf };
    }
    const actor = identity(request, cookie);
    if (path === '/api/auth/logout') {
      const outcome = await rooms.logout(actor);
      response.setHeader('Set-Cookie', `${cookie}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0${cookieSecurity}`);
      return outcome;
    }
    if (path === '/api/rooms') return rooms.create(actor, data);
    if (room?.[2] === 'reconnect') {
      schema(z.strictObject({}), data);
      return rooms.reconnect(room[1]!, actor);
    }
    if (room) {
      const [ , roomId, action ] = room;
      if (action === 'support' || action === 'shared') return sharedAi.execute(roomId!, actor, action, data);
      if (action === 'agenda' || action === 'share') return sharedAi.edit(roomId!, actor, action, data);
      if (action === 'minutes' || action === 'minutes-regenerate') {
        return minutes.access(roomId!, actor, action === 'minutes' ? 'edit' : 'regenerate', data);
      }
      if (action === 'evidence') return sharedAi.read(roomId!, actor, action, data);
    }
    if (room) {
      const roomId = schema(id, room[1]);
      return rooms.mutate(roomId, actor, room[2]!, data);
    }
    if (path === '/api/admin/budget/reserve') return lifecycle.budget(actor, 'reserve', data);
    if (path === '/api/admin/budget/migrate') return lifecycle.budget(actor, 'migrate');
    if (path === '/api/admin/budget/settings') return lifecycle.budget(actor, 'settings', data);
    if (path === '/api/admin/budget/settle') return lifecycle.budget(actor, 'settle', data);
    if (deletion) return lifecycle.deleteRoom(actor, deletion[1]!);
    return reject(404, 'not-found');
  }

  const server = createServer({ requestTimeout: 15_000, headersTimeout: 8_000, maxHeaderSize: 8192 }, (request, response) => {
    void route(request, response).then(data => send(response, 200, data)).catch(error => {
      request.resume();
      if (error instanceof Refused) {
        log('denied');
        send(response, error.status, { error: error.code });
      } else {
        log('unexpected-error');
        send(response, 503, { error: 'unavailable' });
      }
    });
  });
  if (autoMaintenance && !isolatedRecovery) {
    const timer = setInterval(() => { void tick(); }, 1000).unref();
    server.once('close', () => clearInterval(timer));
  }
  return Object.assign(server, { runMaintenance: tick });
}
