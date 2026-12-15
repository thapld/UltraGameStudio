import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauriMocks = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>(async () => null),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: tauriMocks.invoke,
}));

import {
  DEFAULT_TAMI_BASE_URL,
} from './tamiClient';
import {
  TAMI_SETTINGS_REL_PATH,
  TAMI_SETTINGS_STORAGE_KEY,
  initializeTamiSettings,
  loadTamiSettings,
  resetTamiSettingsForTests,
  saveTamiSettings,
  stripTamiSettingsSecrets,
  tamiSettingsReady,
  testTamiConnection,
} from './tamiSettings';
import {
  TAMI_CREDENTIALS_SECRET,
  readSecureRecord,
  resetSecureStorageForTests,
} from './secureStorage';

describe('tamiSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetTamiSettingsForTests();
    resetSecureStorageForTests();
    tauriMocks.invoke.mockResolvedValue(null);
  });

  it('defaults to https://tami.demover.site and stores apiKey in OS keychain, stripping JSON storage', () => {
    const initial = loadTamiSettings();
    expect(initial.baseUrl).toBe(DEFAULT_TAMI_BASE_URL);
    expect(initial.apiKey).toBe('');
    expect(tamiSettingsReady(initial)).toBe(false);

    const saved = saveTamiSettings({
      enabled: true,
      baseUrl: '',
      apiKey: 'tami_sk_super_secret_123',
      defaultGameSlug: 'hero-clash',
    });
    expect(saved).toBe(true);

    const rawStored = window.localStorage.getItem(TAMI_SETTINGS_STORAGE_KEY)!;
    expect(rawStored).not.toContain('tami_sk_super_secret_123');
    const parsed = JSON.parse(rawStored) as Record<string, unknown>;
    expect(parsed.baseUrl).toBe(DEFAULT_TAMI_BASE_URL);
    expect(parsed.defaultGameSlug).toBe('hero-clash');
    expect(parsed.apiKey).toBeUndefined();

    expect(readSecureRecord(TAMI_CREDENTIALS_SECRET)).toEqual({
      apiKey: 'tami_sk_super_secret_123',
    });

    const loaded = loadTamiSettings();
    expect(loaded.apiKey).toBe('tami_sk_super_secret_123');
    expect(loaded.baseUrl).toBe(DEFAULT_TAMI_BASE_URL);
    expect(tamiSettingsReady(loaded)).toBe(true);
  });

  it('strips apiKey/token/bearerToken via stripTamiSettingsSecrets', () => {
    const clean = stripTamiSettingsSecrets({
      enabled: true,
      baseUrl: 'https://tami.demover.site/',
      apiKey: 'tami_sk_1',
      token: 'tok',
      bearerToken: 'btok',
      defaultGameSlug: 'g1',
    });
    expect(clean).toEqual({
      enabled: true,
      baseUrl: 'https://tami.demover.site',
      defaultGameSlug: 'g1',
    });
  });

  it('tests Tami connection directly against configured baseUrl without X-Tenant and redacts errors', async () => {
    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: [{ slug: 'hero-clash', name: 'Hero Clash' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const ok = await testTamiConnection({
      apiKey: 'tami_sk_test_ok',
      fetchFn: okFetch as unknown as typeof fetch,
    });
    expect(ok).toMatchObject({
      ok: true,
      baseUrl: DEFAULT_TAMI_BASE_URL,
      gameCount: 1,
    });
    const [url, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tami.demover.site/api/v1/admin/games');
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer tami_sk_test_ok');
    expect(headers.has('X-Tenant')).toBe(false);

    const failFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: 'Unauthorized token tami_sk_secret_fail',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const failed = await testTamiConnection({
      apiKey: 'tami_sk_secret_fail',
      fetchFn: failFetch as unknown as typeof fetch,
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).not.toContain('tami_sk_secret_fail');
  });

  it('hydrates settings/tami.v1.json from disk on cold startup and strips legacy plaintext secrets', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: tauriMocks.invoke });
    try {
      const diskFiles = new Map<string, string>([
        [
          TAMI_SETTINGS_REL_PATH,
          JSON.stringify({
            enabled: false,
            baseUrl: 'https://tami.cold-disk.example/',
            apiKey: 'tami_sk_legacy_disk_secret',
            token: 'legacy_tok',
            defaultGameSlug: 'cold-game',
          }),
        ],
      ]);
      tauriMocks.invoke.mockImplementation(async (cmd, args) => {
        const payload = (args ?? {}) as { relPath?: string; json?: string };
        if (cmd === 'history_read_json' && payload.relPath) {
          return diskFiles.get(payload.relPath) ?? null;
        }
        if (cmd === 'history_write_json' && payload.relPath && payload.json != null) {
          diskFiles.set(payload.relPath, payload.json);
        }
        return null;
      });

      await initializeTamiSettings();

      const loaded = loadTamiSettings();
      expect(loaded.enabled).toBe(false);
      expect(loaded.baseUrl).toBe('https://tami.cold-disk.example');
      expect(loaded.defaultGameSlug).toBe('cold-game');
      expect(loaded.apiKey).toBe('');

      const rewrittenDisk = diskFiles.get(TAMI_SETTINGS_REL_PATH)!;
      expect(rewrittenDisk).not.toContain('tami_sk_legacy_disk_secret');
      expect(rewrittenDisk).not.toContain('legacy_tok');
      expect(JSON.parse(rewrittenDisk)).toEqual({
        enabled: false,
        baseUrl: 'https://tami.cold-disk.example',
        defaultGameSlug: 'cold-game',
      });
      const localRaw = window.localStorage.getItem(TAMI_SETTINGS_STORAGE_KEY)!;
      expect(localRaw).not.toContain('tami_sk_legacy_disk_secret');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
