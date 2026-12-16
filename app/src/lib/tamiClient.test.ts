import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TAMI_BASE_URL,
  TAMI_FILE_UPLOAD_MAX_BYTES,
  TAMI_ITEM_ART_MAX_BYTES,
  TAMI_ZIP_IMPORT_MAX_BYTES,
  TamiClient,
  TamiClientError,
  filterPresentArtSlots,
  redactTamiSecrets,
} from './tamiClient';

const tauriIpc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauriIpc.invoke }));

afterEach(() => {
  vi.unstubAllGlobals();
  tauriIpc.invoke.mockReset();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('redactTamiSecrets', () => {
  it('redacts tami_sk_ tokens, Bearer headers, and explicit secrets', () => {
    const raw =
      'Auth failed for Bearer tami_sk_live_abc123XYZ with extra my-secret-99';
    const clean = redactTamiSecrets(raw, ['my-secret-99']);
    expect(clean).not.toContain('tami_sk_live_abc123XYZ');
    expect(clean).not.toContain('my-secret-99');
    expect(clean).toContain('[REDACTED]');
  });
});

describe('TamiClient', () => {
  it('uses https://tami.demover.site by default, sends Bearer auth, and never sends X-Tenant', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        success: true,
        data: [{ slug: 'hero-clash', name: 'Hero Clash' }],
      }),
    );

    const client = new TamiClient({
      apiKey: 'tami_sk_test_123456',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const games = await client.listGames();
    expect(games).toEqual([{ slug: 'hero-clash', name: 'Hero Clash' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${DEFAULT_TAMI_BASE_URL}/api/v1/admin/games`);
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer tami_sk_test_123456');
    expect(headers.has('X-Tenant')).toBe(false);
    expect(headers.has('x-tenant')).toBe(false);
  });

  it('filters empty slots using slot.key (Trap #1) and never constructs fake URLs', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        success: true,
        data: {
          slots: [
            {
              key: 'icon',
              present: true,
              bytes: 4096,
              actualW: 512,
              actualH: 512,
              wantW: 512,
              wantH: 512,
              sha256: 'abc123',
              kind: 'required',
              custom: false,
              previewUrl: '/a/set-1/icon.png',
            },
            {
              key: 'logo',
              present: false,
              bytes: 0,
              actualW: null,
              actualH: null,
              wantW: 1024,
              wantH: 512,
              sha256: null,
              kind: 'required',
              custom: false,
              previewUrl: null,
            },
            {
              key: 'splash',
              present: true,
              bytes: 0,
              wantW: 1080,
              wantH: 1920,
              previewUrl: '/a/set-1/splash.png',
            },
            {
              key: 'banner_home',
              present: true,
              bytes: 2048,
              wantW: 1200,
              wantH: 630,
              previewUrl: '   ',
            },
          ],
        },
      }),
    );

    const client = new TamiClient({
      apiKey: 'tami_sk_test_123',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const slots = await client.listArtSlots('set-1');
    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({
      key: 'icon',
      present: true,
      bytes: 4096,
      actualW: 512,
      actualH: 512,
      wantW: 512,
      wantH: 512,
      sha256: 'abc123',
      kind: 'required',
      custom: false,
      previewUrl: '/a/set-1/icon.png',
    });

    expect(
      filterPresentArtSlots([
        { key: 'empty', present: false, bytes: 100, previewUrl: '/a/x.png' },
        { key: 'zero', present: true, bytes: 0, previewUrl: '/a/y.png' },
        { key: 'nourl', present: true, bytes: 100, previewUrl: '' },
      ]),
    ).toEqual([]);
  });

  it('downloads public /a/* and CDN assets WITHOUT Authorization or X-Tenant', async () => {
    const payload = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const fetchMock = vi.fn(async () =>
      new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }),
    );

    const client = new TamiClient({
      apiKey: 'tami_sk_secret_dont_leak',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const asset = await client.downloadPublicAsset('/a/set-1/icon.png');
    expect(asset.byteLength).toBe(payload.byteLength);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${DEFAULT_TAMI_BASE_URL}/a/set-1/icon.png`);
    const headers = new Headers(init?.headers);
    expect(headers.has('Authorization')).toBe(false);
    expect(headers.has('X-Tenant')).toBe(false);
  });

  it('supports CoW clone, draft create, JSON base64 upload, zip import, preview, and delete', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({
        url,
        method,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url.endsWith('/clone')) {
        return jsonResponse({ success: true, data: { setId: 'draft-2', status: 'draft' } }, 201);
      }
      if (url.endsWith('/art/sets') && method === 'POST') {
        return jsonResponse({ success: true, data: { setId: 'draft-3', status: 'draft' } }, 201);
      }
      if (url.endsWith('/files')) {
        return jsonResponse({ success: true, data: { logicalKey: 'icon', bytes: 3 } }, 201);
      }
      if (url.includes('/import-zip')) {
        return jsonResponse({ success: true, data: { imported: 2 } }, 200);
      }
      if (url.includes('/preview')) {
        return jsonResponse({ success: true, data: { setId: 'draft-2', changedSlots: ['icon'] } }, 200);
      }
      if (method === 'DELETE') {
        return jsonResponse({ success: true, data: { deleted: true } }, 200);
      }
      return jsonResponse({ success: true, data: {} }, 200);
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_test_xyz',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const cloned = await client.cloneArtSet('active-1', 'Cyber Draft');
    expect(cloned).toMatchObject({ setId: 'draft-2', status: 'draft' });

    const created = await client.createDraftArtSet('hero-clash', 'Fresh Draft');
    expect(created).toMatchObject({ setId: 'draft-3', status: 'draft' });

    await client.uploadArtFile('draft-2', {
      logicalKey: 'icon',
      base64: Buffer.from([1, 2, 3]).toString('base64'),
      ext: 'png',
    });
    expect(JSON.parse(calls[2].body!)).toEqual({
      logicalKey: 'icon',
      base64: Buffer.from([1, 2, 3]).toString('base64'),
      ext: 'png',
    });

    await client.importArtZip('draft-2', new Uint8Array([80, 75, 3, 4]));
    expect(calls[3].url).toContain('dimensionPolicy=strict_exact');

    const preview = await client.previewArtSet('draft-2', 'hero-clash');
    expect(preview).toMatchObject({ setId: 'draft-2', changedSlots: ['icon'] });

    await client.deleteArtSet('draft-3');
    expect(calls[5].method).toBe('DELETE');
  });

  it('rejects oversized uploads and hard-blocks activateArtSet without confirmLiveActivate=true', async () => {
    const fetchMock = vi.fn();
    const client = new TamiClient({
      apiKey: 'tami_sk_secret_999',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    await expect(
      client.activateArtSet('draft-2', {
        gameSlug: 'hero-clash',
        confirmLiveActivate: false,
      }),
    ).rejects.toThrow(/confirmLiveActivate/i);
    expect(fetchMock).not.toHaveBeenCalled();

    const oversizedFileBase64 = Buffer.alloc(TAMI_FILE_UPLOAD_MAX_BYTES + 1).toString('base64');
    await expect(
      client.uploadArtFile('draft-2', { logicalKey: 'icon', base64: oversizedFileBase64, ext: 'png' }),
    ).rejects.toThrow(/24 MB/);

    await expect(
      client.importArtZip('draft-2', new Uint8Array(TAMI_ZIP_IMPORT_MAX_BYTES + 1)),
    ).rejects.toThrow(/28 MB/);

    const oversizedItemBase64 = Buffer.alloc(TAMI_ITEM_ART_MAX_BYTES + 1).toString('base64');
    await expect(
      client.uploadItemArt('sword-1', {
        gameSlug: 'hero-clash',
        slot: 'icon',
        contentBase64: oversizedItemBase64,
        ext: 'png',
      }),
    ).rejects.toThrow(/5 MB/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires verified >0 byte local backup before overwriting existing item art and redacts secrets on error', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/items/sword-1/art?')) {
        return jsonResponse({
          success: true,
          data: {
            itemId: 'sword-1',
            slots: {
              icon: {
                present: true,
                previewUrl: '/a/items/sword-1/icon.png',
              },
            },
          },
        });
      }
      if (url.endsWith('/a/items/sword-1/icon.png')) {
        return new Response(new Uint8Array([9, 8, 7, 6]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.endsWith('/items/sword-1/art/icon') && init?.method === 'POST') {
        return jsonResponse({ success: false, error: 'Failed for tami_sk_leak_me' }, 500);
      }
      return jsonResponse({ success: true, data: {} });
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_leak_me',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    // Missing backup writer when existing art is present must fail before POST.
    await expect(
      client.uploadItemArt('sword-1', {
        gameSlug: 'hero-clash',
        slot: 'icon',
        contentBase64: Buffer.from([1, 2, 3]).toString('base64'),
        ext: 'png',
      }),
    ).rejects.toThrow(/backup/i);

    // 0-byte backup verification must also fail before POST.
    await expect(
      client.uploadItemArt('sword-1', {
        gameSlug: 'hero-clash',
        slot: 'icon',
        contentBase64: Buffer.from([1, 2, 3]).toString('base64'),
        ext: 'png',
        writeBackup: async () => ({ path: '/tmp/empty.png', bytesWritten: 0 }),
      }),
    ).rejects.toThrow(/backup/i);

    // Verified backup (> 0 bytes) proceeds to POST and redacts secret in error.
    let backupCalledPath = '';
    await expect(
      client.uploadItemArt('sword-1', {
        gameSlug: 'hero-clash',
        slot: 'icon',
        contentBase64: Buffer.from([1, 2, 3]).toString('base64'),
        ext: 'png',
        writeBackup: async (req) => {
          backupCalledPath = req.relativePath;
          return { path: `/ws/${req.relativePath}`, bytesWritten: req.bytes.byteLength };
        },
      }),
    ).rejects.toSatisfy((err: Error) => !err.message.includes('tami_sk_leak_me'));

    expect(backupCalledPath).toMatch(
      /^\.tami-reskin\/backups\/items\/hero-clash\/sword-1\/icon-\d+\.png$/,
    );
  });

  it('propagates traceId through default Tauri fetch without mutating headers and attaches redacted traceId on errors', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    tauriIpc.invoke.mockResolvedValueOnce({
      status: 200,
      statusText: 'OK',
      headers: [{ name: 'Content-Type', value: 'application/json' }],
      bodyBase64: btoa(JSON.stringify({ success: true, data: [{ slug: 'g1', name: 'G1' }] })),
      url: `${DEFAULT_TAMI_BASE_URL}/api/v1/admin/games`,
    });

    const defaultClient = new TamiClient({ apiKey: 'tami_sk_default_123' });
    const games = await defaultClient.listGames();
    expect(games).toEqual([{ slug: 'g1', name: 'G1' }]);
    expect(tauriIpc.invoke).toHaveBeenCalledTimes(1);
    const reqPayload = tauriIpc.invoke.mock.calls[0]?.[1]?.request as {
      traceId?: string;
      headers: Array<{ name: string; value: string }>;
    };
    expect(reqPayload.traceId).toMatch(/^tami-/);
    expect(reqPayload.headers.some((h) => h.name.toLowerCase().includes('trace'))).toBe(false);

    const failingFetch = vi.fn(async () => {
      throw new Error('upstream down Bearer super_secret_tok');
    });
    const customClient = new TamiClient({
      apiKey: 'tami_sk_custom_456',
      fetchFn: failingFetch as unknown as typeof fetch,
    });
    let caught: unknown;
    try {
      await customClient.listGames();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(TamiClientError);
    const clientErr = caught as TamiClientError;
    expect(clientErr.traceId).toMatch(/^tami-/);
    expect(clientErr.message).toContain(`[trace=${clientErr.traceId}]`);
    expect(clientErr.message).not.toContain('super_secret_tok');
    expect(failingFetch.mock.calls[0]).toHaveLength(2);
  });

  it('parses live Tami envelopes: data.items for games/sets, active art set without status, and slot.url fallback when previewUrl is null', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/games')) {
        return jsonResponse({
          success: true,
          data: {
            items: [
              { slug: 'clawmaster', name: 'Claw Master' },
              { slug: 'hero-clash', name: 'Hero Clash' },
            ],
            total: 2,
          },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets?game=clawmaster')) {
        return jsonResponse({
          success: true,
          data: {
            items: [
              {
                setId: 'set-active-live',
                gameSlug: 'clawmaster',
                name: 'Live Set',
                activeForTenant: true,
              },
              {
                setId: 'set-draft-live',
                gameSlug: 'clawmaster',
                name: 'Draft Set',
                status: 'draft',
              },
            ],
          },
        });
      }
      if (url.endsWith('/api/v1/admin/art/active?game=clawmaster')) {
        return jsonResponse({
          success: true,
          data: {
            setId: 'set-active-live',
            baseUrl: 'https://tami.demover.site',
            manifest: {},
            source: 'tenant',
            isFallback: false,
          },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets/set-active-live/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: [
              {
                key: 'icon',
                present: true,
                bytes: 2048,
                actualW: 512,
                actualH: 512,
                wantW: 512,
                wantH: 512,
                sha256: 'sha-1',
                kind: 'required',
                custom: false,
                url: 'https://tami.demover.site/a/set-active-live/icon.png',
                previewUrl: null,
              },
              {
                key: 'empty_slot',
                present: false,
                bytes: 0,
                url: null,
                previewUrl: null,
              },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_live_test',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const games = await client.listGames();
    expect(games).toEqual([
      { slug: 'clawmaster', name: 'Claw Master' },
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);

    const sets = await client.listArtSets('clawmaster');
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ setId: 'set-active-live', status: 'active' });
    expect(sets[1]).toMatchObject({ setId: 'set-draft-live', status: 'draft' });

    const active = await client.getActiveArtSet('clawmaster');
    expect(active).toMatchObject({ setId: 'set-active-live', status: 'active' });

    const report = await client.listArtSlotsWithReport('set-active-live');
    expect(report.skippedCount).toBe(1);
    expect(report.slots).toHaveLength(1);
    expect(report.slots[0]).toMatchObject({
      key: 'icon',
      present: true,
      bytes: 2048,
      previewUrl: 'https://tami.demover.site/a/set-active-live/icon.png',
    });
  });

  it('unwraps raw.artSet/raw.set, infers activeForPlatform, preserves archived status, and enforces Trap #1 on populated URLs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/admin/art/sets?game=clawmaster')) {
        return jsonResponse({
          success: true,
          data: {
            sets: [
              {
                artSet: {
                  id: 'set-platform',
                  gameSlug: 'clawmaster',
                  name: 'Platform Active',
                  activeForPlatform: true,
                },
              },
              {
                set: {
                  setId: 'set-archived',
                  gameSlug: 'clawmaster',
                  name: 'Old Set',
                  status: 'archived',
                  activeForTenant: true,
                },
              },
            ],
          },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets/set-platform/slots')) {
        return jsonResponse({
          success: true,
          data: {
            slots: [
              {
                key: 'not_present_with_url',
                present: false,
                bytes: 1024,
                url: 'https://tami.demover.site/a/set-platform/not_present.png',
                previewUrl: 'https://tami.demover.site/a/set-platform/not_present_prev.png',
              },
              {
                key: 'zero_bytes_with_url',
                present: true,
                bytes: 0,
                url: 'https://tami.demover.site/a/set-platform/zero.png',
                previewUrl: null,
              },
              {
                key: 'whitespace_url',
                present: true,
                bytes: 512,
                url: '   ',
                previewUrl: '  ',
              },
              {
                key: 'valid_slot',
                present: true,
                bytes: 512,
                url: 'https://tami.demover.site/a/set-platform/valid.png',
                previewUrl: '   ',
              },
            ],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const client = new TamiClient({
      apiKey: 'tami_sk_edge_test',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const sets = await client.listArtSets('clawmaster');
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ setId: 'set-platform', status: 'active' });
    expect(sets[1]).toMatchObject({ setId: 'set-archived', status: 'archived' });

    const report = await client.listArtSlotsWithReport('set-platform');
    expect(report.skippedCount).toBe(3);
    expect(report.slots).toHaveLength(1);
    expect(report.slots[0]).toMatchObject({
      key: 'valid_slot',
      previewUrl: 'https://tami.demover.site/a/set-platform/valid.png',
    });
  });
});
