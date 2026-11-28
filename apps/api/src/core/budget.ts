import { z } from 'zod';
import {
  billingMonth, budgetEvidence, budgetReconciliation, budgetSettings, id, jstMonth, moneyMicroyen
} from '@kpn/contracts';
import type { AiBudgetAvailability, BudgetEvidence, BudgetFeature, BudgetSettings, BudgetSummary, Clock, MockUsageReceipt } from '@kpn/contracts';
import type { RequestIdentity } from './models';
import { hostSession, schema, sessionKey } from './rooms';
import { digest, reject } from './security';
import type { Mutation, Store, TransactionReads } from './store';

export const budgetKey = 'control/budget';
const migrationKey = 'control/budgetmigration';
const monthKey = (month: string) => 'budgetmonths/' + month;
export const reservationKey = (id: string) => 'budgetreservations/' + digest(id);
const evidenceKey = (reference: string) => 'budgetevidence/' + digest(reference);
const operationKey = (id: string) => 'budgetoperations/' + digest(id);
const settingsKey = (version: string) => 'budgetsettings/' + digest(version);
const migrationPage = 100;
export const mockMaximum = 250_000;

export const initialBudgetSettings: BudgetSettings = {
  version: 'p5d-b-default', rateVersion: 'mock-p3', estimateVersion: 'synthetic-w07-v1',
  target: 500_000_000, warningAt: 400_000_000, stopAt: 450_000_000,
  minutesFund: 15_000_000, safetyFund: 15_000_000, contingency: 15_000_000,
  infrastructure: { firestore: 4_000_000, 'cloud-run': 6_000_000, network: 2_000_000, scheduled: 1_000_000,
    auth: 0, storage: 1_000_000, deletion: 1_000_000 }
};

const reservationInput = z.strictObject({
  id, maximum: moneyMicroyen.positive().max(500_000_000), purpose: z.enum(['minutes', 'support']), rateVersion: id
});
const legacyEntry = reservationInput.extend({
  month: jstMonth, status: z.enum(['reserved', 'pending', 'settled', 'released']), actual: moneyMicroyen.nullable()
}).refine(entry => (entry.status === 'settled') === (entry.actual !== null));
type Reserve = z.infer<typeof reservationInput>;
export type BudgetEntry = z.infer<typeof legacyEntry> & {
  feature: BudgetFeature; source: 'manual' | 'mock' | 'legacy'; settingsVersion: string;
  claimMonth: string | null; dispatchMonth: string | null; expires: number | null; usageMonth: string | null; billingMonth: string | null;
  evidence: 'mock' | 'synthetic' | 'legacy' | null; evidenceDigest: string | null; review: boolean; inputCost: number | null; outputCost: number | null;
};
type Exposure = { open: number; pending: number; review: number };
type Header = Exposure & { version: 2; settings: BudgetSettings; overruns: number };
type Monthly = Exposure & {
  actual: number; usageActual: number; historicalActual: number; minutes: number; minutesOpen: number;
  counts: BudgetSummary['counts']; featureCosts: BudgetSummary['featureCosts']; aiInput: number; aiOutput: number;
};
type Records = ReadonlyMap<string, unknown>;
export type MockUsage = number | MockUsageReceipt | 'unknown' | 'not-dispatched';
const exposure = (): Exposure => ({ open: 0, pending: 0, review: 0 });
const header = (): Header => ({ version: 2, settings: initialBudgetSettings, overruns: 0, ...exposure() });
const monthly = (): Monthly => ({
  ...exposure(), actual: 0, usageActual: 0, historicalActual: 0, minutes: 0, minutesOpen: 0,
  counts: {}, featureCosts: {}, aiInput: 0, aiOutput: 0
});
const readHeader = (records: Records) => records.get(budgetKey) as Header | { reservations: unknown[] } | undefined;
export function budgetRateVersion(records: Records) {
  const stored = readHeader(records);
  return !isLegacy(stored) && stored ? stored.settings.rateVersion : initialBudgetSettings.rateVersion;
}
const isLegacy = (value: ReturnType<typeof readHeader>): value is { reservations: unknown[] } =>
  value !== undefined && 'reservations' in value;
const getMonth = (records: Records, month: string) => (records.get(monthKey(month)) as Monthly | undefined) ?? monthly();
export const readReservation = (records: Records, id: string) => records.get(reservationKey(id)) as BudgetEntry | undefined;
const add = (left: number, right: number) => {
  const total = left + right;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('budget-total');
  return total;
};
const count = (counts: BudgetSummary['counts'], feature: BudgetFeature, increment: number) => {
  counts[feature] = add(counts[feature] ?? 0, increment);
};

