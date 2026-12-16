import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANIMATION_PROVIDERS,
  animationProviderDisplayEndpointPlaceholder,
  animationProviderDisplayLabel,
  animationProviderDisplayNote,
  DEFAULT_ANIMATION_GENERATION_SETTINGS,
  generateAnimation,
} from './animationGeneration';
import {
  CAPTURE_PERF_SKILLS,
  capturePerfCategoryLabel,
  capturePerfSkillDisplaySummary,
  type CapturePerfSkillCategory,
} from './capturePerfSkills';
import {
  FREE_CHANNELS,
  freeChannelDisplayLabel,
  freeChannelDisplayNote,
} from './freeChannels';
import { GAME_EXPERTS, type GameExpertDefinition } from './gameExperts';
import {
  localizedGameExpertRole,
  localizedGameExpertSummary,
} from './gameExpertI18n';
import {
  DEFAULT_MESH_LIBRARY_SETTINGS,
  MESH_LIBRARIES,
  meshLibraryCategoryLabel,
  meshLibraryDisplayKeyLabel,
  meshLibraryDisplayKeyPlaceholder,
  meshLibraryDisplayLabel,
  meshLibraryDisplayNote,
  searchMeshLibraries,
} from './meshLibrary';
import {
  MUSIC_PROVIDERS,
  musicProviderDisplayKeyLabel,
  musicProviderDisplayLabel,
  musicProviderDisplayNote,
} from './musicGeneration';
import {
  SPEECH_PROVIDERS,
  speechProviderDisplayAccountIdLabel,
  speechProviderDisplayDefaultVoicePlaceholder,
  speechProviderDisplayKeyLabel,
  speechProviderDisplayLabel,
  speechProviderDisplayNote,
} from './speechGeneration';
import {
  SPRITE_PROVIDERS,
  spriteProviderDisplayLabel,
  spriteProviderDisplayNote,
} from './spriteGeneration';
import {
  THREE_D_PROVIDERS,
  THREE_D_RIGGING_PROVIDERS,
  threeDProviderDisplayLabel,
  threeDProviderDisplayNote,
  threeDRiggingProviderDisplayCommandPlaceholder,
  threeDRiggingProviderDisplayEndpointPlaceholder,
  threeDRiggingProviderDisplayKeyPlaceholder,
  threeDRiggingProviderDisplayLabel,
  threeDRiggingProviderDisplayNote,
} from './threeDGeneration';
import {
  UI_DESIGN_CHANNELS,
  uiDesignChannelCategoryLabel,
  uiDesignChannelDisplayDownloadLinks,
  uiDesignChannelDisplayNote,
} from './uiDesignChannels';
import {
  VIDEO_PROVIDERS,
  videoProviderDisplayEndpointPlaceholder,
  videoProviderDisplayKeyLabel,
  videoProviderDisplayLabel,
  videoProviderDisplayNote,
} from './videoGeneration';
import {
  VISION_PROVIDERS,
  visionProviderDisplayKeyPlaceholder,
  visionProviderDisplayLabel,
  visionProviderDisplayNote,
} from './visionModel';
import {
  WORLD_MODEL_PROVIDERS,
  worldModelProviderDisplayLabel,
  worldModelProviderDisplayNote,
} from './worldModel';
import { streamAnthropic } from './anthropic';
import { completeOpenAICompatible } from './modelGateway/adapters/openaiCompatible';
import { completeGatewayText, resolveCliGatewayRoute } from './modelGateway/modelGateway';
import { createReviewCompletionInvoker } from './modelGateway/reviewCompletionGateway';
import { createSkillReviewModelPort } from './modelGateway/skillReviewGateway';
import type { ResolvedGatewayRoute } from './modelGateway/types';

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;

