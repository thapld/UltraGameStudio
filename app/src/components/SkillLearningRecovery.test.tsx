import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { SkillReviewState } from '@/runtime/skills/types';
const seams = vi.hoisted(() => ({
  sessions: [] as Array<{ id: string; messages: unknown[] }>, live: new Set<string>(),
  history: vi.fn(), persist: vi.fn(), retry: vi.fn(), revoke: vi.fn(),
  useStore: Object.assign(
    (select: (state: { historyReady: boolean }) => unknown) => select({ historyReady: true }),
    {} as { getState?: () => { locale: string } },
  ),
}));
vi.mock('@/store/useStore', () => ({
  useStore: seams.useStore,
  persistSkillLearningStateForSource: seams.persist, retryPersistedSkillLearning: seams.retry,
}));
vi.mock('@/store/history/store', () => ({ historyStore: {
  listWorkspaces: async () => [{ id: 'workspace' }],
  listSessions: async () => seams.sessions,
  getSession: async (_: string, id: string) => seams.sessions.find((session) => session.id === id),
} }));
vi.mock('@/lib/tauri', () => ({ tauriAvailable: () => true }));
vi.mock('@/lib/skills', () => ({ createSkillControlHost: () => ({ history: seams.history, revoke: seams.revoke }) }));
vi.mock('@/lib/skillLearningDesktop', () => ({ isSkillReviewLive: (id: string) => seams.live.has(id) }));
vi.mock('@/lib/skillLearningConfig', () => ({ loadSkillLearningConfig: () => ({ enabled: true, mode: 'auto-safe' }) }));
afterEach(() => {
  seams.live.clear();
  delete seams.useStore.getState;
  vi.resetAllMocks();
});

it('reconciles orphan history, preserves live work and resumes only saved input', async () => {
  vi.resetModules();
  const origin = { hostId: 'local', workspaceId: 'workspace', sessionId: 'source', turnId: 'turn', runId: 'orphan' };
  const make = (runId: string, resume = false) => ({ id: runId, role: 'assistant', text: '', createdAt: 1,
    skillLearning: { origin: { ...origin, runId }, status: 'queued', mode: 'auto-safe',
      ...(resume ? { resume: { job: {}, selection: {} } } : {}) } });
  seams.sessions = [{ id: 'source', messages: [make('legacy'), make('resume', true), make('live', true), make('committed', true)] }];
  seams.live.add('live');
  seams.history.mockResolvedValue({ results: [{ origin: { ...origin, runId: 'committed' }, status: 'applied',
    batchId: 'saved', lesson: 'Existing committed result', operationsApplied: 1, changes: [], riskReasons: [] }] });
  seams.revoke.mockResolvedValue(undefined);
  seams.persist.mockResolvedValue(undefined);
  seams.retry.mockResolvedValue(undefined);
  const { default: Recovery } = await import('./SkillLearningRecovery');
  const container = document.createElement('div'); const root = createRoot(container);
  await act(async () => { root.render(<Recovery />); });
  await vi.waitFor(() => expect(seams.persist).toHaveBeenCalledTimes(3));
  expect(seams.persist.mock.calls.map((call) => { const state = call[1] as SkillReviewState; return [state.origin.runId, state.status]; }))
    .toEqual([['legacy', 'failed'], ['resume', 'failed'], ['committed', 'applied']]);
  expect(seams.retry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ origin: { ...origin, runId: 'resume' } }));
  expect(seams.persist.mock.calls.every(([source]) => source.workspaceId === 'workspace' && source.sessionId === 'source')).toBe(true);
  await act(async () => root.unmount());
});

it('localizes interrupted recovery error in en-US default (even without useStore.getState) and zh-CN', async () => {
  const origin = { hostId: 'local', workspaceId: 'workspace', sessionId: 'source', turnId: 'turn', runId: 'broken' };
  const makeBroken = () => [{
    id: 'source',
    messages: [{ id: 'broken', role: 'assistant', text: '', createdAt: 1,
      skillLearning: { origin, status: 'queued', mode: 'auto-safe' } }],
  }];

  vi.resetModules();
  seams.sessions = makeBroken();
  seams.history.mockRejectedValue(new Error('corrupt journal'));
  seams.persist.mockResolvedValue(undefined);
  seams.revoke.mockResolvedValue(undefined);
  const { default: RecoveryEn } = await import('./SkillLearningRecovery');
  const c1 = document.createElement('div');
  const r1 = createRoot(c1);
  await act(async () => { r1.render(<RecoveryEn />); });
  await vi.waitFor(() => expect(seams.persist).toHaveBeenCalledTimes(1));
  expect((seams.persist.mock.calls[0][1] as SkillReviewState).error).toBe(
    'Unable to verify write records from the interrupted skill review; not re-run: Error: corrupt journal',
  );
  await act(async () => r1.unmount());

  vi.resetModules();
  seams.sessions = makeBroken();
  seams.useStore.getState = () => ({ locale: 'zh-CN' });
  seams.history.mockRejectedValue(new Error('corrupt journal'));
  seams.persist.mockResolvedValue(undefined);
  seams.revoke.mockResolvedValue(undefined);
  const { default: RecoveryZh } = await import('./SkillLearningRecovery');
  const c2 = document.createElement('div');
  const r2 = createRoot(c2);
  await act(async () => { r2.render(<RecoveryZh />); });
  await vi.waitFor(() => expect(seams.persist).toHaveBeenCalledTimes(2));
  expect((seams.persist.mock.calls[1][1] as SkillReviewState).error).toBe(
    '无法核对中断复盘的写入记录，尚未重跑：Error: corrupt journal',
  );
  await act(async () => r2.unmount());
});
