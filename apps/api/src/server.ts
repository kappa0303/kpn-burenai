import { safeLog } from './http';
import { coreServer } from './core/http';
import { firestoreStore } from './core/store';
import { assertLocalEnvironment, local } from './local-config';

try {
  assertLocalEnvironment(process.env);
  coreServer(firestoreStore()).on('error', () => {
    safeLog('unexpected-error');
    process.exitCode = 1;
  }).listen(local.apiPort, local.apiHost);
} catch {
  safeLog('unexpected-error');
  process.exitCode = 1;
}
