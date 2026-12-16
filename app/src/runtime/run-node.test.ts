import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IRGraph, IRNode } from '@/core/ir';
import { failureTitle } from './failure';
import { runSingleNode } from './run-node';
import type { NodeRunResult, RunCallbacks, RunContext, RunFailureCode, RunGateway } from './types';

function makeGateway(respond: () => Promise<string>): RunGateway {
  return {
    resolveDirectRoute: () => null,
    resolveCliRoute: async () => ({ adapter: 'claude-code', cliCommand: 'claude' }),
    completeText: async () => ({ text: '', adapter: 'claude-code' }),
    spawnCliAgent: () => respond(),
    applyOverride: (s) => s,
    recordCall: () => {},
    timeoutPolicy: () => ({ timeoutSeconds: 600, idleTimeoutSeconds: 180 }),
    effectiveConcurrency: (n) => n,
    effectiveConsensusSamples: (n) => n,
    nodeGatewayOverride: () => undefined,
    modelClassFromModelId: () => 'sonnet',
  };
}

function makeCallbacks(logs: string[]): RunCallbacks {
  return {
    onNodeStart: () => {},
    onNodeSuccess: () => {},
    onNodeFailure: () => {},
    onLog: (line) => logs.push(line),
    beginStream: () => ({ append: () => {}, finalize: () => {}, fail: () => {} }),
    isCancelled: () => false,
    promptInteraction: async () => null,
  };
}

function makeWorkflow(): IRGraph {
  return {
    version: 1,
    meta: { name: 'test', adapter: 'claude-code' },
    nodes: [],
    edges: [],
    layout: {},
  };
}

const sampleNode: IRNode = {
  id: 'step-a',
  type: 'agent',
  label: 'Step A',
  params: { prompt: 'do work' },
};

const CJK_RE = /[\u4e00-\u9fff]/;