function expectNoCjk(value: string | undefined, context: string): void {
  if (!value) return;
  expect(value, `${context} leaked CJK: ${value}`).not.toMatch(CJK_RE);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Slice 1 media/vision/free-channel/asset catalog display helpers', () => {
  it('eliminates CJK from VIDEO_PROVIDERS display helpers in en-US while preserving zh-CN and raw constants', () => {
    for (const provider of VIDEO_PROVIDERS) {
      expectNoCjk(videoProviderDisplayLabel(provider, 'en-US'), `video label ${provider.id}`);
      expectNoCjk(videoProviderDisplayNote(provider, 'en-US'), `video note ${provider.id}`);
      expectNoCjk(videoProviderDisplayKeyLabel(provider, 'en-US'), `video keyLabel ${provider.id}`);
      expectNoCjk(
        videoProviderDisplayEndpointPlaceholder(provider, 'en-US'),
        `video endpoint ${provider.id}`,
      );
      expect(videoProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(videoProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
      expect(videoProviderDisplayKeyLabel(provider, 'zh-CN')).toBe(provider.keyLabel);
      expect(videoProviderDisplayEndpointPlaceholder(provider, 'zh-CN')).toBe(
        provider.endpointPlaceholder,
      );
    }
    const seedance = VIDEO_PROVIDERS.find((p) => p.id === 'bytedance-seedance')!;
    expect(seedance.label).toBe('字节豆包 Seedance（火山方舟）');
    expect(videoProviderDisplayLabel(seedance, 'en-US')).toBe('ByteDance Seedance (Volcengine Ark)');
  });

  it('eliminates CJK from SPEECH_PROVIDERS display helpers in en-US while preserving zh-CN', () => {
    for (const provider of SPEECH_PROVIDERS) {
      expectNoCjk(speechProviderDisplayLabel(provider, 'en-US'), `speech label ${provider.id}`);
      expectNoCjk(speechProviderDisplayNote(provider, 'en-US'), `speech note ${provider.id}`);
      expectNoCjk(speechProviderDisplayKeyLabel(provider, 'en-US'), `speech keyLabel ${provider.id}`);
      expectNoCjk(
        speechProviderDisplayAccountIdLabel(provider, 'en-US'),
        `speech accountIdLabel ${provider.id}`,
      );
      expectNoCjk(
        speechProviderDisplayDefaultVoicePlaceholder(provider, 'en-US'),
        `speech voicePlaceholder ${provider.id}`,
      );
      expect(speechProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(speechProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
    const cosy = SPEECH_PROVIDERS.find((p) => p.id === 'local-cosyvoice')!;
    expect(cosy.defaultVoice).toBe('中文女');
    expectNoCjk(speechProviderDisplayDefaultVoicePlaceholder(cosy, 'en-US'), 'cosy voice placeholder');
    expect(speechProviderDisplayDefaultVoicePlaceholder(cosy, 'zh-CN')).toBe('中文女');
  });

  it('eliminates CJK from MUSIC_PROVIDERS display helpers in en-US while preserving zh-CN', () => {
    for (const provider of MUSIC_PROVIDERS) {
      expectNoCjk(musicProviderDisplayLabel(provider, 'en-US'), `music label ${provider.id}`);
      expectNoCjk(musicProviderDisplayNote(provider, 'en-US'), `music note ${provider.id}`);
      expectNoCjk(musicProviderDisplayKeyLabel(provider, 'en-US'), `music keyLabel ${provider.id}`);
      expect(musicProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(musicProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
  });

  it('eliminates CJK from THREE_D_PROVIDERS & THREE_D_RIGGING_PROVIDERS display helpers in en-US while preserving zh-CN', () => {
    for (const provider of THREE_D_PROVIDERS) {
      expectNoCjk(threeDProviderDisplayLabel(provider, 'en-US'), `3d label ${provider.id}`);
      expectNoCjk(threeDProviderDisplayNote(provider, 'en-US'), `3d note ${provider.id}`);
      expect(threeDProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
    for (const provider of THREE_D_RIGGING_PROVIDERS) {
      expectNoCjk(threeDRiggingProviderDisplayLabel(provider, 'en-US'), `rig label ${provider.id}`);
      expectNoCjk(threeDRiggingProviderDisplayNote(provider, 'en-US'), `rig note ${provider.id}`);
      expectNoCjk(
        threeDRiggingProviderDisplayEndpointPlaceholder(provider, 'en-US'),
        `rig endpoint ${provider.id}`,
      );
      expectNoCjk(
        threeDRiggingProviderDisplayKeyPlaceholder(provider, 'en-US'),
        `rig keyPlaceholder ${provider.id}`,
      );
      expectNoCjk(
        threeDRiggingProviderDisplayCommandPlaceholder(provider, 'en-US'),
        `rig commandPlaceholder ${provider.id}`,
      );
      expect(threeDRiggingProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(threeDRiggingProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
  });

  it('eliminates CJK from WORLD_MODEL_PROVIDERS, VISION_PROVIDERS, FREE_CHANNELS, and SPRITE_PROVIDERS in en-US while preserving zh-CN', () => {
    for (const provider of WORLD_MODEL_PROVIDERS) {
      expectNoCjk(worldModelProviderDisplayLabel(provider, 'en-US'), `world label ${provider.id}`);
      expectNoCjk(worldModelProviderDisplayNote(provider, 'en-US'), `world note ${provider.id}`);
      expect(worldModelProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(worldModelProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
    for (const provider of VISION_PROVIDERS) {
      expectNoCjk(visionProviderDisplayLabel(provider, 'en-US'), `vision label ${provider.id}`);
      expectNoCjk(visionProviderDisplayNote(provider, 'en-US'), `vision note ${provider.id}`);
      expectNoCjk(
        visionProviderDisplayKeyPlaceholder(provider, 'en-US'),
        `vision keyPlaceholder ${provider.id}`,
      );
      expect(visionProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(visionProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
    for (const channel of FREE_CHANNELS) {
      expectNoCjk(freeChannelDisplayLabel(channel, 'en-US'), `free label ${channel.id}`);
      expectNoCjk(freeChannelDisplayNote(channel, 'en-US'), `free note ${channel.id}`);
      expect(freeChannelDisplayLabel(channel, 'zh-CN')).toBe(channel.label);
      expect(freeChannelDisplayNote(channel, 'zh-CN')).toBe(channel.note);
    }
    for (const provider of SPRITE_PROVIDERS) {
      expectNoCjk(spriteProviderDisplayLabel(provider, 'en-US'), `sprite label ${provider.id}`);
      expectNoCjk(spriteProviderDisplayNote(provider, 'en-US'), `sprite note ${provider.id}`);
      expect(spriteProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(spriteProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
  });

  it('eliminates CJK from ANIMATION_PROVIDERS, MESH_LIBRARIES, UI_DESIGN_CHANNELS, and CAPTURE_PERF_SKILLS in en-US while preserving zh-CN', async () => {
    for (const provider of ANIMATION_PROVIDERS) {
      expectNoCjk(animationProviderDisplayLabel(provider, 'en-US'), `anim label ${provider.id}`);
      expectNoCjk(animationProviderDisplayNote(provider, 'en-US'), `anim note ${provider.id}`);
      expectNoCjk(
        animationProviderDisplayEndpointPlaceholder(provider, 'en-US'),
        `anim endpoint ${provider.id}`,
      );
      expect(animationProviderDisplayLabel(provider, 'zh-CN')).toBe(provider.label);
      expect(animationProviderDisplayNote(provider, 'zh-CN')).toBe(provider.note);
    }
    const animFallbackEn = await generateAnimation(
      { prompt: '/anim roll dodge', mode: 'generate', locale: 'en-US' },
      DEFAULT_ANIMATION_GENERATION_SETTINGS,
    );
    expectNoCjk(animFallbackEn.fallbackReason, 'animation fallbackReason en-US');

    for (const library of MESH_LIBRARIES) {
      expectNoCjk(meshLibraryDisplayLabel(library, 'en-US'), `mesh label ${library.id}`);
      expectNoCjk(meshLibraryDisplayNote(library, 'en-US'), `mesh note ${library.id}`);
      expectNoCjk(meshLibraryDisplayKeyLabel(library, 'en-US'), `mesh keyLabel ${library.id}`);
      expectNoCjk(
        meshLibraryDisplayKeyPlaceholder(library, 'en-US'),
        `mesh keyPlaceholder ${library.id}`,
      );
      expectNoCjk(meshLibraryCategoryLabel(library.category, 'en-US'), `mesh cat ${library.category}`);
      expect(meshLibraryDisplayNote(library, 'zh-CN')).toBe(library.note);
    }
    const meshSearchEn = await searchMeshLibraries(
      'chest',
      { ...DEFAULT_MESH_LIBRARY_SETTINGS, enabledIds: ['poly-pizza'], apiKeys: {} },
      undefined,
      'en-US',
    );
    expectNoCjk(meshSearchEn.linkOuts[0]?.reason, 'mesh linkOut reason en-US');
    const meshSearchZh = await searchMeshLibraries(
      'chest',
      { ...DEFAULT_MESH_LIBRARY_SETTINGS, enabledIds: ['poly-pizza'], apiKeys: {} },
      undefined,
      'zh-CN',
    );
    expect(meshSearchZh.linkOuts[0]?.reason).toContain('未配置');

    for (const channel of UI_DESIGN_CHANNELS) {
      expectNoCjk(uiDesignChannelDisplayNote(channel, 'en-US'), `ui note ${channel.id}`);
      expectNoCjk(uiDesignChannelCategoryLabel(channel.category, 'en-US'), `ui cat ${channel.category}`);
      for (const link of uiDesignChannelDisplayDownloadLinks(channel.downloadLinks, 'en-US')) {
        expectNoCjk(link.label, `ui download link ${channel.id}`);
      }
      expect(uiDesignChannelDisplayNote(channel, 'zh-CN')).toBe(channel.note);
    }

    const categories: CapturePerfSkillCategory[] = [
      'gpu-frame',
      'gpu-trace',
      'engine-trace',
      'android-trace',
      'android-memory',
    ];
    for (const cat of categories) {
      expectNoCjk(capturePerfCategoryLabel(cat, 'en-US'), `capturePerf cat ${cat}`);
    }
    expect(capturePerfCategoryLabel('gpu-frame', 'zh-CN')).toBe('GPU 抓帧');
    for (const skill of CAPTURE_PERF_SKILLS) {
      expectNoCjk(capturePerfSkillDisplaySummary(skill, 'en-US'), `capturePerf summary ${skill.id}`);
      expect(capturePerfSkillDisplaySummary(skill, 'zh-CN')).toBe(skill.summary);
    }
  });

  it('localizes summary and role for all 52 built-in GAME_EXPERTS while keeping zh-CN and custom fallback', () => {
    for (const expert of GAME_EXPERTS) {
      const summaryEn = localizedGameExpertSummary(expert, 'en-US');
      const roleEn = localizedGameExpertRole(expert, 'en-US');
      expect(summaryEn, `${expert.id} summary`).toBeTruthy();
      expect(roleEn, `${expert.id} role`).toBeTruthy();
      expectNoCjk(summaryEn, `expert summary ${expert.id}`);
      expectNoCjk(roleEn, `expert role ${expert.id}`);
      expect(localizedGameExpertSummary(expert, 'zh-CN')).toBe(expert.summary);
      expect(localizedGameExpertRole(expert, 'zh-CN')).toBe(expert.role);
    }
    const custom: GameExpertDefinition = {
      id: 'custom-test',
      name: 'Custom Test',
      group: 'Custom',
      summary: 'Custom Summary',
      role: 'Custom Role',
      triggers: [],
      guidance: [],
      boundaries: [],
      defaultRank: 999,
    };
    expect(localizedGameExpertSummary(custom, 'en-US')).toBe('Custom Summary');
    expect(localizedGameExpertRole(custom, 'en-US')).toBe('Custom Role');
  });

  it('emits English errors without CJK from modelGateway and anthropic adapters while preserving error codes', async () => {
    const oaiRoute: ResolvedGatewayRoute = {
      selection: { adapter: 'codex', modelClass: 'default' },
      adapter: 'codex',
      modelClass: 'default',
      model: 'gpt-test',
      transport: 'openai-compatible',
      mode: 'direct',
      apiKey: 'sk-test',
      baseUrl: 'https://api.example.com/v1',
      label: 'Test',
      source: 'global',
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        'data: {"choices":[{"delta":{"content":""},"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await expect(
      completeOpenAICompatible({ route: oaiRoute, system: '', userContent: 'hi', stream: true }),
    ).rejects.toThrow(/^Model returned empty content:/);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { content: '   ' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    await expect(
      completeGatewayText({ route: oaiRoute, system: '', userContent: 'hi', stream: false }),
    ).rejects.toThrow(/^Model returned empty content/);

    await expect(
      resolveCliGatewayRoute({ adapter: 'claude-code', modelClass: 'sonnet', channelId: 'missing' }, true),
    ).rejects.toThrow('No coding CLI model is available.');

    expect(() =>
      createReviewCompletionInvoker({ adapter: 'claude-code', modelClass: 'sonnet', systemDefault: true }, { maxCalls: 0 }),
    ).toThrow(/^REVIEW_INVALID_BUDGET: review budget/);

    expect(() =>
      createSkillReviewModelPort({ adapter: 'claude-code', modelClass: 'sonnet', systemDefault: true }),
    ).toThrow(/^SKILL_REVIEW_UNAVAILABLE: review model/);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        'event: message_stop\ndata: {"type":"message_stop","message":{"stop_reason":"content_filter"}}\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await expect(
      streamAnthropic({
        apiKey: 'sk-ant-test',
        baseUrl: 'https://api.example.com',
        system: '',
        userContent: 'hi',
        model: 'claude-sonnet-4-6',
      }),
    ).rejects.toThrow(/^Model returned empty content:/);
  });
});
