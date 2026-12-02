import { coreServer } from './core/http';
import { cloudFirestoreStore } from './core/store';
import { firebaseAccount } from './core/firebase-account';
import { geminiProviders } from './core/gemini-provider';
import { rollingRealAiBudget } from './core/real-ai-budget';
import type { Principal } from './core/security';

type CloudConfig = {
  accessToken: () => Promise<string>; firebaseWebKey: string; geminiKey: string;
  roles: ReadonlyMap<string, Principal['role']>; captureExtensionId: string; maintenanceToken: string; webOrigin?: string;
  aiBudgetMicros: number; maxInputTokens: number; maxOutputTokens: number;
  inputMicrosPerToken: number; outputMicrosPerToken: number; maximumMicros: number;
  transport?: typeof fetch; clock?: () => number;
};

// Composition only. Deployment must provide authenticated, durable retention
// and reconcile non-AI cloud costs before this can be used with real data.
export function cloudServer(config: CloudConfig) {
  if (config.webOrigin !== undefined && !config.webOrigin.startsWith('https://')) throw new Error('invalid-cloud-origin');
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(config.maintenanceToken) ||
      !/^[a-p]{32}$/.test(config.captureExtensionId)) throw new Error('invalid-cloud-configuration');
  // Per-token estimates cover the checked text rates at 300 JPY/USD before tax.
  // Recheck provider prices, taxes, and exchange rates before enabling billing.
  if (config.inputMicrosPerToken < 90 || config.outputMicrosPerToken < 750) throw new Error('unsafe-cloud-rates');
  if (!Number.isSafeInteger(config.aiBudgetMicros) || config.aiBudgetMicros <= 0 ||
      config.aiBudgetMicros > 200_000_000 || !Number.isSafeInteger(config.maximumMicros) ||
      config.maximumMicros <= 0 || config.maximumMicros > 250_000) throw new Error('invalid-cloud-budget');
  const clock = config.clock ?? Date.now;
  const store = cloudFirestoreStore({ projectId: 'kpn-burenai', accessToken: config.accessToken, transport: config.transport });
  const account = firebaseAccount({ webApiKey: config.firebaseWebKey, roles: config.roles, transport: config.transport });
  const budget = rollingRealAiBudget(store, clock, config.aiBudgetMicros);
  const minutesLimit = 50_000_000;
  const minutesBudget = rollingRealAiBudget(store, clock, minutesLimit, 'minutes');
  const providers = geminiProviders({ apiKey: config.geminiKey, budget, minutesBudget, clock,
    maxInputTokens: config.maxInputTokens, maxOutputTokens: config.maxOutputTokens,
    inputMicrosPerToken: config.inputMicrosPerToken, outputMicrosPerToken: config.outputMicrosPerToken,
    maximumMicros: config.maximumMicros, transport: config.transport });
  // Cloud Run can pause between requests. A protected external scheduler
  // invokes maintenance; a one-second in-process poll would add avoidable reads.
  return coreServer(store, { clock, account, providers, autoMaintenance: false, webOrigin: config.webOrigin ?? 'https://kpn-burenai.web.app',
    secureCookies: true, captureExtensionId: config.captureExtensionId, maintenanceToken: config.maintenanceToken,
    realBudgetLimit: config.aiBudgetMicros, realMinutesBudgetLimit: minutesLimit });
}
