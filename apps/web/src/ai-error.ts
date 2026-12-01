import type { AiState } from './ai';

export function aiErrorState(error: unknown): AiState {
  if (!error || typeof error !== 'object' || !('status' in error)) return 'failed';
  const apiError = error as { status: number; code?: string };
  if (apiError.status === 410) return 'expired';
  if (apiError.code === 'budget') return 'budget';
  if ([401, 403, 409].includes(apiError.status)) return 'stopped';
  return 'failed';
}
