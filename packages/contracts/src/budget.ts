import { z } from 'zod';
import { id, jstMonth, moneyMicroyen } from './domain';

export const infrastructureCost = z.enum(['firestore', 'cloud-run', 'network', 'scheduled', 'auth', 'storage', 'deletion']);
export const budgetFeature = z.enum(['summary', 'support', 'private-chat', 'shared-chat', 'minutes', 'legacy']);
export type BudgetFeature = z.infer<typeof budgetFeature>;
export const budgetSettings = z.strictObject({
  version: id, rateVersion: id, estimateVersion: id,
  target: moneyMicroyen.positive().max(500_000_000), warningAt: moneyMicroyen,
  stopAt: moneyMicroyen.positive(), minutesFund: moneyMicroyen,
  contingency: moneyMicroyen.max(500_000_000), safetyFund: moneyMicroyen,
  infrastructure: z.record(infrastructureCost, moneyMicroyen.max(500_000_000))
}).refine(value => value.warningAt <= value.stopAt && value.stopAt <= value.target &&
  value.minutesFund <= value.stopAt && value.safetyFund <= value.target);

export type BudgetSettings = z.infer<typeof budgetSettings>;

const evidenceBase = {
  reservationId: id, rateVersion: id, reference: id, kind: z.literal('synthetic'),
};
export const budgetEvidence = z.discriminatedUnion('outcome', [
  z.strictObject({ ...evidenceBase, outcome: z.literal('not-dispatched') }),
  z.strictObject({ ...evidenceBase, outcome: z.literal('known'), actual: moneyMicroyen,
    usageMonth: jstMonth, billingMonth: jstMonth.nullable(),
    input: moneyMicroyen.optional(), output: moneyMicroyen.optional() })
]).refine(value => value.outcome !== 'known' ||
  (value.input === undefined && value.output === undefined ||
    value.input !== undefined && value.output !== undefined && value.input + value.output === value.actual) &&
  (value.billingMonth === null || value.billingMonth >= value.usageMonth));
export type BudgetEvidence = z.infer<typeof budgetEvidence>;

export const budgetReconciliation = z.strictObject({
  id, operationId: id, evidenceKind: z.literal('synthetic'), evidenceRef: id, confirm: z.literal(true),
  outcome: z.enum(['known', 'not-dispatched', 'acknowledge']), actual: moneyMicroyen.nullable()
}).refine(value => (value.outcome === 'not-dispatched') === (value.actual === null));

export type AiBudgetAvailability = {
  periodicSeconds: number; maxPerMinute: number; highLoadAllowed: boolean;
  regenerationAllowed: boolean; stopped: boolean;
};

export type BudgetSummary = {
  month: string; target: number; warningAt: number; ceiling: number;
  actual: number; usageActual: number; historicalActual: number; reserved: number; pending: number;
  retained: number; carryover: number; infrastructureEstimate: number;
  contingency: number; safetyFund: number; earmarked: number;
  remaining: number; minutesRemaining: number; warning: boolean; stopped: boolean; minutesStopped: boolean;
  reconciliationCount: number; overrunCount: number; migrating: boolean; settings: BudgetSettings;
  counts: Partial<Record<BudgetFeature, number>>; featureCosts: Partial<Record<BudgetFeature, number>>;
  aiInput: number; aiOutput: number; aiUnallocated: number; mockReservation: number;
};
