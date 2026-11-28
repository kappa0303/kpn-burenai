// Browser tests use the same router in both the memory and Firebase runs.
import { appendFileSync } from 'node:fs';
import { coreServer } from '../../apps/api/src/core/http';
import { firestoreStore, memoryStore } from '../../apps/api/src/core/store';
import { verifySynthetic } from '../p1-fixture';

const firestore = process.env.KPN_UI_STORE === 'firestore';
const telemetry = process.env.KPN_UI_TELEMETRY;
let clockOffset = 0;
const server = coreServer(firestore ? firestoreStore() : memoryStore(), {
  ...(firestore ? {} : { account: verifySynthetic }),
  syntheticExtension: process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1',
  clock: () => Date.now() + clockOffset, log: () => undefined
});
if (telemetry) {
  process.once('SIGUSR2', () => { clockOffset = 7 * 24 * 60 * 60_000; });
  let dropAck = true;
  let previousNonce: string | undefined;
  server.prependListener('request', (request, response) => {
    const action = /^\/api\/(?:rooms|capture|admin\/deletion)\/[A-Za-z0-9_-]+\/([a-z-]+)(?:\?|$)/
      .exec(request.url ?? '')?.[1] ?? (request.url?.startsWith('/api/admin/deletion/') ? 'delete-worker' : undefined);
    if (!action) return;
    const nonce = request.headers['x-capture-nonce'];
    const repeatedTransportNonce = typeof nonce === 'string' && nonce === previousNonce;
    if (typeof nonce === 'string') previousNonce = nonce;
    const start = performance.now();
    const end = response.end;
    response.end = (...args: unknown[]) => {
      const dropped = dropAck && action === 'batch' && request.method === 'POST' && response.statusCode === 200;
      if (dropped) dropAck = false;
      appendFileSync(telemetry, JSON.stringify({ at: Date.now(), action, method: request.method,
        status: response.statusCode, bytes: typeof args[0] === 'string' ? Buffer.byteLength(args[0]) : 0,
        ms: Math.round((performance.now() - start) * 100) / 100, dropped, repeatedTransportNonce }) + '\n');
      if (!dropped) return Reflect.apply(end, response, args);
      // Begin the HTTP response but truncate its body. Closing before any bytes
      // reach Chromium can trigger a transparent replay of the original POST.
      response.write('{"acks":');
      setTimeout(() => response.destroy(), 50);
      return response;
    };
  });
}
server.listen(8787, '127.0.0.1');
