import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  secureSecretGetMany: vi.fn<(keys: string[]) => Promise<Record<string, string>>>(
    async () => ({}),
  ),
  secureSecretSet: vi.fn<(key: string, value: string) => Promise<void>>(),
  secureSecretDelete: vi.fn<(key: string) => Promise<void>>(async () => undefined),
  tauriInvoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(
    async () => null,
  ),
  tauriAvailable: false,
}));

vi.mock('@/lib/tauri', () => ({
  isTauri: () => true,
  tauriAvailable: () => mocks.tauriAvailable,
  secureSecretGetMany: mocks.secureSecretGetMany,
  secureSecretSet: mocks.secureSecretSet,
  secureSecretDelete: mocks.secureSecretDelete,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.tauriInvoke,
}));

describe('secure storage persistence', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.secureSecretSet.mockResolvedValue(undefined);
    const secure = await import('@/lib/secureStorage');
    secure.resetSecureStorageForTests();
    await secure.initializeSecureStorage();
  });

  it('serializes rapid writes to the same key so the newest value wins', async () => {
    const secure = await import('@/lib/secureStorage');
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    mocks.secureSecretSet
      .mockImplementationOnce(async () => firstGate)
      .mockResolvedValueOnce(undefined);

    secure.writeSecureSecret('rapid.secret', 'first');
    secure.writeSecureSecret('rapid.secret', 'second');
    secure.writeSecureSecret('rapid.secret', 'third');

    await vi.waitFor(() => expect(mocks.secureSecretSet).toHaveBeenCalledTimes(1));
    releaseFirst();
    await secure.flushSecureStorage();

    expect(mocks.secureSecretSet.mock.calls).toEqual([
      ['rapid.secret', 'first'],
      ['rapid.secret', 'third'],
    ]);
  });

  it.each([
    ['save', 'success'], ['save', 'failure'],
    ['delete', 'success'], ['delete', 'failure'],
  ] as const)('awaits an identical optimistic %s through delayed native %s', async (operation, completion) => {
    const secure = await import('@/lib/secureStorage');
    const name = secure.PROVIDER_API_KEYS_SECRET;
    const previous = '{"p1":"fixture-old"}';
    await secure.writeSecureRecordAwaited(name, { p1: 'fixture-old' });
    mocks.secureSecretSet.mockClear();
    let durableValue = previous;
    const record: Record<string, string> = operation === 'save' ? { p1: 'fixture-new' } : {};
    const serialized = operation === 'save' ? '{"p1":"fixture-new"}' : '';
    const nativeError = new Error('fixture: delayed durable failure');
    let releaseWrite!: () => void;
    const delayedWrite = new Promise<void>((resolve, reject) => {
      releaseWrite = () => {
        if (completion === 'failure') reject(nativeError);
        else {
          durableValue = serialized;
          resolve();
        }
      };
    });
    if (operation === 'save') mocks.secureSecretSet.mockImplementationOnce(() => delayedWrite);
    else mocks.secureSecretDelete.mockImplementationOnce(() => delayedWrite);
    expect(secure.writeSecureRecord(name, record)).toBe(true);
    let saveFinished = false;
    const awaitedSave = secure.writeSecureRecordAwaited(name, record);
    const outcome = awaitedSave.then(
      () => { saveFinished = true; return { error: null }; },
      (error: unknown) => { saveFinished = true; return { error }; },
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const returnedEarly = saveFinished;
    const durableBeforeCompletion = durableValue;
    releaseWrite();
    const result = await outcome;
    if (completion === 'failure') {
      await expect(secure.flushSecureStorage()).rejects.toThrow('fixture: delayed durable failure');
      expect(result.error).toBe(nativeError);
      expect(durableValue).toBe(previous);
    } else {
      await secure.flushSecureStorage();
      expect(result.error).toBeNull();
      expect(durableValue).toBe(serialized);
    }

    expect(returnedEarly).toBe(false);
    expect(durableBeforeCompletion).toBe(previous);
    expect(secure.readSecureRecord(name)).toEqual(record);
    const nativeWrite = operation === 'save' ? mocks.secureSecretSet : mocks.secureSecretDelete;
    expect(nativeWrite).toHaveBeenCalledOnce();
  });

  it('surfaces a durable write failure from flushSecureStorage', async () => {
    const secure = await import('@/lib/secureStorage');
    mocks.secureSecretSet.mockRejectedValueOnce(new Error('credential too large'));

    secure.writeSecureSecret('failed.secret', 'value');

    await expect(secure.flushSecureStorage()).rejects.toThrow(
      '安全存储写入失败 (failed.secret)',
    );
  });
});

