import { assertLocalEnvironment, local } from '../apps/api/src/local-config';

const origin = { auth: `http://${local.authHost}`, firestore: `http://${local.firestoreHost}` };

export function emulatorRequest(service: keyof typeof origin, path: string, init?: RequestInit) {
  const url = new URL(path, origin[service]);
  if (url.origin !== origin[service] || url.username || url.password) throw new Error('emulator-destination-rejected');
  assertLocalEnvironment(process.env);
  return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
}

export const authAccounts = `/emulator/v1/projects/${local.projectId}/accounts`;
export const firestoreDocuments = `/v1/projects/${local.projectId}/databases/(default)/documents`;
export const firestoreReset = `/emulator/v1/projects/${local.projectId}/databases/(default)/documents`;