export async function budgetSummary(records: Records, reads: TransactionReads, month: string): Promise<BudgetSummary> {
  const stored = readHeader(records);
  if (isLegacy(stored)) return summarize(header(), monthly(), month, true);
  return summarize(stored ?? header(), getMonth(await reads.get([monthKey(month)]), month), month);
}

function summarize(current: Header, totals: Monthly, month: string, migrating = false): BudgetSummary {
  const settings = current.settings;
  const infrastructureEstimate = Object.values(settings.infrastructure).reduce((sum, value) => sum + value, 0);
  const base = totals.actual + current.open + infrastructureEstimate + settings.contingency + settings.safetyFund;
  const earmarked = Math.max(0, settings.minutesFund - totals.minutes - totals.minutesOpen);
  const blocked = migrating || current.overruns > 0;
  // Uncertain usage consumes its reservation. An observed overrun also pauses new work until acknowledged.
  const minutesRemaining = blocked ? 0 : Math.max(0, settings.stopAt - base);
  const remaining = Math.max(0, minutesRemaining - earmarked);
  return {
    month, settings, migrating, target: settings.target, warningAt: settings.warningAt, ceiling: settings.stopAt,
    actual: totals.actual, usageActual: totals.usageActual, historicalActual: totals.historicalActual,
    reserved: current.open - current.pending, pending: current.pending, retained: current.open,
    carryover: current.open - totals.open, infrastructureEstimate, contingency: settings.contingency,
    safetyFund: settings.safetyFund, earmarked, remaining, minutesRemaining,
    warning: blocked || base >= settings.warningAt, stopped: remaining < mockMaximum,
    minutesStopped: minutesRemaining < mockMaximum, reconciliationCount: current.review, overrunCount: current.overruns,
    counts: totals.counts, featureCosts: totals.featureCosts, aiInput: totals.aiInput, aiOutput: totals.aiOutput,
    aiUnallocated: totals.actual - totals.aiInput - totals.aiOutput, mockReservation: mockMaximum
  };
}

export function aiBudgetPolicy(summary: BudgetSummary): AiBudgetAvailability {
  return {
    periodicSeconds: summary.warning ? 240 : 120, maxPerMinute: summary.warning ? 2 : 8,
    highLoadAllowed: !summary.warning, regenerationAllowed: !summary.warning && !summary.minutesStopped,
    stopped: summary.stopped
  };
}

function newEntry(reserve: Reserve, month: string, feature: BudgetFeature, source: BudgetEntry['source'],
  settingsVersion: string): BudgetEntry {
  return {
    ...reserve, month, feature, source, settingsVersion, status: 'reserved', actual: null, claimMonth: null, dispatchMonth: null,
    expires: null, usageMonth: null, billingMonth: null, evidence: null, evidenceDigest: null, review: false,
    inputCost: null, outputCost: null
  };
}

function held(entry: BudgetEntry | undefined) {
  if (!entry || entry.status === 'released' || entry.status === 'settled' && entry.billingMonth !== null) return 0;
  return entry.actual ?? entry.maximum;
}
function applyExposure(totals: Exposure, old: BudgetEntry | undefined, next: BudgetEntry) {
  totals.open = add(totals.open, held(next) - held(old));
  const pending = (entry: BudgetEntry | undefined) => entry?.status === 'reserved' ? 0 : held(entry);
  totals.pending = add(totals.pending, pending(next) - pending(old));
  const needsReview = (entry: BudgetEntry | undefined) =>
    !!entry && (entry.review || entry.status === 'pending' || entry.status === 'settled' && entry.billingMonth === null);
  totals.review = add(totals.review, Number(needsReview(next)) - Number(needsReview(old)));
}

function post(current: Header, get: (month: string) => Monthly, old: BudgetEntry | undefined,
  entry: BudgetEntry) {
  const origin = get(entry.month);
  applyExposure(origin, old, entry);
  applyExposure(current, old, entry);
  current.overruns = add(current.overruns, Number(entry.review) - Number(old?.review ?? false));
  if (!old) count(origin.counts, entry.feature, 1);
  if (entry.purpose === 'minutes') origin.minutesOpen = add(origin.minutesOpen, held(entry) - held(old));
  if (entry.actual !== null && old?.actual == null && entry.usageMonth) {
    const usage = get(entry.usageMonth);
    usage.usageActual = add(usage.usageActual, entry.actual);
  }
  if (entry.actual !== null && entry.billingMonth && !old?.billingMonth) {
    const bill = get(entry.billingMonth);
    bill.actual = add(bill.actual, entry.actual);
    if (entry.evidence === 'legacy') bill.historicalActual = add(bill.historicalActual, entry.actual);
    if (entry.purpose === 'minutes') bill.minutes = add(bill.minutes, entry.actual);
    count(bill.featureCosts, entry.feature, entry.actual);
    bill.aiInput = add(bill.aiInput, entry.inputCost ?? 0);
    bill.aiOutput = add(bill.aiOutput, entry.outputCost ?? 0);
  }
}

