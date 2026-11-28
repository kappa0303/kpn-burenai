// Browser tests use the actual Phase 1 routes and authorization with an ephemeral store.
import { coreServer } from '../../apps/api/src/core/http';
import { memoryStore } from '../../apps/api/src/core/store';
import { verifySynthetic } from '../p1-fixture';

coreServer(memoryStore(), {
  account: verifySynthetic, syntheticExtension: process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1', log: () => undefined
}).listen(8787, '127.0.0.1');
