import { seedLocalPrincipals } from './seed-p1';

try {
  await seedLocalPrincipals();
  process.stdout.write('synthetic-principals-ready\n');
} catch {
  process.stderr.write('synthetic-principals-unavailable\n');
  process.exitCode = 1;
}
