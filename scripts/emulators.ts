import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalEnvironment, local } from '../apps/api/src/local-config';

const require = createRequire(import.meta.url);
const [mode, ...extra] = process.argv.slice(2);
try {
  assertLocalEnvironment(process.env);
  if (extra.length || (mode !== 'start' && mode !== 'test' && mode !== 'test-auth')) throw new Error();
  const root = fileURLToPath(new URL('../', import.meta.url));
  if (existsSync(join(root, '.firebaserc'))) throw new Error();
  const home = join(root, '.firebase', 'local-home');
  mkdirSync(home, { recursive: true });
  const env = {
    ...Object.fromEntries(['PATH', 'JAVA_HOME', 'SYSTEMROOT', 'COMSPEC', 'TMPDIR', 'TMP', 'TEMP',
      'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
      'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'),
    FIREBASE_EMULATORS_PATH: join(home, 'emulators'),
    NO_PROXY: ['127.0.0.1', 'localhost', '::1', process.env.NO_PROXY, process.env.no_proxy].filter(Boolean).join(','),
    no_proxy: ['127.0.0.1', 'localhost', '::1', process.env.NO_PROXY, process.env.no_proxy].filter(Boolean).join(','),
    CI: 'true',
    NO_UPDATE_NOTIFIER: '1'
  };
  const command = mode === 'start' ? ['emulators:start'] : ['emulators:exec'];
  const target = mode === 'test-auth' ? 'auth' : 'auth,firestore';
  const args = [...command, '--non-interactive', '--only', target, '--project', local.projectId,
    '--config', 'firebase.json'];
  if (mode !== 'start') args.push(`node --import tsx scripts/run-emulator-tests.ts ${mode === 'test-auth' ? 'auth' : 'full'}`);
  const child = spawn(process.execPath, [require.resolve('firebase-tools/lib/bin/firebase.js'), ...args],
    { cwd: root, stdio: 'inherit', env });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { child.kill(signal); });
  }
  child.on('exit', code => { process.exitCode = code ?? 1; });
  child.on('error', () => { process.stderr.write('emulator-command-failed\n'); process.exitCode = 1; });
} catch {
  process.stderr.write('emulator-configuration-rejected\n');
  process.exitCode = 1;
}
