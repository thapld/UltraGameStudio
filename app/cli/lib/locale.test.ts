import { afterEach, describe, expect, it } from 'vitest';
import { cliLocale, cliText, isCliZh } from './locale';

describe('cli locale', () => {
  const prev = process.env.UGS_LOCALE;

  afterEach(() => {
    if (prev === undefined) delete process.env.UGS_LOCALE;
    else process.env.UGS_LOCALE = prev;
  });

  it('defaults to en-US when UGS_LOCALE is unset or non-zh-CN', () => {
    delete process.env.UGS_LOCALE;
    expect(cliLocale()).toBe('en-US');
    expect(isCliZh()).toBe(false);
    expect(cliText('English', '中文')).toBe('English');

    process.env.UGS_LOCALE = 'ja-JP';
    expect(cliLocale()).toBe('en-US');
    expect(isCliZh()).toBe(false);
  });

  it('switches to zh-CN when UGS_LOCALE=zh-CN', () => {
    process.env.UGS_LOCALE = 'zh-CN';
    expect(cliLocale()).toBe('zh-CN');
    expect(isCliZh()).toBe(true);
    expect(cliText('English', '中文')).toBe('中文');
  });

  it('honors explicit locale override over UGS_LOCALE', () => {
    process.env.UGS_LOCALE = 'zh-CN';
    expect(cliLocale('en-US')).toBe('en-US');
    expect(isCliZh('en-US')).toBe(false);
    expect(cliText('English', '中文', 'en-US')).toBe('English');

    delete process.env.UGS_LOCALE;
    expect(cliLocale('zh-CN')).toBe('zh-CN');
    expect(isCliZh('zh-CN')).toBe(true);
    expect(cliText('English', '中文', 'zh-CN')).toBe('中文');
  });
});
