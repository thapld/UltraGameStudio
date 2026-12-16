import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiEditSnapshots } from '@/store/channelRegistry';
import { useStore } from '@/store/useStore';
import MessagePlatformRunner, {
  collectPlatformNotifications,
  dispatchPlatformMessage,
} from './MessagePlatformRunner';

const platformMocks = vi.hoisted(() => ({
  snapshot: {
    configs: [
      {
        id: 'wecom' as const,
        enabled: true,
        allowAllUsers: true,
        allowedUsers: [] as string[],
        workspaceId: 'project',
        notifyOnCompletion: true,
      },
    ],
  },
  requestMessagePlatform: vi.fn(async () => {}),
  runMessagePlatformTurn: vi.fn(),
  tauriAvailable: false,
}));

vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    tauriAvailable: () => platformMocks.tauriAvailable,
  };
});

vi.mock('@/lib/messagePlatforms', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/messagePlatforms')>();
  return {
    ...actual,
    getMessagePlatformSnapshot: () => platformMocks.snapshot,
    requestMessagePlatform: platformMocks.requestMessagePlatform,
    loadMessagePlatforms: vi.fn(async () => {}),
    listenMessagePlatforms: vi.fn(async () => () => {}),
    connectMessagePlatform: vi.fn(async () => {}),
  };
});

vi.mock('@/lib/messagePlatformTurns', () => ({
  runMessagePlatformTurn: platformMocks.runMessagePlatformTurn,
}));

afterEach(() => {
  aiEditSnapshots.clear();
  platformMocks.requestMessagePlatform.mockReset();
  platformMocks.requestMessagePlatform.mockResolvedValue(undefined);
  platformMocks.runMessagePlatformTurn.mockReset();
  platformMocks.tauriAvailable = false;
  vi.useRealTimers();
});

describe('群通知只收集新完成回复', () => {
  it('过滤旧回复、未完成回复、本地卡片，并合并同一消息快照', () => {
    const channel: Parameters<typeof aiEditSnapshots.set>[1] = {
      key: 'a', sessionKey: 'project/session', workspaceId: 'project', sessionId: 'session',
      workflow: { version: 1, meta: {}, nodes: [], edges: [] }, cliRunIds: new Set(),
      abortController: new AbortController(), workflowSession: true, messages: [
        { id: 'old', role: 'assistant', text: '旧内容', createdAt: 90, completedAt: 99 },
        { id: 'running', role: 'assistant', text: '正在生成', createdAt: 100 },
        { id: 'card', role: 'assistant', text: '技能卡', localOnly: true, createdAt: 100, completedAt: 110 },
        { id: 'user', role: 'user', text: '输入', createdAt: 100, completedAt: 110 },
        { id: 'new', role: 'assistant', text: '完成结果', createdAt: 100, completedAt: 110 },
      ],
    };
    aiEditSnapshots.set('a', channel); aiEditSnapshots.set('b', channel);
    expect([...collectPlatformNotifications(100).values()]).toEqual([{ workspaceId: 'project', sessionId: 'session', text: '完成结果' }]);
  });

  it('localizes error replies and fallback session title in en-US vs zh-CN', async () => {
    platformMocks.runMessagePlatformTurn.mockRejectedValue(new Error('network down'));

    useStore.setState({ locale: 'en-US' });
    dispatchPlatformMessage({
      platform: 'wecom',
      messageId: 'm-en',
      chatId: 'chat-1',
      senderId: 'user-1',
      text: 'hi',
    } as never);
    await vi.waitFor(() =>
      expect(platformMocks.requestMessagePlatform).toHaveBeenCalledWith(
        'wecom',
        'send',
        expect.objectContaining({ text: 'UGS request failed: network down' }),
      ),
    );

    useStore.setState({ locale: 'zh-CN' });
    dispatchPlatformMessage({
      platform: 'wecom',
      messageId: 'm-zh',
      chatId: 'chat-1',
      senderId: 'user-1',
      text: 'hi',
    } as never);
    await vi.waitFor(() =>
      expect(platformMocks.requestMessagePlatform).toHaveBeenCalledWith(
        'wecom',
        'send',
        expect.objectContaining({ text: 'UGS 处理失败：network down' }),
      ),
    );
  });

  it('uses localized fallback session title when sending completion notifications', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1000));
    platformMocks.tauriAvailable = true;
    useStore.setState({ historyReady: true, locale: 'en-US', sessionTree: {} });

    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(MessagePlatformRunner));
    });

    aiEditSnapshots.set('notif-en', {
      key: 'notif-en',
      sessionKey: 'project/missing-session',
      workspaceId: 'project',
      sessionId: 'missing-session',
      workflow: { version: 1, meta: {}, nodes: [], edges: [] },
      cliRunIds: new Set(),
      abortController: new AbortController(),
      workflowSession: true,
      messages: [
        { id: 'msg-en', role: 'assistant', text: 'Done!', createdAt: 1001, completedAt: 1002 },
      ],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(platformMocks.requestMessagePlatform).toHaveBeenCalledWith('wecom', 'send', {
      text: 'UGS · Session\n\nDone!',
    });

    useStore.setState({ locale: 'zh-CN' });
    aiEditSnapshots.set('notif-zh', {
      key: 'notif-zh',
      sessionKey: 'project/missing-session',
      workspaceId: 'project',
      sessionId: 'missing-session',
      workflow: { version: 1, meta: {}, nodes: [], edges: [] },
      cliRunIds: new Set(),
      abortController: new AbortController(),
      workflowSession: true,
      messages: [
        { id: 'msg-zh', role: 'assistant', text: '完成！', createdAt: 1003, completedAt: 1004 },
      ],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(platformMocks.requestMessagePlatform).toHaveBeenCalledWith('wecom', 'send', {
      text: 'UGS · 会话\n\n完成！',
    });

    await act(async () => root.unmount());
  });
});