async function writeEntry(records: Records, reads: TransactionReads, before: BudgetEntry | undefined, entry: BudgetEntry,
  preloaded?: Monthly): Promise<Mutation<BudgetEntry>> {
  const current = readHeader(records);
  if (isLegacy(current)) reject(503, 'unavailable');
  const keys = [...new Set([entry.month, entry.usageMonth, entry.billingMonth].filter((month): month is string => !!month))];
  const loaded = preloaded ? new Map([[monthKey(entry.month), preloaded]]) : await reads.get(keys.map(monthKey));
  const months = new Map(keys.map(month => [month, getMonth(loaded, month)]));
  const nextHeader = current ?? header();
  post(nextHeader, month => months.get(month)!, before, entry);
  return { value: entry, writes: {
    [budgetKey]: nextHeader, [reservationKey(entry.id)]: entry,
    ...Object.fromEntries([...months].map(([month, value]) => [monthKey(month), value]))
  } };
}

export async function reserveBudget(records: Records, reads: TransactionReads, month: string, input: Reserve,
  feature: BudgetFeature, source: 'mock' | 'manual', expires: number | null = null): Promise<Mutation<BudgetEntry>> {
  if (isLegacy(readHeader(records))) reject(503, 'unavailable');
  const existing = readReservation(records, input.id);
  if (existing) {
    if (existing.maximum !== input.maximum || existing.purpose !== input.purpose ||
        existing.rateVersion !== input.rateVersion || source !== 'manual' || existing.source === 'mock') reject(409, 'conflict');
    return { value: existing };
  }
  const loaded = await reads.get([monthKey(month)]);
  const totals = getMonth(loaded, month);
  const summary = summarize((readHeader(records) as Header | undefined) ?? header(), totals, month);
  if (input.maximum > (input.purpose === 'minutes' ? summary.minutesRemaining : summary.remaining)) reject(429, 'budget');
  return writeEntry(records, reads, undefined, { ...newEntry(input, month, feature, source, summary.settings.version), expires }, totals);
}

export function claimMock(records: Records, id: string, now: number) {
  const entry = readReservation(records, id);
  if (isLegacy(readHeader(records)) || entry?.source !== 'mock' || entry.status !== 'reserved' ||
      entry.claimMonth !== null || entry.expires === null || now >= entry.expires) reject(409, 'conflict');
  return { [reservationKey(id)]: { ...entry, claimMonth: billingMonth(() => now) } };
}

export function verifyMockClaim(records: Records, id: string, now: number) {
  const entry = readReservation(records, id);
  return !isLegacy(readHeader(records)) && entry?.source === 'mock' && entry.status === 'reserved' &&
    entry.claimMonth !== null && entry.expires !== null && now < entry.expires;
}

export async function settleMock(records: Records, reads: TransactionReads, id: string, result: MockUsage, invokedAt?: number) {
  const before = readReservation(records, id);
  if (!before) reject(404, 'not-found');
  if (before.source === 'manual') reject(409, 'conflict');
  const status = result === 'unknown' ? 'pending' : result === 'not-dispatched' ? 'released' : 'settled';
  const proof = typeof result === 'object' ? result : undefined;
  if (proof && (proof.reservationId !== before.id || proof.rateVersion !== before.rateVersion)) reject(409, 'conflict');
  const actual = proof ? proof.input + proof.output : typeof result === 'number' ? result : null;
  if (actual !== null && before.source === 'mock' && before.claimMonth === null) reject(409, 'conflict');
  const evidenceDigest = proof ? digest(JSON.stringify(proof)) : null;
  const dispatchMonth = invokedAt === undefined ? before.dispatchMonth : billingMonth(() => invokedAt);
  if (before.status === status && before.actual === actual && before.evidenceDigest === evidenceDigest &&
      before.dispatchMonth === dispatchMonth) return { value: before };
  if (before.status === 'settled' || before.status === 'released' || before.status === 'pending' && status === 'released') {
    reject(409, 'conflict');
  }
  const month = actual === null ? null : dispatchMonth ?? before.claimMonth ?? before.month;
  return writeEntry(records, reads, before, {
    ...before, status, actual, dispatchMonth, usageMonth: month, billingMonth: month,
    evidence: actual === null ? null : 'mock', evidenceDigest, inputCost: proof?.input ?? null, outputCost: proof?.output ?? null,
    review: actual !== null && actual > before.maximum
  });
}

