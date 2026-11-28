// Browser tests use the same router in both the memory and Firebase runs.
import { appendFileSync } from 'node:fs';
import { coreServer } from '../../apps/api/src/core/http';
import { firestoreStore, memoryStore } from '../../apps/api/src/core/store';
import { verifySynthetic } from '../p1-fixture';

const firestore = process.env.KPN_UI_STORE === 'firestore';
const telemetry = process.env.KPN_UI_TELEMETRY;
const server = coreServer(firestore ? firestoreStore() : memoryStore(), {
  ...(firestore ? {} : { account: verifySynthetic }),
  syntheticExtension: process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1', log: () => undefined
});
if (telemetry) {
  let dropAck = true;
  server.prependListener('request', (request, response) => {
    const action = /^\/api\/(?:rooms|capture|admin\/deletion)\/[A-Za-z0-9_-]+\/([a-z-]+)(?:\?|$)/
      .exec(request.url ?? '')?.[1] ?? (request.url?.startsWith('/api/admin/deletion/') ? 'delete-worker' : undefined);
    if (!action) return;
    const start = performance.now();
    const end = response.end;
    response.end = (...args: unknown[]) => {
      const dropped = dropAck && action === 'batch' && request.method === 'POST' && response.statusCode === 200;
      if (dropped) dropAck = false;
      appendFileSync(telemetry, JSON.stringify({ at: Date.now(), action, method: request.method,
        status: response.statusCode, bytes: typeof args[0] === 'string' ? Buffer.byteLength(args[0]) : 0,
        ms: Math.round((performance.now() - start) * 100) / 100, dropped }) + '\n');
      // Fail the transport after the real router has completed its commit.
      return dropped ? response.destroy() : Reflect.apply(end, response, args);
    };
  });
}
server.listen(8787, '127.0.0.1');
