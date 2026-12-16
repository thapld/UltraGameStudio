import type { GatewayTextRequest } from '../types';
import { fastModeHttpBody } from '@/lib/fastMode';
import { thinkingPlanForRequest } from '../thinkingPlan';
import {
  mergeUsageReports,
  usageReportFromOpenAI,
  type ModelUsageReport,
} from '@/lib/usageMeter';
import { canUseProviderDirectTransport } from '@/lib/apiConfig';
import {
  guardOpenAIPayload,
  shouldRetryWithoutResponseFormat,
  stripResponseFormat,
} from '@/lib/openaiPayloadGuard';
import { tauriAvailable, tauriFetch } from '@/lib/tauri';
import { createTraceId, redactLogSecrets } from '@/lib/traceId';
import { delay } from '@/runtime/concurrency';

export async function completeOpenAICompatible(
  request: GatewayTextRequest,
): Promise<string> {
  const apiKey = request.route.apiKey?.trim();
  if (!canUseProviderDirectTransport(apiKey, request.route.baseUrl)) {
    throw new Error('NO_API_KEY');
  }
  if (
    request.route.providerId?.startsWith('vision:') &&
    !request.route.baseUrl?.trim()
  ) {
    throw new Error('NO_BASE_URL');
  }
  const model = request.route.model?.trim();
  if (!model) throw new Error('NO_MODEL');

  const endpoint = resolveChatCompletionsEndpoint(request.route.baseUrl);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const retryDelays = /^https:\/\/generativelanguage\.googleapis\.com(?::443)?\//i.test(endpoint)
    ? [1000, 2000]
    : [];

  const isVisionOrJson = Boolean(
    (request.userImages?.length ?? 0) > 0 ||
      request.responseFormat !== undefined ||
      request.stream === false ||
      request.route.providerId?.startsWith('vision:') ||
      request.route.channelId === 'vision' ||
      request.messages?.length,
  );
  const stream = request.stream !== undefined ? request.stream : !isVisionOrJson;

  const rawBody = openAICompatibleBody(request, model, stream);
  const guarded = await guardOpenAIPayload(rawBody, {
    encodeImage: request.encodeImage,
  });

  const traceId = createTraceId('llm');

  const dispatchOnce = async (
    payload: Record<string, unknown>,
  ): Promise<Response> => {
    const init: RequestInit = {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: request.signal,
    };
    if (isVisionOrJson && tauriAvailable()) {
      return tauriFetch(endpoint, init, { traceId });
    }
    try {
      return await fetch(endpoint, init);
    } catch (err) {
      if (err instanceof TypeError) {
        // Browser WebView hit CORS / network TypeError (e.g. api-cdn.*); retry
        // via Rust proxy_http (`tauriFetch`) with non-streaming JSON.
        const fallbackPayload: Record<string, unknown> = {
          ...payload,
          stream: false,
        };
        delete fallbackPayload.stream_options;
        return tauriFetch(
          endpoint,
          {
            ...init,
            body: JSON.stringify(fallbackPayload),
          },
          { traceId },
        );
      }
      throw err;
    }
  };

  const send = async (payload: Record<string, unknown>): Promise<Response> => {
    let response = await dispatchOnce(payload);
    for (const delayMs of retryDelays) {
      if (response.status !== 503 || response.headers.has('retry-after')) break;
      await response.body?.cancel().catch(() => undefined);
      await delay(delayMs);
      request.signal?.throwIfAborted();
      response = await dispatchOnce(payload);
    }
    return response;
  };

  let currentBody: Record<string, unknown> = guarded.body;
  let allowStreamUsageRetry = stream;
  let allowResponseFormatRetry = currentBody.response_format !== undefined;

  let res = await send(currentBody);
  while (!res.ok || (stream && !res.body)) {
    const detail = await safeText(res);
    if (
      allowStreamUsageRetry &&
      shouldRetryWithoutStreamUsage(res.status, detail)
    ) {
      allowStreamUsageRetry = false;
      const nextBody = { ...currentBody };
      delete nextBody.stream_options;
      currentBody = nextBody;
      res = await send(currentBody);
      continue;
    }
    if (
      allowResponseFormatRetry &&
      shouldRetryWithoutResponseFormat(res.status, currentBody)
    ) {
      allowResponseFormatRetry = false;
      currentBody = stripResponseFormat(currentBody);
      res = await send(currentBody);
      continue;
    }
    throw new Error(
      `HTTP ${res.status}: ${redactLogSecrets(detail, [apiKey])} [trace=${traceId}]`,
    );
  }

  return readOpenAICompatibleResponse(res, request, Boolean(currentBody.stream));
}