describe('generation provider keys and Tami credentials persistence', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.tauriAvailable = false;
    mocks.secureSecretGetMany.mockResolvedValue({});
    mocks.secureSecretSet.mockResolvedValue(undefined);
    mocks.secureSecretDelete.mockResolvedValue(undefined);
    mocks.tauriInvoke.mockResolvedValue(null);
    const { resetGenerationSettingsStoreForTests } = await import(
      '@/lib/generationSettingsStore'
    );
    resetGenerationSettingsStoreForTests();
    const secure = await import('@/lib/secureStorage');
    secure.resetSecureStorageForTests();
  });

  it('registers generation.providerKeys.v1 and tami.credentials.v1 in SECRET_NAMES and reads them at init', async () => {
    const secure = await import('@/lib/secureStorage');
    expect(secure.GENERATION_PROVIDER_KEYS_SECRET).toBe(
      'generation.providerKeys.v1',
    );
    expect(secure.TAMI_CREDENTIALS_SECRET).toBe('tami.credentials.v1');

    await secure.initializeSecureStorage();
    expect(mocks.secureSecretGetMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        'generation.providerKeys.v1',
        'tami.credentials.v1',
      ]),
    );
  });

  it('strips flow-router and flow-router-video API keys from disk and localStorage JSON while hydrating from keychain', async () => {
    mocks.tauriAvailable = true;
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: mocks.tauriInvoke });
    try {
    const secure = await import('@/lib/secureStorage');
    const store = await import('@/lib/generationSettingsStore');
    const image = await import('@/lib/imageGeneration');
    const video = await import('@/lib/videoGeneration');

    await secure.initializeSecureStorage();
    await store.initializeGenerationSettingsStore();

    const imageSaved = image.saveImageGenerationSettings({
      ...image.DEFAULT_IMAGE_GENERATION_SETTINGS,
      preferredProviderId: 'flow-router',
      providerKeys: { 'flow-router': 'sk-flow-image-secret' },
      providerBaseUrls: { 'flow-router': 'https://vps.example.com/v1' },
    });
    const videoSaved = video.saveVideoGenerationSettings({
      ...video.DEFAULT_VIDEO_GENERATION_SETTINGS,
      preferredProviderId: 'flow-router-video',
      providerKeys: { 'flow-router-video': 'sk-flow-video-secret' },
      providerBaseUrls: { 'flow-router-video': 'https://vps.example.com/v1' },
    });

    expect(imageSaved).toBe(true);
    expect(videoSaved).toBe(true);

    await store.flushGenerationSettings();
    await secure.flushSecureStorage();

    const rawImageMirror = window.localStorage.getItem(
      'ultragamestudio.imageGeneration.v1',
    );
    const rawVideoMirror = window.localStorage.getItem(
      'ultragamestudio.videoGeneration.v1',
    );
    expect(rawImageMirror).not.toBeNull();
    expect(rawVideoMirror).not.toBeNull();
    expect(rawImageMirror).not.toContain('sk-flow-image-secret');
    expect(rawVideoMirror).not.toContain('sk-flow-video-secret');
    expect(JSON.parse(rawImageMirror!).providerKeys).toEqual({});
    expect(JSON.parse(rawVideoMirror!).providerKeys).toEqual({});

    const diskWrites = mocks.tauriInvoke.mock.calls.filter(
      ([cmd]) => cmd === 'history_write_json',
    );
    expect(diskWrites.length).toBeGreaterThanOrEqual(2);
    for (const [, payload] of diskWrites) {
      const { json } = payload as { relPath: string; json: string };
      expect(json).not.toContain('sk-flow-image-secret');
      expect(json).not.toContain('sk-flow-video-secret');
    }

    const keychainRecord = secure.readSecureRecord(
      secure.GENERATION_PROVIDER_KEYS_SECRET,
    );
    expect(
      keychainRecord[
        secure.generationProviderSecretKey(
          'settings/imageGeneration.v1.json',
          'flow-router',
        )
      ],
    ).toBe('sk-flow-image-secret');
    expect(
      keychainRecord[
        secure.generationProviderSecretKey(
          'settings/videoGeneration.v1.json',
          'flow-router-video',
        )
      ],
    ).toBe('sk-flow-video-secret');

    expect(image.loadImageGenerationSettings().providerKeys['flow-router']).toBe(
      'sk-flow-image-secret',
    );
    expect(
      video.loadVideoGenerationSettings().providerKeys['flow-router-video'],
    ).toBe('sk-flow-video-secret');

    // Clearing the image key removes only the image entry without wiping video keys.
    image.saveImageGenerationSettings({
      ...image.loadImageGenerationSettings(),
      providerKeys: {},
    });
    await secure.flushSecureStorage();
    expect(
      image.loadImageGenerationSettings().providerKeys['flow-router'],
    ).toBeUndefined();
    expect(
      video.loadVideoGenerationSettings().providerKeys['flow-router-video'],
    ).toBe('sk-flow-video-secret');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('migrates legacy inline generation and Tami secrets into OS keychain and strips localStorage after readback', async () => {
    const keychain = new Map<string, string>();
    mocks.secureSecretGetMany.mockImplementation(async (names) => {
      const out: Record<string, string> = {};
      for (const name of names) {
        const value = keychain.get(name);
        if (value !== undefined) out[name] = value;
      }
      return out;
    });
    mocks.secureSecretSet.mockImplementation(async (name, value) => {
      keychain.set(name, value);
    });

    window.localStorage.setItem(
      'ultragamestudio.imageGeneration.v1',
      JSON.stringify({
        preferredProviderId: 'flow-router',
        providerKeys: { 'flow-router': 'sk-legacy-flow' },
      }),
    );
    window.localStorage.setItem(
      'ultragamestudio.tami.v1',
      JSON.stringify({
        baseUrl: 'https://tami.demover.site',
        apiKey: 'tami_sk_legacy_123',
      }),
    );

    const secure = await import('@/lib/secureStorage');
    await secure.initializeSecureStorage();
    await secure.flushSecureStorage();

    expect(
      secure.readSecureRecord(secure.GENERATION_PROVIDER_KEYS_SECRET)[
        secure.generationProviderSecretKey(
          'settings/imageGeneration.v1.json',
          'flow-router',
        )
      ],
    ).toBe('sk-legacy-flow');
    expect(secure.readSecureRecord(secure.TAMI_CREDENTIALS_SECRET)).toEqual({
      apiKey: 'tami_sk_legacy_123',
    });

    const strippedImage = window.localStorage.getItem(
      'ultragamestudio.imageGeneration.v1',
    )!;
    const strippedTami = window.localStorage.getItem('ultragamestudio.tami.v1')!;
    expect(strippedImage).not.toContain('sk-legacy-flow');
    expect(JSON.parse(strippedImage).providerKeys).toEqual({});
    expect(strippedTami).not.toContain('tami_sk_legacy_123');
    expect(JSON.parse(strippedTami)).toEqual({
      baseUrl: 'https://tami.demover.site',
    });
  });

  it('fails closed in writeSettingsRaw without stripping keys when keychain read failed', async () => {
    mocks.tauriAvailable = true;
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: mocks.tauriInvoke });
    try {
      const secure = await import('@/lib/secureStorage');
      const store = await import('@/lib/generationSettingsStore');
      const image = await import('@/lib/imageGeneration');

      mocks.secureSecretGetMany.mockRejectedValue(
        new Error('keychain locked'),
      );
      await secure.initializeSecureStorage();
      await store.initializeGenerationSettingsStore();
      expect(
        secure.secureStorageReadFailed(secure.GENERATION_PROVIDER_KEYS_SECRET),
      ).toBe(true);

      const previousRaw = JSON.stringify({
        ...image.DEFAULT_IMAGE_GENERATION_SETTINGS,
        preferredProviderId: 'flow-router',
        providerKeys: {},
        providerBaseUrls: { 'flow-router': 'https://old.example/v1' },
      });
      window.localStorage.setItem(
        'ultragamestudio.imageGeneration.v1',
        previousRaw,
      );

      const saved = image.saveImageGenerationSettings({
        ...image.DEFAULT_IMAGE_GENERATION_SETTINGS,
        preferredProviderId: 'flow-router',
        providerKeys: { 'flow-router': 'sk-must-not-lose' },
        providerBaseUrls: { 'flow-router': 'https://new.example/v1' },
      });

      expect(saved).toBe(false);
      await store.flushGenerationSettings();

      expect(
        window.localStorage.getItem('ultragamestudio.imageGeneration.v1'),
      ).toBe(previousRaw);
      const diskWrites = mocks.tauriInvoke.mock.calls.filter(
        ([cmd]) => cmd === 'history_write_json',
      );
      expect(diskWrites).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('migrates legacy inline keys from multiple disk settings files without overwriting existing keychain entries', async () => {
    mocks.tauriAvailable = true;
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: mocks.tauriInvoke });
    try {
      const secure = await import('@/lib/secureStorage');
      const store = await import('@/lib/generationSettingsStore');
      const image = await import('@/lib/imageGeneration');
      const video = await import('@/lib/videoGeneration');

      const keychain = new Map<string, string>([
        [
          secure.GENERATION_PROVIDER_KEYS_SECRET,
          JSON.stringify({
            [secure.generationProviderSecretKey(
              'settings/imageGeneration.v1.json',
              'flow-router',
            )]: 'sk-existing-image',
          }),
        ],
      ]);
      mocks.secureSecretGetMany.mockImplementation(async (names) => {
        const out: Record<string, string> = {};
        for (const name of names) {
          const val = keychain.get(name);
          if (val !== undefined) out[name] = val;
        }
        return out;
      });
      mocks.secureSecretSet.mockImplementation(async (name, val) => {
        keychain.set(name, val);
      });

      const diskFiles = new Map<string, string>([
        [
          'settings/imageGeneration.v1.json',
          JSON.stringify({
            preferredProviderId: 'flow-router',
            providerKeys: {},
          }),
        ],
        [
          'settings/videoGeneration.v1.json',
          JSON.stringify({
            preferredProviderId: 'flow-router-video',
            providerKeys: { 'flow-router-video': 'sk-disk-video' },
          }),
        ],
      ]);
      mocks.tauriInvoke.mockImplementation(async (cmd, args) => {
        const payload = (args ?? {}) as { relPath?: string; json?: string };
        if (cmd === 'history_read_json' && payload.relPath) {
          return diskFiles.get(payload.relPath) ?? null;
        }
        if (cmd === 'history_write_json' && payload.relPath && payload.json != null) {
          diskFiles.set(payload.relPath, payload.json);
        }
        return null;
      });

      await secure.initializeSecureStorage();
      await store.initializeGenerationSettingsStore();
      await store.flushGenerationSettings();
      await secure.flushSecureStorage();

      expect(
        image.loadImageGenerationSettings().providerKeys['flow-router'],
      ).toBe('sk-existing-image');
      expect(
        video.loadVideoGenerationSettings().providerKeys['flow-router-video'],
      ).toBe('sk-disk-video');
      expect(diskFiles.get('settings/videoGeneration.v1.json')).not.toContain(
        'sk-disk-video',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
