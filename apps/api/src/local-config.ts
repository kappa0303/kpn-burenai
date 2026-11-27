export const local = Object.freeze({
  projectId: 'demo-kpn-foundation',
  authHost: '127.0.0.1:9099',
  firestoreHost: '127.0.0.1:8180',
  apiHost: '127.0.0.1',
  apiPort: 8787
});

const fixed = {
  GCLOUD_PROJECT: local.projectId,
  GOOGLE_CLOUD_PROJECT: local.projectId,
  GCP_PROJECT: local.projectId,
  FIREBASE_PROJECT_ID: local.projectId,
  VITE_FIREBASE_PROJECT_ID: local.projectId,
  FIRESTORE_EMULATOR_HOST: local.firestoreHost,
  FIREBASE_AUTH_EMULATOR_HOST: local.authHost,
  CLOUDSDK_CORE_PROJECT: local.projectId,
  FIREBASE_PROJECT: local.projectId
};

export function assertLocalEnvironment(env: NodeJS.ProcessEnv) {
  for (const [name, expected] of Object.entries(fixed)) {
    if (env[name] !== undefined && env[name] !== expected) throw new Error('unsafe-local-configuration');
  }
  const blocked = /^(?:GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_KEYFILE_JSON|CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE|FIREBASE_TOKEN|GOOGLE_OAUTH_ACCESS_TOKEN|GOOGLE_CLOUD_QUOTA_PROJECT|NODE_USE_ENV_PROXY|NODE_TLS_REJECT_UNAUTHORIZED|(?:VITE_)?(?:FIREBASE|GOOGLE|GEMINI|OPENAI|ANTHROPIC)_API_KEY|(?:VITE_)?(?:FIREBASE_AUTH_DOMAIN|FIREBASE_DATABASE_URL|FIRESTORE_HOST|AI_BASE_URL|API_BASE_URL|FIREBASE_STORAGE_BUCKET)|FIREBASE_CONFIG)$/;
  if (Object.keys(env).some(name => blocked.test(name) && env[name] !== undefined)) {
    throw new Error('unsafe-local-configuration');
  }
}