function openAICompatibleBody(
  request: GatewayTextRequest,
  model: string,
  stream: boolean,
): Record<string, unknown> {
  // 思考深度：OpenAI 兼容体用标准 `reasoning_effort`（DeepSeek 族关闭思考时
  // 用 `thinking: {type: disabled}`，由族表的 offBody 给出）。档位拼写与开关
  // 字段全部来自 `thinkingLevels`，这里只做合并。
  const plan = thinkingPlanForRequest(request);
  const fast = fastModeHttpBody({
    adapter: request.route.adapter,
    transport: request.route.transport,
    model,
    fastModeModels: request.route.selection.fastModeModels,
  });
  const messages =
    request.messages && request.messages.length > 0
      ? request.messages
      : [
          { role: 'system', content: request.system },
          { role: 'user', content: openAICompatibleUserContent(request) },
        ];
  return {
    model,
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    max_tokens: request.maxTokens ?? 4096,
    ...(request.responseFormat ? { response_format: request.responseFormat } : {}),
    ...(plan?.openaiBody ?? {}),
    ...(fast ?? {}),
    messages,
  };
}

type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

/**
 * Build the OpenAI-compatible user content. Plain string with no images
 * (back-compat); a multimodal parts array when `userImages` are present. Both
 * `data:` and http(s) URLs are passed through as `image_url.url`, which the
 * OpenAI vision schema accepts directly.
 */
function openAICompatibleUserContent(
  request: GatewayTextRequest,
): string | OpenAIContentPart[] {
  const parts: OpenAIContentPart[] = [];
  for (const src of request.userImages ?? []) {
    const trimmed = src?.trim();
    if (!trimmed) continue;
    if (/^data:image\//i.test(trimmed) || /^https?:\/\//i.test(trimmed)) {
      parts.push({ type: 'image_url', image_url: { url: trimmed } });
    }
  }
  if (parts.length === 0) return request.userContent;
  return [...parts, { type: 'text', text: request.userContent }];
}

async function readOpenAICompatibleResponse(
  res: Response,
  request: GatewayTextRequest,
  isStreaming: boolean,
): Promise<string> {
  const contentType = res.headers.get('content-type') ?? '';
  if (/\bjson\b/i.test(contentType)) {
    return readOpenAICompatibleJson(await res.text(), request);
  }
  if (!isStreaming && !/text\/event-stream/i.test(contentType)) {
    const raw = await res.text();
    if (/^\s*\{/.test(raw)) {
      return readOpenAICompatibleJson(raw, request);
    }
    return readOpenAICompatibleSseText(raw, request);
  }
  return readOpenAICompatibleStream(res, request);
}

function readOpenAICompatibleSseText(
  raw: string,
  request: GatewayTextRequest,
): string {
  let full = '';
  let usage: ModelUsageReport | null = null;
  let finishReason: string | null = null;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      const evt = JSON.parse(data) as {
        choices?: Array<OpenAIChoice>;
        usage?: unknown;
      };
      const report = usageReportFromOpenAI(evt.usage);
      const reason = evt.choices?.[0]?.finish_reason;
      if (typeof reason === 'string') {
        finishReason = reason;
      }
      full = appendOpenAIText(full, evt.choices?.[0], request);
      if (report) {
        usage = mergeUsageReports(usage, report);
        if (usage) request.onUsage?.(usage);
      }
    } catch {
      /* ignore malformed keep-alive lines */
    }
  }
  if (!full.trim() && finishReason === 'content_filter') {
    throw new Error('Model returned empty content: response was blocked by a content safety filter.');
  }
  if (!full.trim()) {
    throw new Error('Model returned empty content: no text tokens received (possible causes: upstream authentication failure, unavailable model, or blocked request).');
  }
  return full;
}

