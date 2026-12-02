import { cloudServer } from './cloud';
import { safeLog } from './http';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error('missing-cloud-configuration');
  return value;
}
function number(name: string): number {
  const value = required(name);
  if (!/^\d{1,12}$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('invalid-cloud-configuration');
  return Number(value);
}
async function accessToken(): Promise<string> {
  const response = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(3000)
  });
  if (!response.ok) throw new Error('cloud-identity-unavailable');
  const result = await response.json() as { access_token?: unknown };
  if (typeof result.access_token !== 'string' || !result.access_token || /[\r\n]/.test(result.access_token)) {
    throw new Error('cloud-identity-unavailable');
  }
  return result.access_token;
}

async function start() {
  // This guard does not replace deployment review or verification of the
  // external retention schedule and complete cloud billing limits.
  if (required('K_SERVICE') !== 'kpn-burenai-api' || required('GOOGLE_CLOUD_PROJECT') !== 'kpn-burenai' ||
      required('KPN_RETENTION_SCHEDULE_VERIFIED') !== 'yes' ||
      required('KPN_GEMINI_PAID_TIER_VERIFIED') !== 'yes' ||
      required('KPN_BUDGET_ALERTS_VERIFIED') !== 'yes' ||
      required('KPN_CLOUD_LIMITS_VERIFIED') !== 'yes') throw new Error('unsafe-cloud-configuration');
  const host = required('KPN_HOST_UID');
  const operator = required('KPN_OPERATOR_UID');
  if (host === operator) throw new Error('unsafe-cloud-configuration');
  const port = number('PORT');
  if (port < 1 || port > 65535) throw new Error('unsafe-cloud-configuration');
  await accessToken();
  const server = cloudServer({ accessToken, firebaseWebKey: required('KPN_FIREBASE_WEB_KEY'),
    geminiKey: required('KPN_GEMINI_KEY'), roles: new Map([[host, 'host'], [operator, 'operator']]),
    captureExtensionId: required('KPN_CAPTURE_EXTENSION_ID'), maintenanceToken: required('KPN_MAINTENANCE_TOKEN'),
    webOrigin: required('KPN_WEB_ORIGIN'),
    aiBudgetMicros: number('KPN_AI_BUDGET_MICROS'), maxInputTokens: number('KPN_MAX_INPUT_TOKENS'),
    maxOutputTokens: number('KPN_MAX_OUTPUT_TOKENS'), inputMicrosPerToken: number('KPN_INPUT_MICROS_PER_TOKEN'),
    outputMicrosPerToken: number('KPN_OUTPUT_MICROS_PER_TOKEN'), maximumMicros: number('KPN_MAXIMUM_MICROS') });
  server.on('error', () => { safeLog('unexpected-error'); process.exitCode = 1; });
  server.listen(port, '0.0.0.0');
}
void start().catch(() => { safeLog('unexpected-error'); process.exitCode = 1; });
