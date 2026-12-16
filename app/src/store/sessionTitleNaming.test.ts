import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedGatewayRoute } from '@/lib/modelGateway/types';
import {
  generateSessionTitle,
  sessionTitleNamingPrompt,
  sessionTitleNamingSystem,
} from './sessionTitleNaming';

const gatewayMocks = vi.hoisted(() => ({
  completeGatewayText: vi.fn(),
}));

vi.mock('@/lib/modelGateway/modelGateway', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/modelGateway/modelGateway')
  >('@/lib/modelGateway/modelGateway');
  return {
    ...actual,
    completeGatewayText: gatewayMocks.completeGatewayText,
  };
});

const CJK_RE = /[\u4e00-\u9fff]/;

const dummyRoute: ResolvedGatewayRoute = {
  selection: { adapter: 'claude-code', modelClass: 'sonnet' },
  transport: 'openai-compatible',
  mode: 'direct',
  adapter: 'claude-code',
  modelClass: 'sonnet',
  providerId: 'test-provider',
  providerName: 'Test',
  channelId: 'default',
  model: 'test-model',
  apiKey: 'test-key',
  baseUrl: 'https://example.com',
  label: 'Test · test-model',
  source: 'global',
};

describe('sessionTitleNaming', () => {
  beforeEach(() => {
    gatewayMocks.completeGatewayText.mockReset();
  });

  it('emits 100% English system prompts with 0 CJK characters when locale is en-US', () => {
    const intentSys = sessionTitleNamingSystem('en-US', false);
    const summarySys = sessionTitleNamingSystem('en-US', true);

    expect(intentSys).not.toMatch(CJK_RE);
    expect(summarySys).not.toMatch(CJK_RE);
    expect(intentSys).toContain('Infer the user intent');
    expect(summarySys).toContain('first user message and the first assistant reply');
    expect(intentSys.toLowerCase()).toContain('never');
  });

  it('preserves Chinese system prompts when locale is zh-CN', () => {
    const intentSys = sessionTitleNamingSystem('zh-CN', false);
    const summarySys = sessionTitleNamingSystem('zh-CN', true);

    expect(intentSys).toContain('你是对话命名模型');
    expect(intentSys).toContain('根据首条用户消息推断用户意图');
    expect(summarySys).toContain('根据首轮用户消息和首轮助手回复生成标题');
  });

  it('formats user prompts in pure English for en-US (including "Xin chào" and image-only inputs)', () => {
    const greeting = sessionTitleNamingPrompt({
      userText: 'Xin chào',
      locale: 'en-US',
    });
    expect(greeting).not.toMatch(CJK_RE);
    expect(greeting).toContain('User input:');
    expect(greeting).toContain('Xin chào');
    expect(greeting).toContain('Infer the user intent and output a short title:');

    const withAssistantAndImages = sessionTitleNamingPrompt({
      userText: 'Fix shader bug',
      assistantText: 'Updated the fragment shader.',
      userImageCount: 2,
      locale: 'en-US',
    });
    expect(withAssistantAndImages).not.toMatch(CJK_RE);
    expect(withAssistantAndImages).toContain('First user message:');
    expect(withAssistantAndImages).toContain('Attached user images: 2 image(s) or screenshot(s).');
    expect(withAssistantAndImages).toContain('First assistant reply:');
    expect(withAssistantAndImages).toContain('Output a short title:');

    const imageOnly = sessionTitleNamingPrompt({
      userText: '',
      userImageCount: 1,
      locale: 'en-US',
    });
    expect(imageOnly).not.toMatch(CJK_RE);
    expect(imageOnly).toContain('(The user uploaded images or screenshots without text)');
  });

  it('preserves Chinese user prompt labels when locale is zh-CN', () => {
    const zhPrompt = sessionTitleNamingPrompt({
      userText: '你好',
      assistantText: '你好，有什么可以帮您？',
      userImageCount: 1,
      locale: 'zh-CN',
    });
    expect(zhPrompt).toContain('首轮用户消息：');
    expect(zhPrompt).toContain('用户附加图片：1 张图片或截图。');
    expect(zhPrompt).toContain('首轮助手回复：');
    expect(zhPrompt).toContain('请输出短标题：');
  });

  it('generateSessionTitle passes non-CJK system and userContent in en-US for "Xin chào"', async () => {
    gatewayMocks.completeGatewayText.mockResolvedValue('Vietnamese Greeting');

    const title = await generateSessionTitle({
      route: dummyRoute,
      userText: 'Xin chào',
      fallbackTitle: 'Session',
      locale: 'en-US',
    });

    expect(title).toBe('Vietnamese Greeting');
    expect(gatewayMocks.completeGatewayText).toHaveBeenCalledTimes(1);
    const call = gatewayMocks.completeGatewayText.mock.calls[0][0];
    expect(call.system).not.toMatch(CJK_RE);
    expect(call.userContent).not.toMatch(CJK_RE);
    expect(call.userContent).toContain('Xin chào');
  });
});