async function readOpenAICompatibleStream(
  res: Response,
  request: GatewayTextRequest,
): Promise<string> {
  if (!res.body) throw new Error('EMPTY_STREAM_BODY');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let usage: ModelUsageReport | null = null;
  let finishReason: string | null = null;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const evt = JSON.parse(data) as {
          choices?: Array<OpenAIChoice>;
          usage?: unknown;
        };
        const report = usageReportFromOpenAI(evt.usage);
        const reason = evt.choices?.[0]?.finish_reason;
        if (typeof reason === 'string') {
          finishReason = reason;
        }
        full = appendOpenAIText(full, evt.choices?.[0], request);
        if (report) {
          usage = mergeUsageReports(usage, report);
          if (usage) request.onUsage?.(usage);
        }
      } catch {
        /* ignore malformed keep-alive lines */
      }
    }
  }
  if (!full.trim() && finishReason === 'content_filter') {
    throw new Error('Model returned empty content: response was blocked by a content safety filter.');
  }
  if (!full.trim()) {
    throw new Error('Model returned empty content: no text tokens received (possible causes: upstream authentication failure, unavailable model, or blocked request).');
  }
  return full;
}

type OpenAIChoice = {
  delta?: { content?: unknown };
  message?: { content?: unknown };
  text?: unknown;
  finish_reason?: string;
};

function readOpenAICompatibleJson(
  raw: string,
  request: GatewayTextRequest,
): string {
  let evt: {
    choices?: Array<OpenAIChoice>;
    usage?: unknown;
  };
  try {
    evt = JSON.parse(raw) as {
      choices?: Array<OpenAIChoice>;
      usage?: unknown;
    };
  } catch {
    return '';
  }
  const usage = usageReportFromOpenAI(evt.usage);
  if (usage) request.onUsage?.(usage);
  const reason = evt.choices?.[0]?.finish_reason;
  const text = appendOpenAIText('', evt.choices?.[0], request);
  if (!text.trim() && reason === 'content_filter') {
    throw new Error('Model returned empty content: response was blocked by a content safety filter.');
  }
  return text;
}

function appendOpenAIText(
  current: string,
  choice: OpenAIChoice | undefined,
  request: GatewayTextRequest,
): string {
  const delta = textFromOpenAIContent(choice?.delta?.content);
  if (delta) {
    request.onDelta?.(delta);
    return current + delta;
  }

  const text = textFromOpenAIContent(choice?.text);
  if (text) {
    request.onDelta?.(text);
    return current + text;
  }

  const message = textFromOpenAIContent(choice?.message?.content);
  if (!message) return current;
  const appended = appendMaybeCumulativeText(current, message);
  const deltaText = appended.slice(current.length);
  if (deltaText) request.onDelta?.(deltaText);
  return appended;
}

function appendMaybeCumulativeText(current: string, next: string): string {
  if (!current || !next.startsWith(current)) return current + next;
  return next;
}

function textFromOpenAIContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (
        part &&
        typeof part === 'object' &&
        'type' in part &&
        (part as { type?: unknown }).type === 'text' &&
        'text' in part &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        return (part as { text: string }).text;
      }
      return '';
    })
    .join('');
}

function shouldRetryWithoutStreamUsage(status: number, detail: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /stream_options|include_usage|unknown parameter|unrecognized request argument|extra fields/i.test(
    detail,
  );
}

export function resolveChatCompletionsEndpoint(baseUrl?: string): string {
  const raw = baseUrl?.trim().replace(/\/+$/, '');
  if (!raw) return 'https://api.openai.com/v1/chat/completions';
  if (raw.endsWith('/chat/completions')) return raw;
  if (/\/(?:v\d+(?:beta)?|openai)$/i.test(raw)) {
    return `${raw}/chat/completions`;
  }
  return `${raw}/v1/chat/completions`;
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return '<no body>';
  }
}
