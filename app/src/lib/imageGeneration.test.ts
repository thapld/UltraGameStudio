import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateCloudflareImage, tauriAvailable } from '@/lib/tauri';
import {
  DEFAULT_IMAGE_GENERATION_SETTINGS,
  IMAGE_PROVIDERS,
  generateImage,
  imageProviderBaseUrl,
  imageProviderById,
  imageProviderReady,
  imageProviderSupportsComfyUiGraph,
  imageProviders,
  looksLikeImageGenerationRequest,
  normalizeImageGenerationSettings,
  preferredReadyImageProviderId,
  stripImageCommand,
} from './imageGeneration';

const tauriIpc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauriIpc.invoke }));

vi.mock('@/lib/tauri', async () => ({
  ...(await vi.importActual<object>('@/lib/tauri')),
  generateCloudflareImage: vi.fn(),
  tauriAvailable: vi.fn(() => false),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  tauriIpc.invoke.mockReset();
  delete (globalThis as Record<string, unknown>).isTauri;
  vi.mocked(generateCloudflareImage).mockReset();
  vi.mocked(tauriAvailable).mockReset();
  vi.mocked(tauriAvailable).mockReturnValue(false);
});

describe('image generation settings and routing', () => {
  it('marks only ComfyUI-deployment channels as node-graph capable', () => {
    expect(imageProviderSupportsComfyUiGraph('local-comfyui')).toBe(true);
    // Every other online/aggregator channel only accepts a text prompt.
    expect(imageProviderSupportsComfyUiGraph('siliconflow')).toBe(false);
    expect(imageProviderSupportsComfyUiGraph('replicate')).toBe(false);
    expect(imageProviderSupportsComfyUiGraph('google-gemini-image')).toBe(false);
    const supported = IMAGE_PROVIDERS.filter((p) =>
      imageProviderSupportsComfyUiGraph(p.id),
    );
    expect(supported.map((p) => p.id)).toEqual(['local-comfyui']);
  });

  it('exposes the ComfyUI channel with an expanded README-aligned model list', () => {
    const comfy = imageProviderById('local-comfyui');
    expect(comfy.models).toEqual(expect.arrayContaining([
      'flux2',
      'qwen-image',
      'hidream',
      'z-image-turbo',
      'sd3.5-large',
    ]));
    expect(comfy.models.length).toBeGreaterThan(15);
  });

  it('detects explicit image generation requests', () => {
    expect(looksLikeImageGenerationRequest('帮我生成一张赛博朋克头像')).toBe(true);
    expect(looksLikeImageGenerationRequest('/image a minimal app icon')).toBe(true);
    expect(looksLikeImageGenerationRequest('create a poster for launch')).toBe(true);
    expect(looksLikeImageGenerationRequest('修复这个 TypeScript 类型错误')).toBe(false);
  });

  it('strips image command prefixes without eating the actual prompt', () => {
    expect(stripImageCommand('/image a red robot')).toBe('a red robot');
    expect(stripImageCommand('请帮我生成一张山水海报')).toBe('山水海报');
  });

  it('normalizes persisted settings conservatively', () => {
    const settings = normalizeImageGenerationSettings({
      enabled: false,
      showComposerModelSelect: true,
      preferredProviderId: 'pollinations',
      providerKeys: { pollinations: ' token ', unknown: 'x' },
      providerModels: { pollinations: ' flux ' },
      providerModelLists: {
        pollinations: [' custom-image ', 'CUSTOM-IMAGE', '', 42],
        unknown: ['ignored'],
      },
    });
    expect(settings.enabled).toBe(true);
    expect(settings.showComposerModelSelect).toBe(true);
    expect(settings.preferredProviderId).toBe('pollinations');
    expect(settings.providerKeys.pollinations).toBe('token');
    expect(settings.providerModels.pollinations).toBe('flux');
    expect(settings.providerModelLists.pollinations).toEqual(['custom-image']);
  });

  it('normalizes custom image providers and keeps them selectable', () => {
    const settings = normalizeImageGenerationSettings({
      preferredProviderId: 'custom:my-router',
      customProviders: [
        {
          id: 'custom:my-router',
          label: 'My Router',
          category: 'commercial',
          apiKind: 'openai-images',
          defaultModel: 'router-image',
          models: ['router-image', 'router-image-fast'],
          needsKey: true,
          local: false,
          defaultBaseUrl: 'https://images.example.com/v1/',
          supportsBaseUrl: true,
          endpointPlaceholder: '',
          note: 'Custom OpenAI-compatible route.',
        },
      ],
      providerKeys: { 'custom:my-router': ' key ', unknown: 'x' },
      providerModels: { 'custom:my-router': ' router-image-fast ' },
    });

    expect(settings.preferredProviderId).toBe('custom:my-router');
    expect(settings.customProviders).toHaveLength(1);
    expect(settings.providerKeys['custom:my-router']).toBe('key');
    expect(imageProviders(settings).some((provider) => provider.id === 'custom:my-router')).toBe(true);
    expect(imageProviderById('custom:my-router', settings).label).toBe('My Router');
    expect(imageProviderBaseUrl('custom:my-router', settings)).toBe('https://images.example.com/v1');
    expect(imageProviderReady('custom:my-router', settings)).toBe(true);
  });

  it('does not route anonymous fallback traffic to Pollinations', () => {
    const settings = {
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      preferredProviderId: 'cloudflare' as const,
      providerKeys: {},
      providerAccountIds: {},
    };
    expect(imageProviderReady('cloudflare', settings)).toBe(false);
    expect(imageProviderReady('pollinations', settings)).toBe(false);
    expect(preferredReadyImageProviderId(settings)).toBe('ai-horde');
  });

  it('uses direct credential and endpoint links for image providers', () => {
    expect(imageProviderBaseUrl('pollinations')).toBe('https://gen.pollinations.ai');
    expect(imageProviderBaseUrl('recraft')).toBe('https://external.api.recraft.ai/v1');
    expect(imageProviderBaseUrl('google-imagen')).toBe(
      'https://generativelanguage.googleapis.com/v1beta',
    );
    expect(imageProviderById('pollinations').credentialUrl).toBe(
      'https://enter.pollinations.ai',
    );
    expect(imageProviderById('siliconflow').credentialUrl).toBe(
      'https://cloud.siliconflow.cn/account/ak',
    );
    expect(imageProviderById('zhipu-cogview').credentialUrl).toBe(
      'https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys',
    );
    expect(imageProviderById('dashscope-wanx').credentialUrl).toBe(
      'https://bailian.console.aliyun.com/?apiKey=1#/api-key-center',
    );
    expect(imageProviderById('ai-horde').credentialUrl).toBe(
      'https://stablehorde.net/register',
    );
    expect(imageProviderById('replicate').credentialUrl).toBe(
      'https://replicate.com/account/api-tokens',
    );
  });

  it('splits image providers into free-credit and commercial categories', () => {
    const freeCredit = IMAGE_PROVIDERS.filter(
      (provider) => provider.category === 'free-credit',
    ).map((provider) => provider.id);
    const commercial = IMAGE_PROVIDERS.filter(
      (provider) => provider.category === 'commercial',
    ).map((provider) => provider.id);

    expect(freeCredit).toEqual([
      'agnes-image',
      'siliconflow',
      'cloudflare',
      'pollinations',
      'ai-horde',
      'local-comfyui',
      'local-vllm-image',
      'replicate',
      'fal-ai',
      'runware',
    ]);
    expect(commercial).toEqual([
      'openai-image',
      'openai-compatible-image-router',
      'flow-router',
      'google-gemini-image',
      'google-imagen',
      'bfl-flux',
      'ideogram',
      'recraft',
      'stability-ai',
      'adobe-firefly',
      'luma-photon',
      'xai-grok-imagine',
      'zhipu-cogview',
      'dashscope-wanx',
      'minimax',
      'volcengine-seedream',
      'byteplus-seedream',
    ]);
  });

  it('parses OpenAI-style and nested image provider responses', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            image_urls: ['https://example.com/generated.png'],
          },
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    const result = await generateImage(
      {
        prompt: '/image 一张中文海报',
        providerId: 'minimax',
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { minimax: 'test-key' },
        providerAccountIds: {},
        providerBaseUrls: {},
        providerModels: {},
      },
    );

    expect(result.providerId).toBe('minimax');
    expect(result.prompt).toBe('一张中文海报');
    expect(result.images).toEqual(['https://example.com/generated.png']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.minimax.io/v1/image_generation',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('calls OpenAI-compatible image providers such as Recraft', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://example.com/recraft.png' }],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const result = await generateImage(
      {
        prompt: '/image brand icon',
        providerId: 'recraft',
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { recraft: 'test-key' },
        providerAccountIds: {},
        providerBaseUrls: {},
        providerModels: {},
      },
    );

    expect(result.images).toEqual(['https://example.com/recraft.png']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://external.api.recraft.ai/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-key',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('calls custom OpenAI-compatible image providers', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://example.com/custom.png' }],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    const settings = normalizeImageGenerationSettings({
      enabled: true,
      preferredProviderId: 'custom:my-router',
      customProviders: [
        {
          id: 'custom:my-router',
          label: 'My Router',
          category: 'commercial',
          apiKind: 'openai-images',
          defaultModel: 'router-image',
          models: ['router-image'],
          needsKey: true,
          local: false,
          defaultBaseUrl: 'https://images.example.com/v1',
          supportsBaseUrl: true,
          endpointPlaceholder: 'https://images.example.com/v1',
          note: 'Custom OpenAI-compatible route.',
        },
      ],
      providerKeys: { 'custom:my-router': 'test-key' },
      providerAccountIds: {},
      providerBaseUrls: {},
      providerModels: {},
    });

    const result = await generateImage(
      {
        prompt: '/image brand icon',
      },
      settings,
    );

    expect(result.providerId).toBe('custom:my-router');
    expect(result.images).toEqual(['https://example.com/custom.png']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://images.example.com/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-key',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('routes Cloudflare image generation through the desktop backend when available', async () => {
    vi.mocked(tauriAvailable).mockReturnValue(true);
    vi.mocked(generateCloudflareImage).mockResolvedValue('data:image/png;base64,aW1hZ2U=');
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    const result = await generateImage(
      {
        prompt: '/image 海岛猫带领同伴准备战斗',
        providerId: 'cloudflare',
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { cloudflare: 'cfut-test' },
        providerAccountIds: { cloudflare: 'account-id' },
        providerBaseUrls: {},
        providerModels: {
          cloudflare: '@cf/black-forest-labs/flux-1-schnell',
        },
      },
    );

    expect(result.images).toEqual(['data:image/png;base64,aW1hZ2U=']);
    expect(generateCloudflareImage).toHaveBeenCalledWith({
      accountId: 'account-id',
      apiKey: 'cfut-test',
      model: '@cf/black-forest-labs/flux-1-schnell',
      prompt: '海岛猫带领同伴准备战斗',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses Google Imagen base64 predictions', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          predictions: [
            {
              bytesBase64Encoded: 'aW1hZ2U=',
              mimeType: 'image/png',
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const result = await generateImage(
      {
        prompt: '/image product photo',
        providerId: 'google-imagen',
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'google-imagen': 'test-key' },
        providerAccountIds: {},
        providerBaseUrls: {},
        providerModels: {},
      },
    );

    expect(result.images).toEqual(['data:image/png;base64,aW1hZ2U=']);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict?key=test-key',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });
});

describe('flow-router preset and /images/edits reskin', () => {
  it('registers flow-router in IMAGE_PROVIDERS and requires baseUrl + Bearer key', () => {
    const def = imageProviderById('flow-router');
    expect(def.id).toBe('flow-router');
    expect(def.needsKey).toBe(true);
    expect(def.supportsBaseUrl).toBe(true);
    expect(
      imageProviderReady('flow-router', {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'flow-router': 'fr-token' },
      }),
    ).toBe(false);
    expect(
      imageProviderReady('flow-router', {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'flow-router': 'fr-token' },
        providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1' },
      }),
    ).toBe(true);
  });

  it('calls POST {baseUrl}/images/generations when no referenceImages are provided', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ url: 'https://cdn.example.com/generated.png' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const result = await generateImage(
      {
        prompt: 'fantasy chest icon',
        providerId: 'flow-router',
        model: 'gemini-3-pro-image-preview',
        width: 512,
        height: 512,
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'flow-router': 'fr-secret-token' },
        providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1/' },
      },
    );

    expect(result.images).toEqual(['https://cdn.example.com/generated.png']);
    expect(result.removeBackground).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://vps.example.com/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer fr-secret-token',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('calls POST {baseUrl}/images/edits with JSON images[], WxH size, layout lock, and locked removeBackground=false', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ b64_json: 'reskinnedBase64==' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const result = await generateImage(
      {
        prompt: 'reskin wooden shield into neon sci-fi shield',
        providerId: 'flow-router',
        model: 'gemini-3-pro-image-preview',
        referenceImages: ['data:image/png;base64,iVBORw0KGgo='],
        width: 1024,
        height: 512,
        n: 1,
        removeBackground: true, // must be forced to false for flow-router
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'flow-router': 'fr-secret-token' },
        providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1' },
      },
    );

    expect(result.removeBackground).toBe(false);
    expect(result.images).toEqual(['data:image/png;base64,reskinnedBase64==']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://vps.example.com/v1/images/edits');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual(
      expect.objectContaining({
        Authorization: 'Bearer fr-secret-token',
        'Content-Type': 'application/json',
      }),
    );
    const body = JSON.parse(String(init?.body)) as {
      model: string;
      prompt: string;
      images: string[];
      size: string;
      n: number;
    };
    expect(body.model).toBe('gemini-3-pro-image-preview');
    expect(body.images).toEqual(['data:image/png;base64,iVBORw0KGgo=']);
    expect(body.size).toBe('1024x512');
    expect(body.n).toBe(1);
    expect(body.prompt).toContain('reskin wooden shield into neon sci-fi shield');
    expect(body.prompt).toContain('1024x512');
    expect(body.prompt).toContain('removeBackground=false');
  });

  it('automatically falls back to multipart/form-data when /images/edits returns HTTP 415', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('Unsupported Media Type', { status: 415 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ url: 'https://cdn.example.com/multipart-ok.png' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const result = await generateImage(
      {
        prompt: 'reskin potion bottle',
        providerId: 'flow-router',
        referenceImages: ['data:image/png;base64,iVBORw0KGgo='],
        width: 512,
        height: 512,
      },
      {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS,
        providerKeys: { 'flow-router': 'fr-token' },
        providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1' },
      },
    );

    expect(result.images).toEqual(['https://cdn.example.com/multipart-ok.png']);
    expect(result.removeBackground).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://vps.example.com/v1/images/edits',
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://vps.example.com/v1/images/edits',
    );
    const fallbackInit = fetchMock.mock.calls[1][1];
    expect(fallbackInit?.body).toBeInstanceOf(FormData);
    const form = fallbackInit?.body as FormData;
    expect(form.get('model')).toBe('gemini-3-pro-image-preview');
    expect(form.get('size')).toBe('512x512');
    expect(form.get('n')).toBe('1');
    expect(form.get('image')).toBeInstanceOf(Blob);
    expect(fallbackInit?.headers).toEqual({
      Authorization: 'Bearer fr-token',
    });
  });

  it('forwards img traceId through tauriFetch without mutating headers and redacts secrets on error', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.mocked(tauriAvailable).mockReturnValue(true);
    Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: true });
    tauriIpc.invoke.mockResolvedValueOnce({
      status: 500,
      statusText: 'Internal Server Error',
      headers: [{ name: 'Content-Type', value: 'text/plain' }],
      bodyBase64: btoa('upstream failed with Bearer fr-secret-token and api_key=leak_me'),
      url: 'https://vps.example.com/v1/images/generations',
    });

    await expect(
      generateImage(
        {
          prompt: 'cyber shield',
          providerId: 'flow-router',
          model: 'gemini-3-pro-image-preview',
        },
        {
          ...DEFAULT_IMAGE_GENERATION_SETTINGS,
          providerKeys: { 'flow-router': 'fr-secret-token' },
          providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1' },
        },
      ),
    ).rejects.toSatisfy((err: Error) => {
      expect(err.message).toMatch(/^500 Internal Server Error:.*\[trace=img-[0-9a-z]+-[0-9a-z]{6}\]$/);
      expect(err.message).toContain('Bearer [REDACTED]');
      expect(err.message).toContain('api_key=[REDACTED]');
      expect(err.message).not.toContain('fr-secret-token');
      expect(err.message).not.toContain('leak_me');
      return true;
    });

    expect(tauriIpc.invoke).toHaveBeenCalledTimes(1);
    const reqPayload = tauriIpc.invoke.mock.calls[0]?.[1]?.request as {
      traceId?: string;
      headers: Array<{ name: string; value: string }>;
    };
    expect(reqPayload.traceId).toMatch(/^img-/);
    expect(reqPayload.headers.some((h) => h.name.toLowerCase().includes('trace'))).toBe(false);
  });
});
