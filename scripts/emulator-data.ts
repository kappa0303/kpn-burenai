import { synthetic } from '@kpn/test-fixtures';
import { authAccounts, emulatorRequest, firestoreDocuments, firestoreReset } from './local-emulator-client';

const [action, ...extra] = process.argv.slice(2);
try {
  if (extra.length) throw new Error();
  if (action === 'seed') {
    const response = await emulatorRequest('firestore', `${firestoreDocuments}/rooms/${synthetic.roomId}`, {
      method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { title: { stringValue: synthetic.title }, synthetic: { booleanValue: true } } })
    });
    if (!response.ok) throw new Error();
  } else if (action === 'reset') {
    const db = await emulatorRequest('firestore', firestoreReset, { method: 'DELETE' });
    const auth = await emulatorRequest('auth', authAccounts, { method: 'DELETE' });
    if (!db.ok || !auth.ok) throw new Error();
  } else {
    throw new Error();
  }
  process.stdout.write(`emulator-${action}-ok\n`);
} catch {
  process.stderr.write('emulator-data-command-failed\n');
  process.exitCode = 1;
}
