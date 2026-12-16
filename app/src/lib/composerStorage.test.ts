import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultComposer } from '@/store/sampleSessions';
import { personalInstructionsKey } from '@/core/personalInstructions';
import {
  loadComposer,
  loadLocale,
  loadPersonalInstructions,
  loadPersonalInstructionsByModel,
  saveComposer,
  saveLocale,
  savePersonalInstructions,
  savePersonalInstructionsByModel,
} from '@/lib/composerStorage';

const COMPOSER_KEY = 'ultragamestudio.composer.v1';
const LOCALE_KEY_V1 = 'ultragamestudio.locale.v1';
const LOCALE_KEY_V2 = 'ultragamestudio.locale.v2';
const PERSONAL_INSTRUCTIONS_BY_MODEL_KEY =
  'ultragamestudio.personalInstructionsByModel.v1';

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe('composer workspace history persistence', () => {
  it('deduplicates persisted workspace paths by normalized path', () => {
    window.localStorage.setItem(
      COMPOSER_KEY,
      JSON.stringify({
        composer: defaultComposer,
        workspaceHistory: [
          'E:\\Game',
          'e:/Game/',
          'E:\\UltraGameStudio',
          'E:\\Game\\',
        ],
      }),
    );

    expect(loadComposer()?.workspaceHistory).toEqual([
      'E:\\Game',
      'E:\\UltraGameStudio',
    ]);
  });

  it('saves workspace history without normalized duplicates', () => {
    saveComposer({
      composer: defaultComposer,
      composerBySession: {},
      workspaceHistory: ['E:\\Game', 'e:/Game/', 'E:\\UltraGameStudio'],
    });

    const raw = window.localStorage.getItem(COMPOSER_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).workspaceHistory).toEqual([
      'E:\\Game',
      'E:\\UltraGameStudio',
    ]);
  });
});

describe('personal instructions persistence', () => {
  it('round-trips personal instructions from localStorage', () => {
    savePersonalInstructions('# Personal Defaults\n\n- 默认中文');

    expect(loadPersonalInstructions()).toBe('# Personal Defaults\n\n- 默认中文');
  });

  it('seeds default instructions when model config is missing', () => {
    const claude = { adapter: 'claude-code', modelClass: 'sonnet' };
    const gemini = {
      adapter: 'gemini',
      modelClass: 'default',
      systemDefault: true,
    };
    const loaded = loadPersonalInstructionsByModel(claude, [
      claude,
      gemini,
    ]);

    expect(loaded[personalInstructionsKey(claude)]).toContain(
      'Claude Code Defaults',
    );
    expect(loaded[personalInstructionsKey(gemini)]).toContain('Gemini Defaults');

    const persisted = JSON.parse(
      window.localStorage.getItem(PERSONAL_INSTRUCTIONS_BY_MODEL_KEY) ?? '{}',
    ) as Record<string, string>;
    expect(persisted[personalInstructionsKey(gemini)]).toContain(
      'Gemini Defaults',
    );
  });

  it('keeps an explicit empty per-model config empty', () => {
    const selection = { adapter: 'gemini', modelClass: 'default' };
    window.localStorage.setItem(PERSONAL_INSTRUCTIONS_BY_MODEL_KEY, '{}');

    expect(loadPersonalInstructionsByModel(selection, [selection])).toEqual({});
  });

  it('round-trips personal instructions per model', () => {
    const claude = { adapter: 'claude-code', modelClass: 'sonnet' };
    const gemini = { adapter: 'gemini', modelClass: 'default' };
    savePersonalInstructionsByModel({
      [personalInstructionsKey(claude)]: 'Claude defaults',
      [personalInstructionsKey(gemini)]: 'Gemini defaults',
    });

    const loaded = loadPersonalInstructionsByModel();
    expect(loaded[personalInstructionsKey(claude)]).toContain('Claude defaults');
    expect(loaded[personalInstructionsKey(gemini)]).toContain('Gemini defaults');
    expect(loaded[personalInstructionsKey(claude)]).toContain(
      '使用 `larkdoc` skill；不要申请企业权限',
    );
    expect(loaded[personalInstructionsKey(gemini)]).toContain(
      '使用 `larkdoc` skill；不要申请企业权限',
    );
  });

  it('migrates the legacy single value into the selected model bucket', () => {
    const selection = {
      adapter: 'gemini',
      modelClass: 'default',
      systemDefault: true,
    };
    savePersonalInstructions('Legacy defaults');

    const loaded = loadPersonalInstructionsByModel(selection);
    expect(loaded[personalInstructionsKey(selection)]).toContain('Legacy defaults');
    expect(loaded[personalInstructionsKey(selection)]).toContain(
      '使用 `larkdoc` skill；不要申请企业权限',
    );
  });
});

describe('locale.v2 persistence', () => {
  it('defaults to en-US even when stale locale.v1 is zh-CN or navigator is non-English', () => {
    window.localStorage.setItem(LOCALE_KEY_V1, 'zh-CN');
    vi.stubGlobal('navigator', {
      languages: ['vi-VN', 'zh-CN'],
      language: 'vi-VN',
    });

    expect(loadLocale()).toBe('en-US');
  });

  it('falls back to en-US when locale.v2 contains an invalid value', () => {
    window.localStorage.setItem(LOCALE_KEY_V2, 'invalid-locale');
    expect(loadLocale()).toBe('en-US');
  });

  it('round-trips explicit saveLocale under ultragamestudio.locale.v2', () => {
    saveLocale('zh-CN');
    expect(window.localStorage.getItem(LOCALE_KEY_V2)).toBe('zh-CN');
    expect(loadLocale()).toBe('zh-CN');

    saveLocale('en-US');
    expect(window.localStorage.getItem(LOCALE_KEY_V2)).toBe('en-US');
    expect(loadLocale()).toBe('en-US');
  });
});
