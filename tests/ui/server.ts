// Browser tests use the actual Phase 1 routes and authorization with an ephemeral store.
import { coreServer } from '../../apps/api/src/core/http';
import { memoryStore } from '../../apps/api/src/core/store';
import { verifySynthetic } from '../p1-fixture';

const server = coreServer(memoryStore(), {
  account: verifySynthetic, syntheticExtension: process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1', log: () => undefined
});
if (process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1') {
  server.on('request', (request, response) => {
    const action = /^\/api\/capture\/[A-Za-z0-9_-]+\/(claim|lease|rotate|batch)$/.exec(request.url ?? '')?.[1];
    if (action && (request.method === 'POST' || request.method === 'OPTIONS')) {
      response.on('finish', () => console.info('Synthetic capture', request.method, action, response.statusCode));
    }
  });
}
server.listen(8787, '127.0.0.1');
