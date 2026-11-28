import { readFile } from 'node:fs/promises';
import { recordSyntheticBudgetEvidence } from '../apps/api/src/core/budget';
import { firestoreStore } from '../apps/api/src/core/store';
import { assertLocalEnvironment } from '../apps/api/src/local-config';

try {
  assertLocalEnvironment(process.env);
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length) throw new Error('synthetic-evidence-file-required');
  await recordSyntheticBudgetEvidence(firestoreStore(), JSON.parse(await readFile(file, 'utf8')));
  process.stdout.write('synthetic-evidence-registered\n');
} catch {
  process.stderr.write('synthetic-evidence-registration-failed\n');
  process.exitCode = 1;
}
