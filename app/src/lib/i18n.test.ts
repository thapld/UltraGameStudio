import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOCALE,
  languageAdaptationPrompt,
  languageDirectiveReminder,
  localizePromptGroup,
  localizePromptItem,
  systemLocale,
  t,
  type Locale,
  type TranslationKey,
} from '@/lib/i18n';
import * as publicTranslation from '@/lib/publicTranslation';
import {
  __resetPluginStoreTranslationCacheForTests,
  translatePluginDescriptionCached,
} from '@/lib/pluginStoreTranslation';
import { samplePromptGroups } from '@/store/sampleSessions';

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/u;
const VIETNAMESE_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/u;

function extractLocaleKeysFromSource(source: string, locale: Locale): string[] {
  const uiFullStart = source.indexOf('const UI_FULL = {');
  const uiFullEnd = source.indexOf('} as const;', uiFullStart);
  const uiFullSection = source.slice(uiFullStart, uiFullEnd + 1);
  const startMarker = `  '${locale}': {`;
  const startIdx = uiFullSection.indexOf(startMarker);
  if (startIdx === -1) {
    throw new Error(`Locale section not found: ${locale}`);
  }

  let braceCount = 0;
  let inString = false;
  let stringChar = '';
  let endIdx = -1;
  for (let i = startIdx + startMarker.length - 1; i < uiFullSection.length; i += 1) {
    const ch = uiFullSection[i];
    if (inString) {
      if (ch === '\\' && i + 1 < uiFullSection.length) {
        i += 1;
      } else if (ch === stringChar) {
        inString = false;
      }
    } else if (ch === "'" || ch === '"') {
      inString = true;
      stringChar = ch;
    } else if (ch === '{') {
      braceCount += 1;
    } else if (ch === '}') {
      braceCount -= 1;
      if (braceCount === 0) {
        endIdx = i;
        break;
      }
    }
  }
  const section = uiFullSection.slice(startIdx, endIdx + 1);
  return [...section.matchAll(/\n\s+'([\w.]+)'\s*:/g)].map((m) => m[1]);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __resetPluginStoreTranslationCacheForTests();
});

describe('i18n core en-US default', () => {
  it('sets DEFAULT_LOCALE to en-US', () => {
    expect(DEFAULT_LOCALE).toBe('en-US');
  });

  it('has 0 missing keys and 0 CJK or Vietnamese characters in UI_FULL["en-US"]', () => {
    const source = readFileSync(resolve(__dirname, 'i18n.ts'), 'utf8');
    const zhKeys = extractLocaleKeysFromSource(source, 'zh-CN');
    const enKeys = extractLocaleKeysFromSource(source, 'en-US');

    expect(zhKeys.length).toBe(1642);
    expect(enKeys.length).toBe(zhKeys.length);

    const enKeySet = new Set(enKeys);
    const missing = zhKeys.filter((key) => !enKeySet.has(key));
    expect(missing).toEqual([]);

    for (const key of zhKeys) {
      const value = t('en-US', key as TranslationKey);
      expect(value.length).toBeGreaterThan(0);
      expect(value).not.toMatch(CJK_RE);
      expect(value).not.toMatch(VIETNAMESE_DIACRITIC_RE);
    }
  });

  it('falls back to DEFAULT_LOCALE (en-US) when a key is missing in another locale', () => {
    expect(t('ja-JP', 'projectTabs.ariaLabel')).toBe('Project tabs');
    expect(t('es-ES', 'remoteWorkspace.gateTitle')).toBe('Verify identity');
    expect(t('ko-KR', 'settings.models.minimaxLogin')).toBe('Local mcode login');
  });

  it('returns en-US from systemLocale() for vi-VN, en-US, or undefined navigator', () => {
    vi.stubGlobal('navigator', {
      languages: ['vi-VN'],
      language: 'vi-VN',
    });
    expect(systemLocale()).toBe('en-US');

    vi.stubGlobal('navigator', {
      languages: ['en-US'],
      language: 'en-US',
    });
    expect(systemLocale()).toBe('en-US');

    vi.stubGlobal('navigator', {
      languages: ['zh-CN'],
      language: 'zh-CN',
    });
    expect(systemLocale()).toBe('zh-CN');

    vi.stubGlobal('navigator', undefined);
    expect(systemLocale()).toBe('en-US');
  });

  it('produces English language directives for en-US and Chinese directives for zh-CN', () => {
    const enPrompt = languageAdaptationPrompt('en-US');
    const enReminder = languageDirectiveReminder('en-US');
    expect(enPrompt).toContain('English (en-US)');
    expect(enPrompt).not.toMatch(CJK_RE);
    expect(enReminder).toContain('[Language Directive]');
    expect(enReminder).not.toMatch(CJK_RE);

    const zhPrompt = languageAdaptationPrompt('zh-CN');
    const zhReminder = languageDirectiveReminder('zh-CN');
    expect(zhPrompt).toContain('语言要求');
    expect(zhReminder).toContain('[语言强制]');
  });

  it('localizes samplePromptGroups cleanly for both en-US and zh-CN', () => {
    expect(samplePromptGroups.length).toBeGreaterThan(0);
    for (const group of samplePromptGroups) {
      const enGroup = localizePromptGroup(group, 'en-US');
      const zhGroup = localizePromptGroup(group, 'zh-CN');
      expect(enGroup.label.length).toBeGreaterThan(0);
      expect(enGroup.label).not.toMatch(CJK_RE);
      expect(zhGroup.label.length).toBeGreaterThan(0);

      for (const item of group.items) {
        const enItem = localizePromptItem(item, 'en-US');
        const zhItem = localizePromptItem(item, 'zh-CN');
        expect(enItem.label.length).toBeGreaterThan(0);
        expect(enItem.text.length).toBeGreaterThan(0);
        expect(enItem.label).not.toMatch(CJK_RE);
        expect(enItem.text).not.toMatch(CJK_RE);
        expect(zhItem.label.length).toBeGreaterThan(0);
        expect(zhItem.text.length).toBeGreaterThan(0);
      }
    }
  });

  it('translates plugin descriptions to en-US with zh-CN source locale without misrouting', async () => {
    const spy = vi
      .spyOn(publicTranslation, 'translatePublicText')
      .mockResolvedValue('Game workflow plugin');

    const result = await translatePluginDescriptionCached(
      'plugin-1',
      '游戏工作流插件',
      'en-US',
    );
    expect(result).toBe('Game workflow plugin');
    expect(spy).toHaveBeenCalledWith('游戏工作流插件', 'en-US', 'zh-CN');
  });
});
