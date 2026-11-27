import { foundationServer, safeLog } from './http';
import { assertLocalEnvironment, local } from './local-config';

try {
  assertLocalEnvironment(process.env);
  foundationServer().on('error', () => {
    safeLog('unexpected-error');
    process.exitCode = 1;
  }).listen(local.apiPort, local.apiHost);
} catch {
  safeLog('unexpected-error');
  process.exitCode = 1;
}
