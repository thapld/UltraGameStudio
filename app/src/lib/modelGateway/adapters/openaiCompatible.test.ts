import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GatewayTextRequest } from '../types';
import { completeOpenAICompatible } from './openaiCompatible';
import {
  OPENAI_BODY_MAX_BYTES,
  OPENAI_IMAGE_MAX_BYTES,
  estimateDataUrlBytes,
  utf8ByteLength,
} from '@/lib/openaiPayloadGuard';

const tauriMocks = vi.hoisted(() => ({
  tauriAvailable: vi.fn(() => false),
  tauriFetch: vi.fn<typeof fetch>(),
}));

vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    tauriAvailable: tauriMocks.tauriAvailable,
    tauriFetch: tauriMocks.tauriFetch,
  };
});

function mockOpenAIStream(text: string): Response {
  const sse =
    `data: {"choices":[{"delta":{"content":${JSON.stringify(text)}}}]}\n\n` +
    'data: [DONE]\n\n';
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(sse));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function mockOpenAIStreamWithMessageContent(text: string): Response {
  const sse =
    `data: {"choices":[{"message":{"content":${JSON.stringify(text)}}}]}\n\n` +
    'data: [DONE]\n\n';
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(sse));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function mockOpenAIJson(text: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  );
}

describe('completeOpenAICompatible', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    tauriMocks.tauriAvailable.mockReset().mockReturnValue(false);
    tauriMocks.tauriFetch.mockReset();
  });

  describe('Gemini service overload', () => {
    const request: GatewayTextRequest = {
      route: {
        selection: { adapter: 'gemini', modelClass: 'models/gemini-4-hydrogen' },
        adapter: 'gemini',
        modelClass: 'models/gemini-4-hydrogen',
        model: 'models/gemini-4-hydrogen',
        transport: 'openai-compatible',
        mode: 'direct',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: 'test-key',
        label: 'MyGemini',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    };

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('retries with the same request before streaming any text', async () => {
      vi.useFakeTimers();
      const fetchMock = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('busy', { status: 503 }))
        .mockResolvedValueOnce(new Response('busy', { status: 503 }))
        .mockResolvedValueOnce(mockOpenAIStream('ok'));
      vi.stubGlobal('fetch', fetchMock);

      const onDelta = vi.fn();
      const result = expect(completeOpenAICompatible({ ...request, onDelta })).resolves.toBe('ok');
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onDelta).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2000);
      await result;
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0]);
      expect(fetchMock.mock.calls[2]).toEqual(fetchMock.mock.calls[0]);
      expect(onDelta).toHaveBeenCalledOnce();
    });

    it('reports a persistent 503 after two retries', async () => {
      vi.useFakeTimers();
      const fetchMock = vi.fn<typeof fetch>(async () => new Response('busy', { status: 503 }));
      vi.stubGlobal('fetch', fetchMock);

      const result = expect(completeOpenAICompatible(request)).rejects.toThrow('HTTP 503: busy');
      await vi.advanceTimersByTimeAsync(3000);
      await result;
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('skips the retry when the caller aborts during the wait', async () => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const fetchMock = vi.fn<typeof fetch>(async () => new Response('busy', { status: 503 }));
      vi.stubGlobal('fetch', fetchMock);

      const result = expect(completeOpenAICompatible({ ...request, signal: controller.signal }))
        .rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(100);
      controller.abort();
      await vi.advanceTimersByTimeAsync(1000);
      await result;
      expect(fetchMock).toHaveBeenCalledOnce();
    });
  });

  it('allows keyless localhost proxies without sending authorization', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'gpt-oss' },
          adapter: 'codex',
          modelClass: 'gpt-oss',
          model: 'gpt-oss',
          transport: 'openai-compatible',
          mode: 'direct',
          baseUrl: 'http://localhost:1234/v1',
          label: 'Local OpenAI-compatible',
          source: 'global',
        },
        system: 's',
        userContent: 'hello',
      }),
    ).resolves.toBe('ok');

    const call = fetchMock.mock.calls[0];
    if (!call) throw new Error('Missing fetch call');
    const init = call[1] as RequestInit;
    expect(call[0]).toBe('http://localhost:1234/v1/chat/completions');
    expect(
      (init.headers as Record<string, string>).authorization,
    ).toBeUndefined();
  });

  it.each([
    [
      'https://generativelanguage.googleapis.com/v1beta/openai',
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    ],
    [
      'https://ark.cn-beijing.volces.com/api/v3',
      'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    ],
    [
      'https://qianfan.baidubce.com/v2',
      'https://qianfan.baidubce.com/v2/chat/completions',
    ],
  ])('preserves versioned OpenAI-compatible bases: %s', async (baseUrl, endpoint) => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await completeOpenAICompatible({
      route: {
        selection: { adapter: 'codex', modelClass: 'vision-model' },
        adapter: 'codex',
        modelClass: 'vision-model',
        model: 'vision-model',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'key',
        baseUrl,
        label: 'Vision',
        source: 'global',
      },
      system: 's',
      userContent: 'describe',
      userImages: ['data:image/png;base64,AAAA'],
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(endpoint);
  });

  it('still rejects keyless official OpenAI-compatible calls', async () => {
    const fetchMock = vi.fn(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'gpt-oss' },
          adapter: 'codex',
          modelClass: 'gpt-oss',
          model: 'gpt-oss',
          transport: 'openai-compatible',
          mode: 'direct',
          label: 'OpenAI-compatible',
          source: 'global',
        },
        system: 's',
        userContent: 'hello',
      }),
    ).rejects.toThrow('NO_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads GLM-style streamed message content chunks', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      mockOpenAIStreamWithMessageContent('GLM标题'),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'gpt-oss' },
          adapter: 'codex',
          modelClass: 'gpt-oss',
          model: 'glm-5.2',
          transport: 'openai-compatible',
          mode: 'direct',
          apiKey: 'test-key',
          baseUrl: 'https://example.com/v1',
          label: 'GLM',
          source: 'global',
        },
        system: 's',
        userContent: 'hello',
      }),
    ).resolves.toBe('GLM标题');
  });

  it('reads non-streaming OpenAI-compatible JSON replies', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIJson('JSON标题'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'gpt-oss' },
          adapter: 'codex',
          modelClass: 'gpt-oss',
          model: 'glm-5.2',
          transport: 'openai-compatible',
          mode: 'direct',
          apiKey: 'test-key',
          baseUrl: 'https://example.com/v1',
          label: 'GLM',
          source: 'global',
        },
        system: 's',
        userContent: 'hello',
      }),
    ).resolves.toBe('JSON标题');
  });

  it('sends reasoning_effort for the selected thinking level', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await completeOpenAICompatible({
      route: {
        selection: {
          adapter: 'deepseek-harness',
          modelClass: 'deepseek-v4-pro',
          thinkingLevel: 'max',
        },
        adapter: 'deepseek-harness',
        modelClass: 'deepseek-v4-pro',
        model: 'deepseek-v4-pro',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'test-key',
        baseUrl: 'https://gateway.example.com/v1',
        label: 'Gateway',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe('max');
    expect(body.thinking).toBeUndefined();
  });

  it('sends service_tier fast only when that model supports it and the switch is on', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await completeOpenAICompatible({
      route: {
        selection: {
          adapter: 'codex',
          modelClass: 'gpt-6.2-sol',
          fastModeModels: ['gpt-6.2-sol'],
        },
        adapter: 'codex',
        modelClass: 'gpt-6.2-sol',
        model: 'gpt-6.2-sol',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'test-key',
        baseUrl: 'https://api.openai.com/v1',
        label: 'OpenAI',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    });

    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body.service_tier).toBe('fast');
  });

  it('maps "thinking off" to the family-specific disabled field', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await completeOpenAICompatible({
      route: {
        selection: {
          adapter: 'deepseek-harness',
          modelClass: 'deepseek-v4-pro',
          thinkingLevel: 'off',
        },
        adapter: 'deepseek-harness',
        modelClass: 'deepseek-v4-pro',
        model: 'deepseek-v4-pro',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'test-key',
        baseUrl: 'https://gateway.example.com/v1',
        label: 'Gateway',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    // DeepSeek 系端点关闭思考是 thinking.type=disabled，而不是 reasoning_effort。
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('adds no thinking field when no level is selected', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIStream('ok'));
    vi.stubGlobal('fetch', fetchMock);

    await completeOpenAICompatible({
      route: {
        selection: { adapter: 'deepseek-harness', modelClass: 'deepseek-v4-pro' },
        adapter: 'deepseek-harness',
        modelClass: 'deepseek-v4-pro',
        model: 'deepseek-v4-pro',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'test-key',
        baseUrl: 'https://gateway.example.com/v1',
        label: 'Gateway',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  it('guards vision payloads (<=160KB JPEG, <=700KB body, schema cleanup) and goes directly to custom baseUrl', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => mockOpenAIJson('{"pass":true}'));
    vi.stubGlobal('fetch', fetchMock);
    const bigPng = `data:image/png;base64,${'A'.repeat(280_000)}`;
    const loneHigh = String.fromCharCode(0xd800);

    const reply = await completeOpenAICompatible({
      route: {
        selection: { adapter: 'codex', modelClass: 'vlm-pro', providerId: 'vision:custom:cdn' },
        adapter: 'codex',
        modelClass: 'vlm-pro',
        model: 'vlm-pro',
        providerId: 'vision:custom:cdn',
        channelId: 'vision',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'sk-custom',
        baseUrl: 'https://api-cdn.example.com',
        label: 'CDN VLM',
        source: 'global',
      },
      system: 'QA',
      userContent: 'check',
      responseFormat: { type: 'json_object' },
      encodeImage: async () => new Uint8Array(150_000),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `old${loneHigh}` },
            { type: 'image_url', image_url: { url: bigPng, detail: 'high' } },
          ],
        },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }],
        },
        { role: 'tool', name: 'f', tool_call_id: 'c1', content: 'ok' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'latest-1' },
            { type: 'image_url', image_url: { url: bigPng, detail: 'high' } },
            { type: 'image_url', image_url: { url: bigPng } },
            { type: 'image_url', image_url: { url: bigPng } },
          ],
        },
      ],
    });

    expect(reply).toBe('{"pass":true}');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe('https://api-cdn.example.com/v1/chat/completions');
    expect(String(calledUrl)).not.toContain('api.openai.com');

    const rawBody = String((init as RequestInit).body);
    expect(utf8ByteLength(rawBody)).toBeLessThanOrEqual(OPENAI_BODY_MAX_BYTES);
    const parsed = JSON.parse(rawBody) as {
      stream: boolean;
      stream_options?: unknown;
      response_format?: unknown;
      messages: Array<Record<string, unknown>>;
    };
    expect(parsed.stream).toBe(false);
    expect(parsed.stream_options).toBeUndefined();
    expect(parsed.response_format).toEqual({ type: 'json_object' });
    // Old image was evicted to stay <= 700 KB; surrogates stripped.
    expect(parsed.messages[0].content).toEqual([{ type: 'text', text: 'old' }]);
    // Assistant tool_calls content is "" and tool.name removed.
    expect(parsed.messages[1].content).toBe('');
    expect('name' in parsed.messages[2]).toBe(false);
    // Latest image compressed <= 160 KB JPEG without detail.
    const latestParts = parsed.messages[3].content as Array<Record<string, unknown>>;
    const keptImg = latestParts.find((p) => p.type === 'image_url') as
      | { image_url: { url: string; detail?: string } }
      | undefined;
    expect(keptImg?.image_url.detail).toBeUndefined();
    expect(keptImg?.image_url.url.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(estimateDataUrlBytes(keptImg!.image_url.url)).toBeLessThanOrEqual(
      OPENAI_IMAGE_MAX_BYTES,
    );
  });

  it.each([400, 422])(
    'retries without response_format when gateway rejects it with HTTP %i',
    async (status) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('unsupported response_format', { status }))
        .mockResolvedValueOnce(mockOpenAIJson('{"pass":true}'));
      vi.stubGlobal('fetch', fetchMock);

      const reply = await completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'vlm' },
          adapter: 'codex',
          modelClass: 'vlm',
          model: 'vlm',
          transport: 'openai-compatible',
          mode: 'direct',
          apiKey: 'sk-test',
          baseUrl: 'https://api-cdn.example.com/v1',
          label: 'CDN',
          source: 'global',
        },
        system: 's',
        userContent: 'hi',
        responseFormat: { type: 'json_object' },
      });

      expect(reply).toBe('{"pass":true}');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
      const secondBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body));
      expect(firstBody.response_format).toEqual({ type: 'json_object' });
      expect(secondBody.response_format).toBeUndefined();
    },
  );

  it('uses tauriFetch with stream:false in Tauri for vision/JSON calls and falls back on CORS TypeError', async () => {
    tauriMocks.tauriAvailable.mockReturnValue(true);
    tauriMocks.tauriFetch.mockResolvedValueOnce(mockOpenAIJson('via-tauri'));
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const res1 = await completeOpenAICompatible({
      route: {
        selection: { adapter: 'codex', modelClass: 'vlm' },
        adapter: 'codex',
        modelClass: 'vlm',
        model: 'vlm',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'sk-test',
        baseUrl: 'https://api-cdn.example.com/v1',
        label: 'CDN',
        source: 'global',
      },
      system: 's',
      userContent: 'describe',
      userImages: ['data:image/jpeg;base64,/9j/AAAA'],
    });
    expect(res1).toBe('via-tauri');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tauriMocks.tauriFetch).toHaveBeenCalledOnce();
    const tauriBody = JSON.parse(String((tauriMocks.tauriFetch.mock.calls[0]?.[1] as RequestInit).body));
    expect(tauriBody.stream).toBe(false);

    // Non-Tauri fetch throws TypeError (CORS on api-cdn.*): falls back to tauriFetch with stream:false.
    tauriMocks.tauriAvailable.mockReturnValue(false);
    tauriMocks.tauriFetch.mockReset().mockResolvedValueOnce(mockOpenAIJson('cors-fallback'));
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const res2 = await completeOpenAICompatible({
      route: {
        selection: { adapter: 'codex', modelClass: 'vlm' },
        adapter: 'codex',
        modelClass: 'vlm',
        model: 'vlm',
        transport: 'openai-compatible',
        mode: 'direct',
        apiKey: 'sk-test',
        baseUrl: 'https://api-cdn.example.com/v1',
        label: 'CDN',
        source: 'global',
      },
      system: 's',
      userContent: 'hello',
    });
    expect(res2).toBe('cors-fallback');
    expect(tauriMocks.tauriFetch).toHaveBeenCalledOnce();
    const fallbackBody = JSON.parse(String((tauriMocks.tauriFetch.mock.calls[0]?.[1] as RequestInit).body));
    expect(fallbackBody.stream).toBe(false);
    expect(fallbackBody.stream_options).toBeUndefined();
  });

  it('rejects a vision route without baseUrl instead of falling back to api.openai.com', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'vlm', providerId: 'vision:custom:test' },
          adapter: 'codex',
          modelClass: 'vlm',
          model: 'vlm',
          providerId: 'vision:custom:test',
          transport: 'openai-compatible',
          mode: 'direct',
          apiKey: 'sk-test',
          baseUrl: '',
          label: 'Custom',
          source: 'global',
        },
        system: 's',
        userContent: 'hi',
      }),
    ).rejects.toThrow('NO_BASE_URL');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes llm traceId to tauriFetch without mutating headers and redacts secrets on HTTP error', async () => {
    tauriMocks.tauriAvailable.mockReturnValue(true);
    tauriMocks.tauriFetch.mockResolvedValueOnce(
      new Response('bad key Bearer sk-secret-llm and api_key=leak_llm', { status: 500 }),
    );

    await expect(
      completeOpenAICompatible({
        route: {
          selection: { adapter: 'codex', modelClass: 'vlm' },
          adapter: 'codex',
          modelClass: 'vlm',
          model: 'vlm',
          transport: 'openai-compatible',
          mode: 'direct',
          apiKey: 'sk-secret-llm',
          baseUrl: 'https://api-cdn.example.com/v1',
          label: 'CDN',
          source: 'global',
        },
        system: 's',
        userContent: 'describe',
        userImages: ['data:image/jpeg;base64,/9j/AAAA'],
      }),
    ).rejects.toSatisfy((err: Error) => {
      expect(err.message).toMatch(/^HTTP 500: .*\[trace=llm-[0-9a-z]+-[0-9a-z]{6}\]$/);
      expect(err.message).not.toContain('sk-secret-llm');
      expect(err.message).not.toContain('leak_llm');
      return true;
    });

    expect(tauriMocks.tauriFetch).toHaveBeenCalledOnce();
    const call = tauriMocks.tauriFetch.mock.calls[0] as unknown as [
      string,
      RequestInit,
      { traceId?: string }?,
    ];
    expect(call[2]?.traceId).toMatch(/^llm-/);
    expect(call[1].headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer sk-secret-llm',
    });
  });
});
