import { privateAiRequest, privateAiResponse, sharedAiRequest, sharedAiResponse } from '@kpn/contracts';
import type { PrivateAiProvider, SharedAiProvider } from '@kpn/contracts';

export type MockScenario = 'normal' | 'invalid-output' | 'timeout' | 'rate-limited';
const zeroUsage = () => ({ inputTokens: 0, outputTokens: 0 });

function simulate(request: unknown, allowed: boolean, scenario: MockScenario) {
  const status = allowed ? scenario === 'normal' ? 'ok' : scenario : 'invalid-input';
  return {
    status,
    structured: status === 'ok' ? {
      classification: 'synthetic', text: `合成応答（${String(request)}）`, sourceRefs: []
    } : null,
    usage: zeroUsage()
  };
}

export function sharedMock(scenario: MockScenario = 'normal'): SharedAiProvider {
  return {
    async generateShared(input) {
      const parsed = sharedAiRequest.safeParse(input);
      return sharedAiResponse.parse({
        scope: 'shared', requestId: parsed.success ? parsed.data.requestId : 'invalid',
        ...simulate(parsed.data?.purpose, parsed.success, scenario)
      });
    }
  };
}

export function privateMock(scenario: MockScenario = 'normal'): PrivateAiProvider {
  return {
    async generatePrivate(input) {
      const parsed = privateAiRequest.safeParse(input);
      return privateAiResponse.parse({
        scope: 'private', requestId: parsed.success ? parsed.data.requestId : 'invalid',
        ...simulate(parsed.data?.purpose, parsed.success, scenario)
      });
    }
  };
}

export { meetingPrivateMock, meetingSharedMock } from './meeting';