function legacyFeature(entry: z.infer<typeof legacyEntry>): BudgetFeature {
  const feature = entry.rateVersion.slice('mock-p3-'.length);
  if (!entry.rateVersion.startsWith('mock-p3-')) return entry.purpose === 'minutes' ? 'minutes' : 'legacy';
  if (feature === 'summary' || feature === 'minutes' || feature === 'private-chat' || feature === 'shared-chat') return feature;
  return 'support';
}

async function migrate(records: Records, reads: TransactionReads) {
  const old = readHeader(records);
  if (!isLegacy(old)) return { value: { complete: true } };
  const progress = (await reads.get([migrationKey])).get(migrationKey) as { offset: number; aggregate: Header; snapshot: string } | undefined;
  const snapshot = digest(JSON.stringify(old));
  if (progress && snapshot !== progress.snapshot) reject(409, 'conflict');
  const offset = progress?.offset ?? 0;
  const aggregate = progress?.aggregate ?? header();
  const page = old.reservations.slice(offset, offset + migrationPage).map(raw => schema(legacyEntry, raw));
  const keys = [...new Set(page.map(entry => monthKey(entry.month)))];
  const seen = await reads.get([...keys, ...page.map(entry => reservationKey(entry.id))]);
  const months = new Map(page.map(entry => [entry.month, getMonth(seen, entry.month)]));
  const writes: Record<string, object | null> = {};
  for (const previous of page) {
    const key = reservationKey(previous.id);
    if (seen.get(key) || writes[key]) reject(409, 'conflict');
    const date = previous.actual === null ? null : previous.month;
    const entry: BudgetEntry = {
      ...newEntry(previous, previous.month, legacyFeature(previous), 'legacy', 'legacy'), ...previous,
      // A legacy process may already have sent any open reservation.
      status: previous.status === 'reserved' ? 'pending' : previous.status,
      usageMonth: date, billingMonth: date, evidence: 'legacy',
      review: previous.actual !== null && previous.actual > previous.maximum
    };
    post(aggregate, month => months.get(month)!, undefined, entry);
    writes[key] = entry;
  }
  for (const [month, value] of months) writes[monthKey(month)] = value;
  const next = offset + page.length;
  const complete = next === old.reservations.length;
  writes[migrationKey] = complete ? null : { offset: next, aggregate, snapshot };
  if (complete) writes[budgetKey] = aggregate;
  return { value: { complete, migrated: next }, writes };
}

