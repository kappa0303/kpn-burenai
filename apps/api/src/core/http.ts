import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { id } from '@kpn/contracts';
import type { Clock } from '@kpn/contracts';
import { safeLog } from '../http';
import type { SafeLogger } from '../http';
import { captionService } from './captions';
import { lifecycleService } from './lifecycle';
import type { RequestIdentity } from './models';
import { roomService, schema } from './rooms';
import { emulatorAccount, Refused, reject } from './security';
import type { VerifyAccount } from './security';
import type { Store } from './store';

const origin = 'http://127.0.0.1:5173';
const cookie = 'kpn_local_session';
const maxBody = 65_536;

function identity(request: IncomingMessage): RequestIdentity {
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
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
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

export function coreServer(store: Store, { clock = Date.now, account = emulatorAccount, log = safeLog }:
  { clock?: Clock; account?: VerifyAccount; log?: SafeLogger } = {}) {
  const rooms = roomService(store, clock, account);
  const captions = captionService(store, clock);
  const lifecycle = lifecycleService(store, clock);
  const attempts = new Map<string, { until: number; count: number }>();

  async function route(request: IncomingMessage, response: ServerResponse): Promise<object> {
    const target = request.url ?? '';
    if (!target.startsWith('/') || target.startsWith('//') || target.includes('\\')) reject(404, 'not-found');
    const url = new URL(target, origin);
    const path = url.pathname;
    if (request.method === 'GET' && target === '/api/health') {
      log('health');
      return { status: 'ok', mode: 'local', ai: 'mock' };
    }
    const room = /^\/api\/rooms\/([A-Za-z0-9_-]{1,128})\/([a-z-]+)$/.exec(path);
    const capture = /^\/api\/capture\/([A-Za-z0-9_-]{1,128})\/(claim|lease|rotate|batch)$/.exec(path);
    const deletion = /^\/api\/admin\/deletion\/([A-Za-z0-9_-]{1,128})$/.exec(path);
    if (request.method === 'GET') {
      if (request.headers.origin && request.headers.origin !== origin) reject(403, 'forbidden');
      if (path === '/api/admin/budget') return lifecycle.budget(identity(request), 'view');
      if (room && (room[2] === 'status' || room[2] === 'snapshot' || room[2] === 'sync')) {
        const asOf = url.searchParams.getAll('after');
        if (room[2] === 'sync' ? asOf.length !== 1 || url.searchParams.size !== 1 : url.searchParams.size !== 0) {
          reject(400, 'invalid-input');
        }
        return rooms.view(room[1]!, identity(request), room[2], asOf[0]);
      }
      return reject(404, 'not-found');
    }
    if (request.method !== 'POST' || url.search || path !== target) reject(404, 'not-found');
    if (capture ? request.headers.origin !== undefined || request.headers.cookie !== undefined :
        request.headers.origin !== origin) reject(403, 'forbidden');
    // A dedicated local route namespace is reserved for Phase 3. It never reads bodies or calls storage.
    if (room?.[2] === 'private') reject(404, 'not-found');
    const limited = path === '/api/auth/login' ? 'login' : path === '/api/join' ? 'join' : capture ? 'capture' : 'write';
    const now = clock();
    const rateKey = `${request.socket.remoteAddress ?? 'unknown'}:${limited}`;
    const history = attempts.get(rateKey);
    const rate = history && history.until > now ? history : { until: now + 60_000, count: 0 };
    if (++rate.count > ({ login: 12, join: 30, capture: 300, write: 240 }[limited])) reject(429, 'limit');
    attempts.set(rateKey, rate);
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
      response.setHeader('Set-Cookie', `${cookie}=${credential}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=28800`);
      return { ...result, csrf };
    }
    const actor = identity(request);
    if (path === '/api/auth/logout') {
      const outcome = await rooms.logout(actor);
      response.setHeader('Set-Cookie', `${cookie}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0`);
      return outcome;
    }
    if (path === '/api/rooms') return rooms.create(actor, data);
    if (room?.[2] === 'reconnect') {
      schema(z.strictObject({}), data);
      return rooms.reconnect(room[1]!, actor);
    }
    if (room) return rooms.mutate(schema(id, room[1]), actor, room[2]!, data);
    if (path === '/api/admin/budget/reserve') return lifecycle.budget(actor, 'reserve', data);
    if (path === '/api/admin/budget/settle') return lifecycle.budget(actor, 'settle', data);
    if (deletion) return lifecycle.deleteRoom(actor, deletion[1]!);
    return reject(404, 'not-found');
  }

  return createServer({ requestTimeout: 15_000, headersTimeout: 8_000, maxHeaderSize: 8192 }, (request, response) => {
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
}
