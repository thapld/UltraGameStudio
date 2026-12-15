export const UNCONFIGURED_PRICE_ESTIMATE_LABEL =
  'Chưa cấu hình đơn giá — theo biểu phí flow-router';

export type ReskinCostGuardBlockedReason =
  | 'NO_SLOTS_TO_RESKIN'
  | 'BATCH_CONFIRMATION_REQUIRED';

export interface ReskinCostGuardInput {
  slotCount: number;
  verifyMaxRetries?: number;
  verifyEnabled?: boolean;
  provider: string;
  model: string;
  /** Optional explicit per-call price; when omitted, never fabricates a price. */
  unitPricePerCall?: number | null;
  currency?: string;
  /** Must be explicitly `true` to allow batch execution (`slotCount > 1`). */
  confirmed?: boolean;
}

export interface ReskinCostEstimate {
  slotCount: number;
  verifyMaxRetries: number;
  maxApiCalls: number;
  provider: string;
  model: string;
  unitPricePerCall: number | null;
  currency: string;
  estimatedMinCost: number | null;
  estimatedMaxCost: number | null;
  costEstimateText: string;
  requiresConfirmation: boolean;
}

export interface ReskinCostGuardDecision extends ReskinCostEstimate {
  allowed: boolean;
  blockedReason: ReskinCostGuardBlockedReason | null;
}

export class ReskinCostGuardError extends Error {
  readonly decision: ReskinCostGuardDecision;

  constructor(decision: ReskinCostGuardDecision) {
    super(
      decision.blockedReason === 'NO_SLOTS_TO_RESKIN'
        ? 'Không có slot hợp lệ để reskin.'
        : `Batch reskin (${decision.slotCount} slots, tối đa ${decision.maxApiCalls} API calls) bị chặn khi chưa có xác nhận của người dùng.`,
    );
    this.name = 'ReskinCostGuardError';
    this.decision = decision;
  }
}

function normalizeSlotCount(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.floor(raw);
}

function normalizeVerifyMaxRetries(
  verifyMaxRetries: number | undefined,
  verifyEnabled: boolean | undefined,
): number {
  if (verifyEnabled === false) return 0;
  const fallback = verifyEnabled === true ? 1 : 0;
  const candidate =
    typeof verifyMaxRetries === 'number' ? verifyMaxRetries : fallback;
  if (!Number.isFinite(candidate) || candidate < 0) return 0;
  return Math.min(3, Math.floor(candidate));
}

function normalizeUnitPrice(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return null;
  }
  return raw;
}

function formatMoney(amount: number, currency: string): string {
  const rounded = Number(amount.toFixed(4));
  const code = currency.trim().toUpperCase() || 'USD';
  return `${code} ${rounded}`;
}

/**
 * Estimate worst-case API call count and optional cost for a pilot/batch reskin.
 * Never fabricates a unit price when pricing is not explicitly configured.
 */
export function estimateReskinCost(
  input: Omit<ReskinCostGuardInput, 'confirmed'>,
): ReskinCostEstimate {
  const slotCount = normalizeSlotCount(input.slotCount);
  const verifyMaxRetries = normalizeVerifyMaxRetries(
    input.verifyMaxRetries,
    input.verifyEnabled,
  );
  const maxApiCalls = slotCount * (1 + verifyMaxRetries);
  const provider = input.provider.trim() || 'flow-router';
  const model = input.model.trim() || 'default';
  const currency = input.currency?.trim().toUpperCase() || 'USD';
  const unitPricePerCall = normalizeUnitPrice(input.unitPricePerCall);

  const estimatedMinCost =
    unitPricePerCall !== null ? Number((slotCount * unitPricePerCall).toFixed(6)) : null;
  const estimatedMaxCost =
    unitPricePerCall !== null ? Number((maxApiCalls * unitPricePerCall).toFixed(6)) : null;

  const costEstimateText =
    estimatedMinCost !== null && estimatedMaxCost !== null
      ? estimatedMinCost === estimatedMaxCost
        ? `${formatMoney(estimatedMaxCost, currency)} (${maxApiCalls} calls)`
        : `${formatMoney(estimatedMinCost, currency)} – ${formatMoney(estimatedMaxCost, currency)} (tối đa ${maxApiCalls} calls)`
      : UNCONFIGURED_PRICE_ESTIMATE_LABEL;

  return {
    slotCount,
    verifyMaxRetries,
    maxApiCalls,
    provider,
    model,
    unitPricePerCall,
    currency,
    estimatedMinCost,
    estimatedMaxCost,
    costEstimateText,
    requiresConfirmation: slotCount > 1,
  };
}

/**
 * Gate batch reskin (`slotCount > 1`) unless `confirmed === true` is explicitly passed.
 * Pilot runs (`slotCount === 1`) are allowed without batch confirmation.
 */
export function evaluateReskinCostGuard(
  input: ReskinCostGuardInput,
): ReskinCostGuardDecision {
  const estimate = estimateReskinCost(input);
  if (estimate.slotCount <= 0) {
    return {
      ...estimate,
      allowed: false,
      blockedReason: 'NO_SLOTS_TO_RESKIN',
    };
  }
  if (estimate.requiresConfirmation && input.confirmed !== true) {
    return {
      ...estimate,
      allowed: false,
      blockedReason: 'BATCH_CONFIRMATION_REQUIRED',
    };
  }
  return {
    ...estimate,
    allowed: true,
    blockedReason: null,
  };
}

/**
 * Assert that a pilot/batch reskin passes the Cost Guard, throwing
 * {@link ReskinCostGuardError} with the full decision breakdown if blocked.
 */
export function assertReskinCostGuard(
  input: ReskinCostGuardInput,
): ReskinCostGuardDecision {
  const decision = evaluateReskinCostGuard(input);
  if (!decision.allowed) {
    throw new ReskinCostGuardError(decision);
  }
  return decision;
}

/** Format a concise human-readable cost guard summary for chat/CLI prompts. */
export function formatReskinCostGuardSummary(
  estimate: ReskinCostEstimate,
): string {
  return [
    `Provider: ${estimate.provider} (${estimate.model})`,
    `Slots: ${estimate.slotCount}`,
    `verifyMaxRetries: ${estimate.verifyMaxRetries}`,
    `Max API calls: ${estimate.maxApiCalls}`,
    `Ước tính chi phí: ${estimate.costEstimateText}`,
  ].join(' | ');
}
