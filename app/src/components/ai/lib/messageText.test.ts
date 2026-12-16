import { describe, expect, it } from 'vitest';
import {
  answerActionText,
  normalizeLegacyStatusText,
  normalizeTimingLine,
  routeLabelFromText,
  turnTimingFromMessage,
} from './messageText';
import { encodeToolPatch } from './toolEvent';

describe('answerActionText', () => {
  it('keeps only assistant answer prose for copy and translation actions (zh-CN and en-US headers)', () => {
    const text = [
      '⚙ 路由：Claude Code · 模型：sonnet',
      '⏱ 10:00:00 → 10:00:01 · 耗时 1s',
      '<think>private reasoning</think>',
      '第一段。',
      '🔧 command_execution: npm run typecheck',
      '第二段。' +
        encodeToolPatch({
          id: 'tool-1',
          name: 'Read',
          subject: 'app/src/App.tsx',
          status: 'done',
          result: 'secret tool output',
        }),
      '第三段。',
    ].join('\n');

    expect(answerActionText(text)).toBe('第一段。\n\n第二段。\n\n第三段。');

    const englishText = [
      '⚙ Route: Claude Code · Model: sonnet',
      '⏱ 10:00:00 → 10:00:01 · Elapsed 1s',
      '<think>private reasoning</think>',
      'First paragraph.',
      'Second paragraph.',
    ].join('\n');
    expect(answerActionText(englishText)).toBe('First paragraph.\nSecond paragraph.');
    expect(routeLabelFromText(text)).toBe('Claude Code · sonnet');
    expect(routeLabelFromText(englishText)).toBe('Claude Code · sonnet');
    expect(routeLabelFromText('⚙ Model: gpt-5')).toBe('gpt-5');
    expect(routeLabelFromText('⚙ 模型：deepseek')).toBe('deepseek');
  });
});

describe('turnTimingFromMessage', () => {
  it('normalizes legacy 耗时 timing lines to Elapsed under en-US while preserving zh-CN', () => {
    const message = {
      text: '⏱ 10:00:00 → 10:00:01 · 耗时 1s\n正文',
      createdAt: 1_000,
      completedAt: 9_999,
    };
    expect(turnTimingFromMessage(message)).toBe('⏱ 10:00:00 → 10:00:01 · Elapsed 1s');
    expect(turnTimingFromMessage(message, 'en-US')).toBe('⏱ 10:00:00 → 10:00:01 · Elapsed 1s');
    expect(turnTimingFromMessage(message, 'zh-CN')).toBe('⏱ 10:00:00 → 10:00:01 · 耗时 1s');
    expect(normalizeTimingLine('⏱ 10:00:00 → 10:00:01 · 耗时 1s', 'en-US')).toBe(
      '⏱ 10:00:00 → 10:00:01 · Elapsed 1s',
    );
    expect(normalizeTimingLine('⏱ 10:00:00 → 10:00:01 · 耗时 1s', 'zh-CN')).toBe(
      '⏱ 10:00:00 → 10:00:01 · 耗时 1s',
    );
  });

  it('falls back to createdAt/completedAt when the prefix is gone (en-US default and zh-CN)', () => {
    const createdAt = new Date(2026, 0, 1, 10, 0, 0).getTime();
    const completedAt = createdAt + 11 * 60_000 + 49_000;
    expect(turnTimingFromMessage({ text: 'Body', createdAt, completedAt }))
      .toBe('⏱ 10:00:00 → 10:11:49 · Elapsed 11m 49s');
    expect(turnTimingFromMessage({ text: '正文', createdAt, completedAt }, 'zh-CN'))
      .toBe('⏱ 10:00:00 → 10:11:49 · 耗时 11m 49s');
  });

  it('returns empty for turns with no measurable span', () => {
    expect(turnTimingFromMessage({ text: '正文', createdAt: 5_000, completedAt: 5_000 }))
      .toBe('');
    expect(turnTimingFromMessage({ text: '正文' })).toBe('');
  });
});

describe('normalizeLegacyStatusText', () => {
  it('normalizes all legacy Chinese status/timing prefixes under en-US without touching prose', () => {
    const legacy = [
      '⏱ 10:00:00 → 10:00:05 · 耗时 5s',
      '⚙ 路由：Codex · 模型：gpt-5',
      '⚙ 模型：claude-sonnet',
      '⟳ 生成中…',
      '⟳ 生成中...',
      '✗ 调用失败: request timed out',
      '× 调用失败：rate limited',
      '正文里提到 ⟳ 生成中… 或 耗时 5s 或 · 模型：foo 不应被改写。',
    ].join('\n');

    expect(normalizeLegacyStatusText(legacy, 'en-US')).toBe(
      [
        '⏱ 10:00:00 → 10:00:05 · Elapsed 5s',
        '⚙ Route: Codex · Model: gpt-5',
        '⚙ Model: claude-sonnet',
        '⟳ Generating…',
        '⟳ Generating…',
        '✗ Call failed: request timed out',
        '✗ Call failed: rate limited',
        '正文里提到 ⟳ 生成中… 或 耗时 5s 或 · 模型：foo 不应被改写。',
      ].join('\n'),
    );
  });

  it('returns input verbatim under zh-CN', () => {
    const legacy = '⏱ 10:00:00 → 10:00:05 · 耗时 5s\n⚙ 路由：Codex · 模型：gpt-5\n⟳ 生成中…\n× 调用失败: err';
    expect(normalizeLegacyStatusText(legacy, 'zh-CN')).toBe(legacy);
    expect(normalizeLegacyStatusText('', 'en-US')).toBe('');
  });

  it('preserves Markdown fenced code blocks (``` and ~~~) verbatim under en-US while normalizing outside lines', () => {
    const input = [
      '⚙ 路由：Codex · 模型：gpt-5',
      '⏱ 10:00:00 → 10:00:05 · 耗时 5s',
      '',
      '```text',
      '⏱ 10:00:00 → 10:00:05 · 耗时 5s',
      '⚙ 路由：Codex · 模型：gpt-5',
      '⟳ 生成中…',
      '× 调用失败: timeout',
      '```',
      '',
      '~~~~markdown',
      '```',
      '⚙ 模型：claude-sonnet',
      '✗ 调用失败：rate limited',
      '```',
      '~~~~',
      '',
      '⟳ 生成中…',
      '× 调用失败: network error',
    ].join('\n');

    const normalized = normalizeLegacyStatusText(input, 'en-US');
    expect(normalized).toBe(
      [
        '⚙ Route: Codex · Model: gpt-5',
        '⏱ 10:00:00 → 10:00:05 · Elapsed 5s',
        '',
        '```text',
        '⏱ 10:00:00 → 10:00:05 · 耗时 5s',
        '⚙ 路由：Codex · 模型：gpt-5',
        '⟳ 生成中…',
        '× 调用失败: timeout',
        '```',
        '',
        '~~~~markdown',
        '```',
        '⚙ 模型：claude-sonnet',
        '✗ 调用失败：rate limited',
        '```',
        '~~~~',
        '',
        '⟳ Generating…',
        '✗ Call failed: network error',
      ].join('\n'),
    );

    const copied = answerActionText(normalized);
    expect(copied).toContain('⏱ 10:00:00 → 10:00:05 · 耗时 5s');
    expect(copied).toContain('⚙ 路由：Codex · 模型：gpt-5');
    expect(copied).toContain('⚙ 模型：claude-sonnet');
    expect(copied).toContain('✗ 调用失败：rate limited');
  });
});
