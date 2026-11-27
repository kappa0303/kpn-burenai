import { defineConfig } from 'vite';
import { assertLocalEnvironment, local } from '../api/src/local-config';

// Keep dotenv files and browser configuration outside this local-only entry point.
assertLocalEnvironment(process.env);
export default defineConfig({
  envDir: false,
  envPrefix: 'KPN_NO_CLIENT_CONFIGURATION_',
  server: {
    host: '127.0.0.1', strictPort: true,
    proxy: { '^/api/health$': `http://${local.apiHost}:${local.apiPort}` }
  }
});
