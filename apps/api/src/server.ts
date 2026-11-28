import { safeLog } from './http';
import { coreServer } from './core/http';
import { firestoreStore } from './core/store';
import { assertLocalEnvironment, local } from './local-config';

try {
  assertLocalEnvironment(process.env);
  coreServer(firestoreStore(), {
    syntheticExtension: process.env.KPN_P5A_SYNTHETIC_EXTENSION === '1',
    isolatedRecovery: process.env.KPN_ISOLATED_RECOVERY === '1'
  }).on('error', () => {
    safeLog('unexpected-error');
    process.exitCode = 1;
  }).listen(local.apiPort, local.apiHost);
} catch {
  safeLog('unexpected-error');
  process.exitCode = 1;
}
