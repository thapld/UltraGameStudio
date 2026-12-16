import { segmentMessage } from './segmenter';
import { hasToolSentinel } from './toolEvent';
import { cachedToolProjection } from './cachedToolProjection';
import { createBoundedTextCache } from './boundedTextCache';
import { formatClock, formatDuration } from '@/runtime/format';
import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';

const ROUTE_LINE_RE =
  /^⚙ (?:(?:(?:路由：|Route:\s*)(?<route>.*?)(?: · (?:模型：|Model:\s*)(?<model>.*))?)|(?:(?:模型：|Model:\s*)(?<modelOnly>.*)))$/m;

/** Leading `⏱ HH:MM:SS → HH:MM:SS · 耗时 …` line prepended to assistant turns. */
const TIMING_LINE_RE = /^⏱[^\n]*(?:\n|$)/;
const cleanTextCache = createBoundedTextCache<string>(128, 1_000_000);
const answerTextCache = createBoundedTextCache<string>(128, 8_000_000);

export function routeLabelFromText(text: string): string {
  const match = text.match(ROUTE_LINE_RE);
  const groups = match?.groups;
  if (!groups) return '';
  const route = groups.route?.trim() ?? '';
  const model = (groups.model ?? groups.modelOnly ?? '').trim();
  return [route, model].filter(Boolean).join(' · ');
}

export function stripRouteLine(text: string): string {
  return text.replace(ROUTE_LINE_RE, '').replace(/\n{3,}/g, '\n\n').trimStart();
}

/**
 * Strip inline tool sentinels (`<<UGS_TOOL>>...`) from a message's text so
 * search indexes and plain fallbacks never show raw protocol JSON.
 */
export function cleanMessageText(text: string): string {
  return cleanTextCache.get(text, () => {
    const visible = hasToolSentinel(text) ? cachedToolProjection(text).text : text;
    return stripRouteLine(visible.replace(TIMING_LINE_RE, ''));
  }, (value) => value.length);
}

export function renderMessageText(text: string): string {
  return stripRouteLine(text.replace(TIMING_LINE_RE, ''));
}

/**
 * Extract the leading `⏱ …` timing line verbatim (if any) so the UI can hoist
 * it out of the message bubble and pin it to the bottom of the stream.
 */
export function timingLineFromText(text: string): string {
  const match = text.match(/^⏱[^\n]*/);
  return match ? match[0] : '';
}

export function normalizeTimingLine(
  line: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  if (locale === 'zh-CN' || !line) return line;
  return line.replace(' · 耗时 ', ' · Elapsed ');
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/;

function normalizeLegacyStatusLine(line: string): string {
  return line
    .replace(/^⟳[ \t]*生成中(?:\.{3}|…)/, '⟳ Generating…')
    .replace(/^[✗×][ \t]*调用失败[ \t]*[:：][ \t]*(?=[^\r\n])/, '✗ Call failed: ')
    .replace(/^[✗×][ \t]*调用失败[ \t]*[:：]/, '✗ Call failed:')
    .replace(/^⚙[ \t]*路由：/, '⚙ Route: ')
    .replace(/^⚙[ \t]*模型：/, '⚙ Model: ')
    .replace(/^(⚙ [^\r\n]*?) · 模型：/, '$1 · Model: ')
    .replace(/^(⏱[^\r\n]*?) · 耗时 /, '$1 · Elapsed ');
}

/**
 * Normalize legacy Chinese system status/timing prefixes at render time without
 * mutating persisted history records. Preserves Markdown fenced code blocks
 * (``` / ~~~) verbatim.
 */
export function normalizeLegacyStatusText(
  text: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  if (locale === 'zh-CN' || !text) return text;

  const lines = text.split('\n');
  let activeFence: { char: '`' | '~'; len: number } | null = null;
  let changed = false;

  const out = lines.map((rawLine) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (activeFence) {
      const closeMatch = line.match(FENCE_CLOSE_RE);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFence.char &&
        closeMatch[1].length >= activeFence.len
      ) {
        activeFence = null;
      }
      return rawLine;
    }

    const openMatch = line.match(FENCE_OPEN_RE);
    if (openMatch) {
      const fence = openMatch[1];
      const info = openMatch[2];
      const fenceChar = fence[0] as '`' | '~';
      if (!(fenceChar === '`' && info.includes('`'))) {
        activeFence = { char: fenceChar, len: fence.length };
        return rawLine;
      }
    }

    const normalized = normalizeLegacyStatusLine(rawLine);
    if (normalized !== rawLine) changed = true;
    return normalized;
  });

  return changed ? out.join('\n') : text;
}

/**
 * Resolve a turn's `⏱ HH:MM:SS → HH:MM:SS · 耗时 …` label for a message.
 *
 * The leading text line is authoritative (it is what the turn actually wrote),
 * but not every assistant bubble carries one: follow-up bubbles appended to the
 * same turn, and turns whose text was rewritten while streaming, lose the
 * prefix. Fall back to the structured `createdAt` / `completedAt` pair so every
 * completed assistant turn still shows its own clock instead of only the last
 * one. Returns '' when the message cannot produce a real timing.
 */
export function turnTimingFromMessage(
  message: {
    text: string;
    createdAt?: number;
    completedAt?: number;
  },
  locale: Locale = DEFAULT_LOCALE,
): string {
  const fromText = timingLineFromText(message.text);
  if (fromText) return normalizeTimingLine(fromText, locale);
  const { createdAt, completedAt } = message;
  if (
    typeof createdAt !== 'number' ||
    !Number.isFinite(createdAt) ||
    typeof completedAt !== 'number' ||
    !Number.isFinite(completedAt) ||
    completedAt <= createdAt
  ) {
    return '';
  }
  const elapsedLabel = locale === 'zh-CN' ? '耗时' : 'Elapsed';
  return `⏱ ${formatClock(createdAt)} → ${formatClock(completedAt)} · ${elapsedLabel} ${formatDuration(
    completedAt - createdAt,
  )}`;
}

/**
 * Text payload for per-answer actions. Keeps answer prose only: no route/timing
 * chrome, reasoning, legacy tool lines, or structured tool cards.
 */
export function answerActionText(text: string): string {
  return answerTextCache.get(text, () => {
    const visible = stripRouteLine(text).replace(/^⏱[^\n]*\n/u, '');
    return segmentMessage(visible, false)
      .filter((segment) => segment.type === 'answer')
      .map((segment) => segment.text.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }, (value) => value.length);
}