export function budgetService(store: Store, clock: Clock) {
  return function budget(actor: RequestIdentity, action: 'view' | 'reserve' | 'settle' | 'migrate' | 'settings' | 'lookup', raw?: unknown) {
    const lookup = action === 'lookup' ? schema(id, raw) : undefined;
    const reserve = action === 'reserve' ? schema(reservationInput, raw) : undefined;
    const reconcile = action === 'settle' ? schema(budgetReconciliation, raw) : undefined;
    const settings = action === 'settings' ? schema(z.strictObject({ expectedVersion: id, settings: budgetSettings }), raw) : undefined;
    const keys = [budgetKey, sessionKey(actor.credential)];
    if (lookup) keys.push(reservationKey(lookup));
    if (reserve) keys.push(reservationKey(reserve.id));
    if (reconcile) keys.push(reservationKey(reconcile.id), evidenceKey(reconcile.evidenceRef), operationKey(reconcile.operationId));
    if (settings) keys.push(settingsKey(settings.settings.version));
    return store.transact<object>(keys, async (records, reads) => {
      const now = clock();
      const principal = hostSession(records, actor, now, action !== 'view' && action !== 'lookup');
      if (principal.role !== 'operator') reject(403, 'forbidden');
      const month = billingMonth(() => now);
      if (action === 'view') return { value: await budgetSummary(records, reads, month) };
      if (action === 'migrate') return migrate(records, reads);
      const current = readHeader(records);
      if (isLegacy(current)) reject(503, 'unavailable');
      if (lookup) {
        const entry = readReservation(records, lookup);
        if (!entry) reject(404, 'not-found');
        return { value: entry };
      }
      if (settings) {
        const candidate = settings.settings;
        const registered = records.get(settingsKey(candidate.version)) as typeof settings | undefined;
        const before = current ?? header();
        if (registered && JSON.stringify(registered) === JSON.stringify(settings)) return { value: candidate };
        if (registered || candidate.version === initialBudgetSettings.version || before.settings.version !== settings.expectedVersion ||
            candidate.version === before.settings.version) {
          reject(409, 'conflict');
        }
        return { value: candidate, writes: {
          [budgetKey]: { ...before, settings: candidate }, [settingsKey(candidate.version)]: settings
        } };
      }
      if (reserve) return reserveBudget(records, reads, month, reserve,
        reserve.purpose === 'minutes' ? 'minutes' : 'legacy', 'manual');
      if (!reconcile) reject(400, 'invalid-input');
      const auditKey = operationKey(reconcile.operationId);
      const prior = records.get(auditKey) as { fingerprint: string; result: BudgetEntry } | undefined;
      const operator = digest(principal.id);
      const fingerprint = digest(JSON.stringify([operator, reconcile]));
      if (prior) {
        if (prior.fingerprint !== fingerprint) reject(409, 'conflict');
        return { value: prior.result };
      }
      const before = readReservation(records, reconcile.id);
      if (!before) reject(404, 'not-found');
      const proof = records.get(evidenceKey(reconcile.evidenceRef)) as BudgetEvidence | undefined;
      if (!proof || proof.reference !== reconcile.evidenceRef || proof.reservationId !== before.id ||
          proof.rateVersion !== before.rateVersion || proof.kind !== reconcile.evidenceKind) reject(409, 'conflict');
      const evidenceDigest = digest(proof.reference);
      if (proof.outcome === 'known' && proof.input !== undefined && before.inputCost !== null &&
          (proof.input !== before.inputCost || proof.output !== before.outputCost)) reject(409, 'conflict');
      const reconcilable = before.status === 'pending' || before.status === 'reserved' &&
        (before.source === 'manual' || before.expires !== null && now >= before.expires);
      const readyToBill = before.status === 'settled' && before.billingMonth === null && proof.outcome === 'known' &&
        proof.billingMonth !== null && before.actual === proof.actual && before.usageMonth === proof.usageMonth;
      let next: BudgetEntry;
      if (reconcile.outcome === 'acknowledge') {
        if (!before.review || before.actual !== reconcile.actual || proof.outcome !== 'known' ||
            proof.actual !== before.actual || proof.usageMonth !== before.usageMonth ||
            proof.billingMonth !== before.billingMonth) reject(409, 'conflict');
        next = { ...before, review: false };
      } else if (reconcile.outcome === 'not-dispatched') {
        if (proof.outcome !== 'not-dispatched' || before.actual !== null || !reconcilable) {
          reject(409, 'conflict');
        }
        next = { ...before, status: 'released', evidence: 'synthetic', evidenceDigest };
      } else {
        if (proof.outcome !== 'known' || proof.actual !== reconcile.actual || proof.usageMonth < before.month ||
            proof.usageMonth > month || before.dispatchMonth && proof.usageMonth !== before.dispatchMonth ||
            before.claimMonth && proof.usageMonth < before.claimMonth ||
            !reconcilable && !readyToBill) reject(409, 'conflict');
        next = { ...before, status: 'settled', actual: proof.actual, usageMonth: proof.usageMonth, billingMonth: proof.billingMonth,
          evidence: 'synthetic', evidenceDigest, inputCost: before.inputCost ?? proof.input ?? null,
          outputCost: before.outputCost ?? proof.output ?? null,
          review: before.actual === null ? proof.actual > before.maximum : before.review };
      }
      const change = await writeEntry(records, reads, before, next);
      return { value: change.value, writes: {
        ...change.writes, [auditKey]: { fingerprint, operator, at: now, action: reconcile.outcome, confirmed: true, evidenceDigest, result: change.value }
      } };
    });
  };
}

// Only the local fixture importer and tests can register synthetic evidence. The HTTP operator cannot mint it.
export function recordSyntheticBudgetEvidence(store: Store, raw: unknown) {
  const proof = schema(budgetEvidence, raw);
  const key = evidenceKey(proof.reference);
  return store.transact([key, reservationKey(proof.reservationId)], records => {
    const entry = readReservation(records, proof.reservationId);
    if (entry?.rateVersion !== proof.rateVersion) reject(409, 'conflict');
    const previous = records.get(key);
    if (previous && JSON.stringify(previous) !== JSON.stringify(proof)) reject(409, 'conflict');
    return { value: null, writes: previous ? undefined : { [key]: proof } };
  });
}
