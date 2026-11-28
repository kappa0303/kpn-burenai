import { spawnSync } from 'node:child_process';
import { assertLocalEnvironment, local } from '../apps/api/src/local-config';

try {
  const env = { ...process.env };
  // Firebase CLI injects these placeholders into emulators:exec. Validate
  // the exact values and strip them before any application client runs.
  const expected = JSON.stringify({
    projectId: local.projectId, storageBucket: `${local.projectId}.appspot.com`,
    databaseURL: `https://${local.projectId}.firebaseio.com`
  });
  if (env.FIREBASE_CONFIG === expected) delete env.FIREBASE_CONFIG;
  assertLocalEnvironment(env);
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || (mode !== 'auth' && mode !== 'full')) throw new Error();
  const tests = ['tests/emulator-auth.integration.ts'];
  if (mode === 'full') tests.push('tests/emulator-retention.integration.ts', 'tests/emulator-budget.integration.ts', 'tests/emulator-firestore.integration.ts', 'tests/emulator-core.integration.ts', 'tests/emulator-capacity.integration.ts');
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...tests], { env, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} catch {
  process.stderr.write('emulator-test-configuration-rejected\n');
  process.exitCode = 1;
}
