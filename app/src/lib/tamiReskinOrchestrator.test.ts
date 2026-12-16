import { describe, expect, it, vi } from 'vitest';
import { TamiClient } from './tamiClient';
import { ReskinCostGuardError } from './reskinCostGuard';
import {
  TamiReskinOrchestrator,
  createMemoryReskinFs,
  type TamiReskinManifest,
} from './tamiReskinOrchestrator';
import { getAssets, __resetDownloadsForTest } from './downloadRegistry';
import { extractCompareMetadataFromMeta } from './reskinCompare';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TINY_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]);

const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;

describe('TamiReskinOrchestrator end-to-end', () => {
  it('runs pull -> extractStyle -> pilot -> Cost Guard -> batch + Auto-QA -> Asset Hub Compare -> CoW clone Draft publish (never activates) and itemUpload backup', async () => {
    __resetDownloadsForTest();
    const fs = createMemoryReskinFs();
    const calls: Array<{ url: string; method: string; auth: boolean }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      calls.push({ url, method, auth: headers.has('Authorization') });

      if (url.endsWith('/api/v1/admin/art/active?game=hero-clash')) {
        return jsonResponse({
          success: true,
          data: { setId: 'active-set-1', status: 'active', name: 'Original' },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets/active-set-1/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: [
              {
                key: 'icon',
                present: true,
                bytes: TINY_PNG_BYTES.byteLength,
                actualW: 512,
                actualH: 512,
                wantW: 512,
                wantH: 512,
                sha256: 'sha-icon',
                kind: 'required',
                custom: false,
                previewUrl: '/a/active-set-1/icon.png',
              },
              {
                key: 'logo',
                present: true,
                bytes: TINY_PNG_BYTES.byteLength,
                actualW: 1024,
                actualH: 512,
                wantW: 1024,
                wantH: 512,
                sha256: 'sha-logo',
                kind: 'required',
                custom: false,
                previewUrl: '/a/active-set-1/logo.png',
              },
              {
                key: 'splash',
                present: false,
                bytes: 0,
                wantW: 1080,
                wantH: 1920,
                previewUrl: null,
              },
            ],
          },
        });
      }
      if (url.endsWith('/a/active-set-1/icon.png') || url.endsWith('/a/active-set-1/logo.png')) {
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets/active-set-1/clone')) {
        return jsonResponse(
          { success: true, data: { setId: 'draft-set-2', status: 'draft' } },
          201,
        );
      }
      if (url.endsWith('/api/v1/admin/art/sets/draft-set-2/files')) {
        return jsonResponse(
          { success: true, data: { ok: true } },
          201,
        );
      }
      if (url.endsWith('/api/v1/admin/art/sets/draft-set-2/preview?game=hero-clash')) {
        return jsonResponse({
          success: true,
          data: { setId: 'draft-set-2', changed: ['icon', 'logo'] },
        });
      }
      if (url.endsWith('/api/v1/admin/items/blade-7/art?game=hero-clash')) {
        return jsonResponse({
          success: true,
          data: {
            slots: {
              icon: { present: true, previewUrl: '/a/items/blade-7/icon.png' },
            },
          },
        });
      }
      if (url.endsWith('/a/items/blade-7/icon.png')) {
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.endsWith('/api/v1/admin/items/blade-7/art/icon') && method === 'POST') {
        return jsonResponse({ success: true, data: { uploaded: true } }, 200);
      }
      throw new Error(`Unexpected URL: ${method} ${url}`);
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_orch_test',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const generateImageMock = vi.fn(async (req) => ({
      providerId: 'flow-router' as const,
      providerLabel: 'flow-router',
      model: req.model ?? 'gpt-image-1',
      prompt: req.prompt,
      images: [TINY_PNG_DATA_URL],
      removeBackground: false,
    }));

    let verifyAttempt = 0;
    const verifyAssetMock = vi.fn(async () => {
      verifyAttempt += 1;
      if (verifyAttempt === 1) {
        return {
          pass: false,
          score: 52,
          defects: ['Edge contrast too low'],
          promptPatch: 'sharpen neon rim light',
        };
      }
      return {
        pass: true,
        score: 91,
        defects: [],
      };
    });

    const completeTextMock = vi.fn(async () =>
      JSON.stringify({
        stylePromptPrefix: 'Cyberpunk neon cel-shaded game art, crisp dark outlines',
        styleSummary: 'High-contrast neon cyan/magenta palette',
      }),
    );

    const tinyJpegEncoder = vi.fn(async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');

    const orchestrator = new TamiReskinOrchestrator({
      client,
      fs,
      workspaceDir: '/ws/hero-clash',
      generateImageFn: generateImageMock,
      verifyAssetFn: verifyAssetMock,
      completeTextFn: completeTextMock,
      encodeImage: tinyJpegEncoder,
    });

    // 1. Pull (filters out empty `splash`, downloads public images without Authorization)
    const pullRes = await orchestrator.pull({ gameSlug: 'hero-clash' });
    expect(pullRes.sourceSetId).toBe('active-set-1');
    expect(pullRes.pulledSlots.map((s) => s.key)).toEqual(['icon', 'logo']);
    expect(pullRes.skippedCount).toBe(1);
    const manifestRaw = await fs.readText('/ws/hero-clash/.tami-reskin/manifest.json');
    const manifest = JSON.parse(manifestRaw!) as TamiReskinManifest;
    expect(manifest.slots.icon.compareBeforePath).toBe(
      '/ws/hero-clash/.tami-reskin/originals/active-set-1/icon.png',
    );
    expect(
      calls.filter((c) => c.url.includes('/a/')).every((c) => c.auth === false),
    ).toBe(true);

    // 2. Extract style (contact sheet <= 160 KB JPEG)
    const styleRes = await orchestrator.extractStyle({
      gameSlug: 'hero-clash',
      selection: { adapter: 'codex', modelClass: 'gpt-4o', providerId: 'openai', channelId: 'default' },
    });
    expect(styleRes.contactSheetBytes).toBeLessThanOrEqual(160_000);
    expect(styleRes.stylePromptPrefix).toContain('Cyberpunk neon');

    // 3. Pilot 1 slot
    const pilotRes = await orchestrator.pilot({
      gameSlug: 'hero-clash',
      slotKey: 'icon',
      prompt: 'Neon cyber icon',
      stylePromptPrefix: styleRes.stylePromptPrefix,
      registerInAssetHub: true,
    });
    expect(pilotRes.slotKey).toBe('icon');
    expect(pilotRes.size).toBe('512x512');
    expect(generateImageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'flow-router',
        size: '512x512',
        removeBackground: false,
        reskinMode: true,
        referenceImages: [expect.stringMatching(/^data:image\/png;base64,/)],
      }),
    );

    // Asset Hub entry carries compareBeforePath for ImageComparePane
    const assets = getAssets();
    expect(assets.length).toBeGreaterThanOrEqual(1);
    const compareMeta = extractCompareMetadataFromMeta(assets[0].meta);
    expect(compareMeta.compareBeforePath).toBe(
      '/ws/hero-clash/.tami-reskin/originals/active-set-1/icon.png',
    );

    // 4. Batch blocked by Cost Guard when unconfirmed (slotCount = 2 > 1)
    await expect(
      orchestrator.batch({
        gameSlug: 'hero-clash',
        prompt: 'Cyberpunk reskin',
        confirmed: false,
        verifyEnabled: true,
        verifyMaxRetries: 1,
      }),
    ).rejects.toBeInstanceOf(ReskinCostGuardError);

    // Confirmed batch runs with Vision Auto-QA retry loop folding promptPatch
    const batchRes = await orchestrator.batch({
      gameSlug: 'hero-clash',
      prompt: 'Cyberpunk reskin',
      confirmed: true,
      verifyEnabled: true,
      verifyMaxRetries: 1,
      selection: { adapter: 'codex', modelClass: 'gpt-4o', providerId: 'openai', channelId: 'default' },
    });
    expect(batchRes.items).toHaveLength(2);
    expect(batchRes.items[0].attempts).toBe(2);
    expect(generateImageMock.mock.calls[2][0].prompt).toContain('sharpen neon rim light');

    // 5. Publish uses CoW clone Draft and NEVER calls /activate
    const pubRes = await orchestrator.publish({
      gameSlug: 'hero-clash',
      draftName: 'Cyberpunk Draft',
    });
    expect(pubRes.strategy).toBe('clone');
    expect(pubRes.draftSetId).toBe('draft-set-2');
    expect(pubRes.status).toBe('draft');
    expect(pubRes.activated).toBe(false);
    expect(pubRes.uploadedSlots).toEqual(['icon', 'logo']);
    expect(calls.some((c) => c.url.includes('/activate'))).toBe(false);

    // 6. itemUpload writes >0 byte backup before overwriting
    const itemRes = await orchestrator.itemUpload({
      itemId: 'blade-7',
      gameSlug: 'hero-clash',
      slot: 'icon',
      contentBase64: Buffer.from(TINY_PNG_BYTES).toString('base64'),
      ext: 'png',
    });
    expect(itemRes.backupBytes).toBeGreaterThan(0);
    expect(itemRes.backupPath).toMatch(
      /^\/ws\/hero-clash\/\.tami-reskin\/backups\/items\/hero-clash\/blade-7\/icon-\d+\.png$/,
    );
  });

  it('falls back to createDraftArtSet when no active set exists', async () => {
    const fs = createMemoryReskinFs();
    await fs.mkdir('/ws/empty-game/.tami-reskin/reskinned/local');
    await fs.writeBinary(
      '/ws/empty-game/.tami-reskin/reskinned/local/icon.png',
      TINY_PNG_BYTES,
    );
    await fs.writeText(
      '/ws/empty-game/.tami-reskin/manifest.json',
      JSON.stringify({
        version: 1,
        gameSlug: 'empty-game',
        sourceSetId: null,
        pulledAt: Date.now(),
        slots: {
          icon: {
            key: 'icon',
            compareBeforePath: '',
            compareBeforeUrl: '',
            actualW: 512,
            actualH: 512,
            wantW: 512,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
            reskinnedPath: '/ws/empty-game/.tami-reskin/reskinned/local/icon.png',
            reskinnedExt: 'png',
          },
        },
      }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/v1/admin/art/active?game=empty-game')) {
        return jsonResponse({ success: true, data: null }, 404);
      }
      if (url.endsWith('/api/v1/admin/art/sets') && method === 'POST') {
        return jsonResponse(
          { success: true, data: { setId: 'created-draft-1', status: 'draft' } },
          201,
        );
      }
      if (url.endsWith('/api/v1/admin/art/sets/created-draft-1/files')) {
        return jsonResponse({ success: true, data: { ok: true } }, 201);
      }
      if (url.endsWith('/api/v1/admin/art/sets/created-draft-1/preview?game=empty-game')) {
        return jsonResponse({ success: true, data: { setId: 'created-draft-1' } });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_fallback',
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const orchestrator = new TamiReskinOrchestrator({
      client,
      fs,
      workspaceDir: '/ws/empty-game',
    });

    const pub = await orchestrator.publish({
      gameSlug: 'empty-game',
      draftName: 'Brand New Draft',
    });
    expect(pub.strategy).toBe('create');
    expect(pub.draftSetId).toBe('created-draft-1');
    expect(pub.activated).toBe(false);
  });

  it('clamps verifyMaxRetries via Cost Guard decision so total generation calls never exceed decision.maxApiCalls', async () => {
    const fs = createMemoryReskinFs();
    await fs.mkdir('/ws/clamp-game/.tami-reskin/originals/set-1');
    await fs.writeBinary('/ws/clamp-game/.tami-reskin/originals/set-1/icon.png', TINY_PNG_BYTES);
    await fs.writeBinary('/ws/clamp-game/.tami-reskin/originals/set-1/logo.png', TINY_PNG_BYTES);
    await fs.writeText(
      '/ws/clamp-game/.tami-reskin/manifest.json',
      JSON.stringify({
        version: 1,
        gameSlug: 'clamp-game',
        sourceSetId: 'set-1',
        pulledAt: Date.now(),
        slots: {
          icon: {
            key: 'icon',
            compareBeforePath: '/ws/clamp-game/.tami-reskin/originals/set-1/icon.png',
            compareBeforeUrl: '/a/set-1/icon.png',
            actualW: 512,
            actualH: 512,
            wantW: 512,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
          logo: {
            key: 'logo',
            compareBeforePath: '/ws/clamp-game/.tami-reskin/originals/set-1/logo.png',
            compareBeforeUrl: '/a/set-1/logo.png',
            actualW: 1024,
            actualH: 512,
            wantW: 1024,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
        },
      }),
    );

    const generateImageMock = vi.fn(async (req) => ({
      providerId: 'flow-router' as const,
      providerLabel: 'flow-router',
      model: req.model ?? 'gpt-image-1',
      prompt: req.prompt,
      images: [TINY_PNG_DATA_URL],
      removeBackground: false,
    }));
    const verifyAssetMock = vi.fn(async () => ({
      pass: false,
      score: 30,
      defects: ['style mismatch'],
      promptPatch: 'boost contrast',
    }));

    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({ apiKey: 'tami_sk_clamp' }),
      fs,
      workspaceDir: '/ws/clamp-game',
      generateImageFn: generateImageMock,
      verifyAssetFn: verifyAssetMock,
    });

    const result = await orchestrator.batch({
      gameSlug: 'clamp-game',
      prompt: 'Reskin clamp test',
      confirmed: true,
      verifyEnabled: true,
      verifyMaxRetries: 5,
    });

    expect(result.decision.verifyMaxRetries).toBe(3);
    expect(result.decision.maxApiCalls).toBe(8);
    expect(generateImageMock.mock.calls.length).toBeLessThanOrEqual(
      result.decision.maxApiCalls,
    );
    expect(generateImageMock).toHaveBeenCalledTimes(8);
    expect(result.items.map((item) => item.attempts)).toEqual([4, 4]);
  });

  it('supports referenceImageDataUrls (max 4 after images[0]), onProgress, and readSlotDataUrl', async () => {
    const fs = createMemoryReskinFs();
    await fs.mkdir('/ws/ui-hooks/.tami-reskin/originals/set-1');
    await fs.writeBinary('/ws/ui-hooks/.tami-reskin/originals/set-1/icon.png', TINY_PNG_BYTES);
    await fs.writeText(
      '/ws/ui-hooks/.tami-reskin/manifest.json',
      JSON.stringify({
        version: 1,
        gameSlug: 'ui-hooks',
        sourceSetId: 'set-1',
        pulledAt: Date.now(),
        slots: {
          icon: {
            key: 'icon',
            compareBeforePath: '/ws/ui-hooks/.tami-reskin/originals/set-1/icon.png',
            compareBeforeUrl: '/a/set-1/icon.png',
            actualW: 512,
            actualH: 512,
            wantW: 512,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
        },
      }),
    );

    const seenRefs: string[][] = [];
    const phases: string[] = [];
    let verifyCount = 0;

    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({ apiKey: 'tami_sk_hooks' }),
      fs,
      workspaceDir: '/ws/ui-hooks',
      generateImageFn: async (req) => {
        expect(req.removeBackground).toBe(false);
        expect(req.reskinMode).toBe(true);
        seenRefs.push(req.referenceImages ?? []);
        return {
          providerId: 'flow-router',
          providerLabel: 'flow-router',
          model: req.model ?? 'gpt-image-1',
          prompt: req.prompt,
          images: [TINY_PNG_DATA_URL],
          removeBackground: false,
        };
      },
      verifyAssetFn: async () => {
        verifyCount += 1;
        return verifyCount === 1
          ? { pass: false, score: 45, defects: ['low contrast'], promptPatch: 'sharper' }
          : { pass: true, score: 92, defects: [] };
      },
    });

    const batchRes = await orchestrator.batch({
      gameSlug: 'ui-hooks',
      prompt: 'Cyber neon',
      confirmed: true,
      verifyEnabled: true,
      verifyMaxRetries: 1,
      referenceImageDataUrls: [
        'data:image/png;base64,REF1',
        'data:image/png;base64,REF2',
        'data:image/png;base64,REF3',
        'data:image/png;base64,REF4',
        'data:image/png;base64,REF5_IGNORED',
      ],
      onProgress: (ev) => phases.push(ev.phase),
    });

    expect(seenRefs[0]).toEqual([
      TINY_PNG_DATA_URL,
      'data:image/png;base64,REF1',
      'data:image/png;base64,REF2',
      'data:image/png;base64,REF3',
      'data:image/png;base64,REF4',
    ]);
    expect(phases).toEqual(['queued', 'generating', 'verifying', 'retrying', 'verifying', 'done']);
    expect(batchRes.items[0].beforeDataUrl).toBe(TINY_PNG_DATA_URL);
    expect(batchRes.items[0].afterDataUrl).toMatch(/^data:image\/png;base64,/);

    const manifest = await orchestrator.loadManifest();
    expect(manifest?.slots.icon.lastQaPass).toBe(true);
    expect(manifest?.slots.icon.lastProviderId).toBe('flow-router');
    expect(manifest?.slots.icon.lastModel).toBe('gpt-image-1');

    expect(await orchestrator.readSlotDataUrl(manifest!.slots.icon, 'before')).toBe(
      TINY_PNG_DATA_URL,
    );
    expect(await orchestrator.readSlotDataUrl(manifest!.slots.icon, 'after')).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it('saves completed slots and exits cleanly when AbortSignal triggers mid-batch', async () => {
    const fs = createMemoryReskinFs();
    await fs.mkdir('/ws/abort-game/.tami-reskin/originals/set-1');
    await fs.writeBinary('/ws/abort-game/.tami-reskin/originals/set-1/icon.png', TINY_PNG_BYTES);
    await fs.writeBinary('/ws/abort-game/.tami-reskin/originals/set-1/logo.png', TINY_PNG_BYTES);
    await fs.writeText(
      '/ws/abort-game/.tami-reskin/manifest.json',
      JSON.stringify({
        version: 1,
        gameSlug: 'abort-game',
        sourceSetId: 'set-1',
        pulledAt: Date.now(),
        slots: {
          icon: {
            key: 'icon',
            compareBeforePath: '/ws/abort-game/.tami-reskin/originals/set-1/icon.png',
            compareBeforeUrl: '/a/set-1/icon.png',
            actualW: 512,
            actualH: 512,
            wantW: 512,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
          logo: {
            key: 'logo',
            compareBeforePath: '/ws/abort-game/.tami-reskin/originals/set-1/logo.png',
            compareBeforeUrl: '/a/set-1/logo.png',
            actualW: 1024,
            actualH: 512,
            wantW: 1024,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
        },
      }),
    );

    const controller = new AbortController();
    const events: string[] = [];

    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({ apiKey: 'tami_sk_abort' }),
      fs,
      workspaceDir: '/ws/abort-game',
      generateImageFn: async (req) => {
        controller.abort();
        return {
          providerId: 'flow-router',
          providerLabel: 'flow-router',
          model: req.model ?? 'gpt-image-1',
          prompt: req.prompt,
          images: [TINY_PNG_DATA_URL],
          removeBackground: false,
        };
      },
    });

    const result = await orchestrator.batch({
      gameSlug: 'abort-game',
      prompt: 'Cancel test',
      confirmed: true,
      signal: controller.signal,
      onProgress: (ev) => events.push(`${ev.slotKey}:${ev.phase}`),
    });

    expect(result.cancelled).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].slotKey).toBe('icon');
    expect(events).toContain('logo:cancelled');

    const saved = await orchestrator.loadManifest();
    expect(saved?.slots.icon.reskinnedPath).toBeTruthy();
    expect(saved?.slots.logo.reskinnedPath).toBeUndefined();
  });

  it('captures per-slot failures with secret redaction when continueOnError is true', async () => {
    const fs = createMemoryReskinFs();
    await fs.mkdir('/ws/err-game/.tami-reskin/originals/set-1');
    await fs.writeBinary('/ws/err-game/.tami-reskin/originals/set-1/icon.png', TINY_PNG_BYTES);
    await fs.writeBinary('/ws/err-game/.tami-reskin/originals/set-1/logo.png', TINY_PNG_BYTES);
    await fs.writeText(
      '/ws/err-game/.tami-reskin/manifest.json',
      JSON.stringify({
        version: 1,
        gameSlug: 'err-game',
        sourceSetId: 'set-1',
        pulledAt: Date.now(),
        slots: {
          icon: {
            key: 'icon',
            compareBeforePath: '/ws/err-game/.tami-reskin/originals/set-1/icon.png',
            compareBeforeUrl: '/a/set-1/icon.png',
            actualW: 512,
            actualH: 512,
            wantW: 512,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
          logo: {
            key: 'logo',
            compareBeforePath: '/ws/err-game/.tami-reskin/originals/set-1/logo.png',
            compareBeforeUrl: '/a/set-1/logo.png',
            actualW: 1024,
            actualH: 512,
            wantW: 1024,
            wantH: 512,
            sha256: null,
            kind: 'required',
            custom: false,
            bytes: TINY_PNG_BYTES.byteLength,
            ext: 'png',
          },
        },
      }),
    );

    let call = 0;
    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({ apiKey: 'tami_sk_err' }),
      fs,
      workspaceDir: '/ws/err-game',
      generateImageFn: async (req) => {
        call += 1;
        if (call === 1) {
          throw new Error('Upstream failed with token tami_sk_supersecret123456');
        }
        return {
          providerId: 'flow-router',
          providerLabel: 'flow-router',
          model: req.model ?? 'gpt-image-1',
          prompt: req.prompt,
          images: [TINY_PNG_DATA_URL],
          removeBackground: false,
        };
      },
    });

    const result = await orchestrator.batch({
      gameSlug: 'err-game',
      prompt: 'Continue on error test',
      confirmed: true,
      continueOnError: true,
    });

    expect(result.cancelled).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].slotKey).toBe('logo');
    expect(result.failedSlots).toHaveLength(1);
    expect(result.failedSlots?.[0].slotKey).toBe('icon');
    expect(result.failedSlots?.[0].error).not.toContain('tami_sk_supersecret123456');
    expect(result.failedSlots?.[0].error).toContain('[REDACTED]');
  });

  it('pull() uses bounded concurrency, reports progress, preserves slot order, and aborts cleanly without writing manifest', async () => {
    const fs = createMemoryReskinFs();
    const slotKeys = Array.from({ length: 8 }, (_, i) => `slot_${i}`);
    let inFlight = 0;
    let maxInFlight = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/art/sets/set-conc/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: slotKeys.map((key) => ({
              key,
              present: true,
              bytes: TINY_PNG_BYTES.byteLength,
              actualW: 64,
              actualH: 64,
              wantW: 64,
              wantH: 64,
              url: `https://tami.demover.site/a/set-conc/${key}.png`,
              previewUrl: null,
            })),
          },
        });
      }
      if (url.includes('/a/set-conc/')) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 10));
        inFlight -= 1;
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({
        apiKey: 'tami_sk_pull_conc',
        fetchFn: fetchMock as unknown as typeof fetch,
      }),
      fs,
      workspaceDir: '/ws/conc-game',
    });

    const progressEvents: Array<{ completed: number; total: number; slotKey: string }> = [];
    const pulled = await orchestrator.pull({
      gameSlug: 'conc-game',
      setId: 'set-conc',
      concurrency: 3,
      onProgress: (ev) => progressEvents.push(ev),
    });

    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(pulled.pulledSlots.map((s) => s.key)).toEqual(slotKeys);
    const saved = await orchestrator.loadManifest();
    expect(Object.keys(saved?.slots ?? {})).toEqual(slotKeys);
    expect(progressEvents).toHaveLength(8);
    expect(progressEvents.map((e) => e.completed).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(progressEvents.every((e) => e.total === 8)).toBe(true);

    // Abort mid-pull without writing partial manifest
    const abortFs = createMemoryReskinFs();
    const controller = new AbortController();
    let downloadedCount = 0;
    const abortFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/art/sets/set-abort/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: slotKeys.map((key) => ({
              key,
              present: true,
              bytes: TINY_PNG_BYTES.byteLength,
              url: `https://tami.demover.site/a/set-abort/${key}.png`,
              previewUrl: null,
            })),
          },
        });
      }
      if (url.includes('/a/set-abort/')) {
        downloadedCount += 1;
        if (downloadedCount === 2) {
          controller.abort();
        }
        await new Promise((r) => setTimeout(r, 10));
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const abortOrch = new TamiReskinOrchestrator({
      client: new TamiClient({
        apiKey: 'tami_sk_pull_abort',
        fetchFn: abortFetch as unknown as typeof fetch,
      }),
      fs: abortFs,
      workspaceDir: '/ws/abort-game',
    });

    await expect(
      abortOrch.pull({
        gameSlug: 'abort-game',
        setId: 'set-abort',
        concurrency: 2,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: 'AbortError',
      message: 'Tami pull cancelled',
    });
    expect(await abortOrch.loadManifest()).toBeNull();
  });

  it('stops sibling pull workers and suppresses late onProgress after a slot download fails', async () => {
    const fs = createMemoryReskinFs();
    const writeSpy = vi.spyOn(fs, 'writeBinary');
    const slotKeys = Array.from({ length: 20 }, (_, i) => `slot_${i}`);
    let assetDownloadCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/art/sets/set-fail/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: slotKeys.map((key) => ({
              key,
              present: true,
              bytes: TINY_PNG_BYTES.byteLength,
              url: `https://tami.demover.site/a/set-fail/${key}.png`,
              previewUrl: null,
            })),
          },
        });
      }
      if (url.includes('/a/set-fail/')) {
        assetDownloadCalls += 1;
        if (url.endsWith('/slot_0.png')) {
          return new Response('boom', { status: 500 });
        }
        await new Promise((r) => setTimeout(r, 15));
        return new Response(TINY_PNG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const orchestrator = new TamiReskinOrchestrator({
      client: new TamiClient({
        apiKey: 'tami_sk_pull_fail',
        fetchFn: fetchMock as unknown as typeof fetch,
      }),
      fs,
      workspaceDir: '/ws/fail-game',
    });

    const progressEvents: Array<{ completed: number; total: number; slotKey: string }> = [];
    await expect(
      orchestrator.pull({
        gameSlug: 'fail-game',
        setId: 'set-fail',
        concurrency: 4,
        onProgress: (ev) => progressEvents.push(ev),
      }),
    ).rejects.toThrow();

    const progressCountAtRejection = progressEvents.length;
    await new Promise((r) => setTimeout(r, 40));

    // Only the initial batch of concurrent workers should have started; remaining slots were never claimed.
    expect(assetDownloadCalls).toBeLessThanOrEqual(4);
    expect(writeSpy).not.toHaveBeenCalled();
    expect(progressEvents).toHaveLength(progressCountAtRejection);
    expect(progressEvents).toHaveLength(0);
    expect(await orchestrator.loadManifest()).toBeNull();
  });
});
