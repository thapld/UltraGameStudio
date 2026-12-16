import { describe, expect, it } from 'vitest';
import {
  ReskinCostGuardError,
  UNCONFIGURED_PRICE_ESTIMATE_LABEL,
  assertReskinCostGuard,
  estimateReskinCost,
  evaluateReskinCostGuard,
  formatReskinCostGuardSummary,
} from './reskinCostGuard';

describe('reskinCostGuard', () => {
  it('allows a single-slot pilot without explicit batch confirmation', () => {
    const decision = evaluateReskinCostGuard({
      slotCount: 1,
      verifyMaxRetries: 2,
      provider: 'flow-router',
      model: 'gemini-3-pro-image-preview',
    });

    expect(decision.allowed).toBe(true);
    expect(decision.blockedReason).toBeNull();
    expect(decision.requiresConfirmation).toBe(false);
    expect(decision.slotCount).toBe(1);
    expect(decision.verifyMaxRetries).toBe(2);
    expect(decision.maxApiCalls).toBe(3);
    expect(decision.provider).toBe('flow-router');
    expect(decision.model).toBe('gemini-3-pro-image-preview');
  });

  it('blocks batch execution (slotCount > 1) when confirmed is missing or false', () => {
    const omitted = evaluateReskinCostGuard({
      slotCount: 5,
      verifyMaxRetries: 1,
      provider: 'flow-router',
      model: 'gpt-image-1',
    });
    expect(omitted.allowed).toBe(false);
    expect(omitted.requiresConfirmation).toBe(true);
    expect(omitted.blockedReason).toBe('BATCH_CONFIRMATION_REQUIRED');
    expect(omitted.maxApiCalls).toBe(10);

    const rejected = evaluateReskinCostGuard({
      slotCount: 5,
      verifyMaxRetries: 1,
      provider: 'flow-router',
      model: 'gpt-image-1',
      confirmed: false,
    });
    expect(rejected.allowed).toBe(false);
    expect(rejected.blockedReason).toBe('BATCH_CONFIRMATION_REQUIRED');

    expect(() =>
      assertReskinCostGuard({
        slotCount: 5,
        verifyMaxRetries: 1,
        provider: 'flow-router',
        model: 'gpt-image-1',
      }),
    ).toThrow(
      'Batch reskin (5 slots, up to 10 API calls) blocked pending user confirmation.',
    );
  });

  it('allows batch execution only when confirmed === true', () => {
    const decision = assertReskinCostGuard({
      slotCount: 6,
      verifyMaxRetries: 2,
      provider: 'flow-router',
      model: 'gemini-3-pro-image-preview',
      confirmed: true,
    });

    expect(decision.allowed).toBe(true);
    expect(decision.blockedReason).toBeNull();
    expect(decision.slotCount).toBe(6);
    expect(decision.verifyMaxRetries).toBe(2);
    expect(decision.maxApiCalls).toBe(18);
  });

  it('returns the unconfigured price label without fabricating any price numbers', () => {
    const estimate = estimateReskinCost({
      slotCount: 4,
      verifyMaxRetries: 1,
      provider: 'flow-router',
      model: 'gemini-3-pro-image-preview',
    });

    expect(estimate.unitPricePerCall).toBeNull();
    expect(estimate.estimatedMinCost).toBeNull();
    expect(estimate.estimatedMaxCost).toBeNull();
    expect(estimate.costEstimateText).toBe(UNCONFIGURED_PRICE_ESTIMATE_LABEL);
    expect(estimate.costEstimateText).toBe(
      'Unit price not configured — billed per flow-router rates',
    );
  });

  it('computes min/max cost accurately when explicit unitPricePerCall is configured', () => {
    const estimate = estimateReskinCost({
      slotCount: 4,
      verifyMaxRetries: 2,
      provider: 'flow-router',
      model: 'gpt-image-1',
      unitPricePerCall: 0.05,
      currency: 'usd',
    });

    expect(estimate.maxApiCalls).toBe(12);
    expect(estimate.estimatedMinCost).toBe(0.2);
    expect(estimate.estimatedMaxCost).toBe(0.6);
    expect(estimate.costEstimateText).toContain('USD 0.2');
    expect(estimate.costEstimateText).toContain('USD 0.6');
    expect(estimate.costEstimateText).toContain('up to 12 calls');
  });

  it('treats verifyEnabled=false as 0 retries and blocks invalid/zero slot counts', () => {
    const noVerify = evaluateReskinCostGuard({
      slotCount: 3,
      verifyEnabled: false,
      verifyMaxRetries: 3,
      provider: 'flow-router',
      model: 'gpt-image-1',
      confirmed: true,
    });
    expect(noVerify.verifyMaxRetries).toBe(0);
    expect(noVerify.maxApiCalls).toBe(3);

    const zeroSlots = evaluateReskinCostGuard({
      slotCount: 0,
      provider: 'flow-router',
      model: 'gpt-image-1',
      confirmed: true,
    });
    expect(zeroSlots.allowed).toBe(false);
    expect(zeroSlots.blockedReason).toBe('NO_SLOTS_TO_RESKIN');
    expect(zeroSlots.maxApiCalls).toBe(0);
    expect(() =>
      assertReskinCostGuard({
        slotCount: 0,
        provider: 'flow-router',
        model: 'gpt-image-1',
        confirmed: true,
      }),
    ).toThrow(ReskinCostGuardError);
    expect(() =>
      assertReskinCostGuard({
        slotCount: 0,
        provider: 'flow-router',
        model: 'gpt-image-1',
        confirmed: true,
      }),
    ).toThrow('No valid slots to reskin.');
  });

  it('formats a complete summary containing provider, model, slots, retries, maxApiCalls, and cost text', () => {
    const estimate = estimateReskinCost({
      slotCount: 5,
      verifyMaxRetries: 1,
      provider: 'flow-router',
      model: 'gemini-3-pro-image-preview',
    });
    const summary = formatReskinCostGuardSummary(estimate);
    expect(summary).toContain('flow-router');
    expect(summary).toContain('gemini-3-pro-image-preview');
    expect(summary).toContain('5');
    expect(summary).toContain('10');
    expect(summary).toContain('Estimated cost:');
    expect(summary).toContain(UNCONFIGURED_PRICE_ESTIMATE_LABEL);
  });
});