describe('runSingleNode localization', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits English start and finish logs with 0 CJK when locale is omitted or en-US', async () => {
    for (const locale of [undefined, 'en-US']) {
      const logs: string[] = [];
      const results = new Map<string, string>();
      const nodeResults: Record<string, NodeRunResult> = {};
      const context: RunContext = {
        selection: { adapter: 'claude-code', modelClass: 'sonnet' },
        ...(locale ? { locale } : {}),
        concurrency: 1,
        maxRetries: 0,
        consensusSamples: 1,
        gateway: makeGateway(async () => 'ok'),
      };

      const outcome = await runSingleNode(
        context,
        makeCallbacks(logs),
        sampleNode,
        makeWorkflow(),
        results,
        nodeResults,
      );

      expect(outcome).toEqual({ kind: 'ok' });
      expect(logs).toHaveLength(2);
      expect(logs[0]).toMatch(/^▸ Step A · Started \d{2}:\d{2}:\d{2}$/);
      expect(logs[1]).toMatch(/^✓ Step A · Finished \d{2}:\d{2}:\d{2} · Elapsed /);
      for (const line of logs) {
        expect(line).not.toMatch(CJK_RE);
      }
    }
  });

  it('emits English retry and recovery logs in en-US', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const logs: string[] = [];
    const results = new Map<string, string>();
    const nodeResults: Record<string, NodeRunResult> = {};
    const context: RunContext = {
      selection: { adapter: 'claude-code', modelClass: 'sonnet' },
      locale: 'en-US',
      concurrency: 1,
      maxRetries: 1,
      consensusSamples: 1,
      gateway: makeGateway(async () => {
        calls += 1;
        if (calls === 1) throw new Error('temporary network blip');
        return 'recovered';
      }),
    };

    const pending = runSingleNode(
      context,
      makeCallbacks(logs),
      sampleNode,
      makeWorkflow(),
      results,
      nodeResults,
    );
    await vi.advanceTimersByTimeAsync(2000);
    const outcome = await pending;

    expect(outcome).toEqual({ kind: 'ok' });
    expect(logs).toHaveLength(3);
    expect(logs[1]).toContain('⟳ Step A · Failed, retrying automatically (1/1 in 2s): temporary network blip');
    expect(logs[2]).toContain('✓ Step A · Finished');
    expect(logs[2]).toContain('· Elapsed ');
    expect(logs[2]).toContain('· Succeeded after 1 retry');
    for (const line of logs) {
      expect(line).not.toMatch(CJK_RE);
    }
  });

  it('emits English failure log after exhausting retries in en-US', async () => {
    vi.useFakeTimers();
    const logs: string[] = [];
    const results = new Map<string, string>();
    const nodeResults: Record<string, NodeRunResult> = {};
    const context: RunContext = {
      selection: { adapter: 'claude-code', modelClass: 'sonnet' },
      locale: 'en-US',
      concurrency: 1,
      maxRetries: 1,
      consensusSamples: 1,
      gateway: makeGateway(async () => {
        throw new Error('upstream 503');
      }),
    };

    const pending = runSingleNode(
      context,
      makeCallbacks(logs),
      sampleNode,
      makeWorkflow(),
      results,
      nodeResults,
    );
    await vi.advanceTimersByTimeAsync(2000);
    const outcome = await pending;

    expect(outcome.kind).toBe('failed');
    expect(logs).toHaveLength(3);
    expect(logs[2]).toContain('✗ Step A · Failed');
    expect(logs[2]).toContain('· Elapsed ');
    expect(logs[2]).toContain('(failed after 1 automatic retry): upstream 503');
    for (const line of logs) {
      expect(line).not.toMatch(CJK_RE);
    }
  });

  it('emits English parseRunFailure message with 0 CJK for NO_BACKEND under en-US and omitted locale', async () => {
    for (const locale of [undefined, 'en-US']) {
      const logs: string[] = [];
      const context: RunContext = {
        selection: { adapter: 'claude-code', modelClass: 'sonnet' },
        ...(locale ? { locale } : {}),
        concurrency: 1,
        maxRetries: 0,
        consensusSamples: 1,
        gateway: makeGateway(async () => {
          throw new Error('NO_BACKEND');
        }),
      };

      const outcome = await runSingleNode(
        context,
        makeCallbacks(logs),
        sampleNode,
        makeWorkflow(),
        new Map(),
        {},
      );

      expect(outcome.kind).toBe('failed');
      if (outcome.kind === 'failed') {
        expect(outcome.failure.code).toBe('backend');
        expect(outcome.failure.message).toBe(
          'Not running inside the Tauri desktop shell; local CLI cannot be invoked.',
        );
        expect(outcome.failure.message).not.toMatch(CJK_RE);
      }
      for (const line of logs) {
        expect(line).not.toMatch(CJK_RE);
      }
    }
  });

  it('preserves Chinese start, retry, finish, and failure logs in zh-CN', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const logs: string[] = [];
    const results = new Map<string, string>();
    const nodeResults: Record<string, NodeRunResult> = {};
    const okContext: RunContext = {
      selection: { adapter: 'claude-code', modelClass: 'sonnet' },
      locale: 'zh-CN',
      concurrency: 1,
      maxRetries: 1,
      consensusSamples: 1,
      gateway: makeGateway(async () => {
        calls += 1;
        if (calls === 1) throw new Error('CLI "claude" 退出码 1: temporary');
        return 'ok';
      }),
    };

    const okPromise = runSingleNode(
      okContext,
      makeCallbacks(logs),
      sampleNode,
      makeWorkflow(),
      results,
      nodeResults,
    );
    await vi.advanceTimersByTimeAsync(2000);
    await okPromise;

    expect(logs[0]).toContain('· 开始 ');
    expect(logs[1]).toContain('· 执行失败，正在自动重试（第 1/1 次，2s 后重试）');
    expect(logs[2]).toContain('· 完成 ');
    expect(logs[2]).toContain('· 耗时 ');
    expect(logs[2]).toContain('· 重试 1 次后成功');

    const failLogs: string[] = [];
    const failContext: RunContext = {
      ...okContext,
      maxRetries: 1,
      gateway: makeGateway(async () => {
        throw new Error('err');
      }),
    };
    const failPromise = runSingleNode(
      failContext,
      makeCallbacks(failLogs),
      sampleNode,
      makeWorkflow(),
      new Map(),
      {},
    );
    await vi.advanceTimersByTimeAsync(2000);
    await failPromise;

    expect(failLogs[2]).toContain('· 失败 ');
    expect(failLogs[2]).toContain('· 耗时 ');
    expect(failLogs[2]).toContain('（已自动重试 1 次仍失败）: err');
  });

  it('localizes failureTitle for en-US while keeping no-arg and zh-CN backward compatibility', () => {
    const codes: RunFailureCode[] = [
      'timeout',
      'idle_timeout',
      'startup_timeout',
      'first_event_timeout',
      'protocol',
      'interrupted',
      'exit',
      'spawn',
      'backend',
      'wait',
      'unknown',
    ];
    for (const code of codes) {
      const failure = { code, raw: 'raw', message: 'msg' };
      const enTitle = failureTitle(failure, 'en-US');
      expect(enTitle).not.toMatch(CJK_RE);
      expect(enTitle.length).toBeGreaterThan(0);
      expect(failureTitle(failure, 'zh-CN')).toBe(failureTitle(failure));
    }
    expect(failureTitle({ code: 'startup_timeout', raw: '', message: '' }, 'en-US')).toBe(
      'Startup timeout',
    );
    expect(failureTitle({ code: 'startup_timeout', raw: '', message: '' })).toBe('启动超时');
  });
});
