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
  freeChannelAutoKeys: vi.fn(async () => ({})),
  freeProxyEnsure: vi.fn<
    (channels: unknown[]) => Promise<{ port: number; token?: string }>
  >(async () => ({ port: 8766, token: 'fixture-proxy-token' })),
  isTauri: true,
  tauriAvailable: false,
}));

vi.mock('@/lib/tauri', () => ({
  isTauri: () => mocks.isTauri,
  tauriAvailable: () => mocks.tauriAvailable,
  secureSecretGetMany: mocks.secureSecretGetMany,
  secureSecretSet: mocks.secureSecretSet,
  secureSecretDelete: mocks.secureSecretDelete,
  freeChannelAutoKeys: mocks.freeChannelAutoKeys,
  freeProxyEnsure: mocks.freeProxyEnsure,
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

function dumpAllLocalStorage(): string {
  const entries: Array<[string, string | null]> = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key !== null) entries.push([key, window.localStorage.getItem(key)]);
  }
  return JSON.stringify(entries);
}

describe('desktop plaintext localStorage lock (Option A — all 8 secrets)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.isTauri = true;
    mocks.tauriAvailable = true;
    mocks.secureSecretGetMany.mockResolvedValue({});
    mocks.secureSecretSet.mockResolvedValue(undefined);
    mocks.secureSecretDelete.mockResolvedValue(undefined);
    mocks.tauriInvoke.mockResolvedValue(null);
    mocks.freeProxyEnsure.mockResolvedValue({
      port: 8766,
      token: 'fixture-proxy-secret-token',
    });
    const secure = await import('@/lib/secureStorage');
    secure.resetSecureStorageForTests();
  });

  it('registers all 8 secret buckets in DESKTOP_NO_PLAINTEXT_SECRETS and blocks them only on Tauri desktop', async () => {
    const secure = await import('@/lib/secureStorage');
    const allEight = [
      secure.PROVIDER_API_KEYS_SECRET,
      secure.GATEWAY_CHANNEL_API_KEYS_SECRET,
      secure.FREE_CHANNEL_API_KEYS_SECRET,
      secure.FREE_PROXY_TOKEN_SECRET,
      secure.REMOTE_WORKSPACE_SECRET,
      secure.REMOTE_RUNNER_CONNECTION_SECRET,
      secure.GENERATION_PROVIDER_KEYS_SECRET,
      secure.TAMI_CREDENTIALS_SECRET,
    ];

    expect(secure.DESKTOP_NO_PLAINTEXT_SECRETS).toEqual(allEight);
    mocks.isTauri = true;
    expect(secure.isDesktopPlaintextFallbackBlocked()).toBe(true);
    for (const secretName of allEight) {
      expect(secure.isDesktopPlaintextFallbackBlocked(secretName)).toBe(true);
    }
    expect(secure.isDesktopPlaintextFallbackBlocked('unknown.secret')).toBe(false);

    mocks.isTauri = false;
    expect(secure.isDesktopPlaintextFallbackBlocked()).toBe(false);
    for (const secretName of allEight) {
      expect(secure.isDesktopPlaintextFallbackBlocked(secretName)).toBe(false);
    }
  });

  it('never writes any of the 8 secrets to localStorage on desktop quit flush or keychain write failure', async () => {
    const secure = await import('@/lib/secureStorage');
    await secure.initializeSecureStorage();

    window.localStorage.setItem(
      'ugs_providers',
      JSON.stringify([{ id: 'p1', kind: 'anthropic', name: 'P1', baseUrl: '' }]),
    );
    window.localStorage.setItem(
      'ugs_model_gateway_v1',
      JSON.stringify({
        version: 1,
        providers: [{ id: 'p1', channels: [{ id: 'default' }] }],
      }),
    );

    const canarySecrets = {
      provider: 'sk-desktop-provider-canary',
      gateway: 'sk-desktop-gateway-canary',
      freeChannel: 'sk-desktop-free-channel-canary',
      freeProxy: 'tok-desktop-free-proxy-canary',
      remoteWorkspace: 'tok-desktop-remote-ws-canary',
      remoteRunner: 'tok-desktop-remote-runner-canary',
      generation: 'sk-desktop-generation-canary',
      tami: 'tami_sk_desktop_canary',
    };

    mocks.secureSecretSet.mockRejectedValue(new Error('keychain write denied'));

    secure.writeSecureRecord(secure.PROVIDER_API_KEYS_SECRET, {
      p1: canarySecrets.provider,
    });
    secure.writeSecureRecord(secure.GATEWAY_CHANNEL_API_KEYS_SECRET, {
      [secure.gatewayChannelSecretKey('p1', 'default')]: canarySecrets.gateway,
    });
    secure.writeSecureRecord(secure.FREE_CHANNEL_API_KEYS_SECRET, {
      groq: canarySecrets.freeChannel,
    });
    secure.writeSecureSecret(
      secure.FREE_PROXY_TOKEN_SECRET,
      canarySecrets.freeProxy,
    );
    secure.writeSecureRecord(secure.REMOTE_WORKSPACE_SECRET, {
      'rw1:token': canarySecrets.remoteWorkspace,
    });
    secure.writeSecureRecord(secure.REMOTE_RUNNER_CONNECTION_SECRET, {
      token: canarySecrets.remoteRunner,
    });
    secure.writeSecureRecord(secure.GENERATION_PROVIDER_KEYS_SECRET, {
      [secure.generationProviderSecretKey(
        'settings/imageGeneration.v1.json',
        'flow-router',
      )]: canarySecrets.generation,
    });
    secure.writeSecureRecord(secure.TAMI_CREDENTIALS_SECRET, {
      apiKey: canarySecrets.tami,
    });

    secure.flushSecretsToLocalStorageFallback();
    await expect(secure.flushSecureStorage()).rejects.toThrow(/安全存储写入失败/);
    secure.flushSecretsToLocalStorageFallback();

    const dumped = dumpAllLocalStorage();
    for (const secret of Object.values(canarySecrets)) {
      expect(dumped).not.toContain(secret);
    }
    expect(window.localStorage.getItem('ugs_free_channel_keys_v1')).toBeNull();
    expect(window.localStorage.getItem('ugs_free_proxy_token_v1')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('ugs_providers')!)[0].apiKey).toBeUndefined();
    expect(
      JSON.parse(window.localStorage.getItem('ugs_model_gateway_v1')!).providers[0]
        .channels[0].apiKey,
    ).toBeUndefined();
  });

  it('logs desktop fallback disabled and leaves localStorage secret-free when keychain initialization fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const secure = await import('@/lib/secureStorage');
      mocks.secureSecretGetMany.mockRejectedValue(
        new Error('keychain unavailable'),
      );

      await secure.initializeSecureStorage();
      secure.flushSecretsToLocalStorageFallback();

      expect(secure.secureStorageAvailable()).toBe(false);
      expect(window.localStorage.length).toBe(0);

      // Force top-level loadSecureStorage catch path via failed first-time migration
      secure.resetSecureStorageForTests();
      mocks.secureSecretGetMany.mockResolvedValue({});
      window.localStorage.setItem(
        'ugs_providers',
        JSON.stringify([{ id: 'p1', apiKey: 'sk-init-fail-canary' }]),
      );
      mocks.secureSecretSet.mockRejectedValue(new Error('migration write denied'));
      await secure.initializeSecureStorage();

      expect(
        warn.mock.calls.some((args) =>
          String(args[0]).includes('desktop plaintext localStorage fallback is disabled'),
        ),
      ).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('fails closed in freeChannels when Tauri keychain is unavailable without writing plaintext keys or proxy token to localStorage', async () => {
    const secure = await import('@/lib/secureStorage');
    const freeChannels = await import('@/lib/freeChannels');

    mocks.secureSecretGetMany.mockRejectedValue(new Error('keychain locked'));
    await secure.initializeSecureStorage();
    expect(secure.secureStorageAvailable()).toBe(false);

    expect(freeChannels.setFreeChannelKey('groq', 'sk-free-fail-closed')).toBe(
      false,
    );
    expect(
      freeChannels.applyFreeChannelEnvKeys({ groq: 'sk-env-fail-closed' }),
    ).toEqual([]);
    expect(
      freeChannels.importFreeChannelsConfig({
        keys: { groq: 'sk-import-fail-closed' },
        models: {},
      }),
    ).toEqual({ keys: 0, models: 0, skipped: 0 });

    mocks.freeProxyEnsure.mockResolvedValueOnce({
      port: 8770,
      token: 'tok-proxy-fail-closed',
    });
    await freeChannels.ensureFreeProxy();
    const providers = freeChannels.freeChannelGatewayProviders();

    const dumped = dumpAllLocalStorage();
    expect(dumped).not.toContain('sk-free-fail-closed');
    expect(dumped).not.toContain('sk-env-fail-closed');
    expect(dumped).not.toContain('sk-import-fail-closed');
    expect(dumped).not.toContain('tok-proxy-fail-closed');
    expect(window.localStorage.getItem('ugs_free_channel_keys_v1')).toBeNull();
    expect(window.localStorage.getItem('ugs_free_proxy_token_v1')).toBeNull();
    expect(providers[0].channels[0].apiKey).toBe('freecc');
  });

  it('stores freeChannels keys and proxy token in keychain when ready on Tauri and leaves localStorage empty', async () => {
    const secure = await import('@/lib/secureStorage');
    const freeChannels = await import('@/lib/freeChannels');

    await secure.initializeSecureStorage();
    expect(secure.secureStorageAvailable()).toBe(true);

    expect(freeChannels.setFreeChannelKey('groq', 'sk-free-keychain')).toBe(
      true,
    );
    mocks.freeProxyEnsure.mockResolvedValueOnce({
      port: 8771,
      token: 'tok-proxy-keychain',
    });
    await freeChannels.ensureFreeProxy();
    await secure.flushSecureStorage();

    expect(
      secure.readSecureRecord(secure.FREE_CHANNEL_API_KEYS_SECRET),
    ).toEqual({ groq: 'sk-free-keychain' });
    expect(secure.readSecureSecret(secure.FREE_PROXY_TOKEN_SECRET)).toBe(
      'tok-proxy-keychain',
    );
    const dumped = dumpAllLocalStorage();
    expect(dumped).not.toContain('sk-free-keychain');
    expect(dumped).not.toContain('tok-proxy-keychain');
  });

  it('preserves browser/dev localStorage fallback when isTauri() is false', async () => {
    mocks.isTauri = false;
    mocks.tauriAvailable = false;
    const secure = await import('@/lib/secureStorage');
    const freeChannels = await import('@/lib/freeChannels');

    await secure.initializeSecureStorage();
    window.localStorage.setItem(
      'ugs_providers',
      JSON.stringify([{ id: 'p1', kind: 'anthropic', name: 'P1', baseUrl: '' }]),
    );
    window.localStorage.setItem(
      'ugs_model_gateway_v1',
      JSON.stringify({
        version: 1,
        providers: [{ id: 'p1', channels: [{ id: 'default' }] }],
      }),
    );

    secure.writeSecureRecord(secure.PROVIDER_API_KEYS_SECRET, {
      p1: 'sk-browser-provider',
    });
    secure.writeSecureRecord(secure.GATEWAY_CHANNEL_API_KEYS_SECRET, {
      [secure.gatewayChannelSecretKey('p1', 'default')]: 'sk-browser-gateway',
    });
    secure.writeSecureRecord(secure.FREE_CHANNEL_API_KEYS_SECRET, {
      groq: 'sk-browser-free',
    });
    secure.writeSecureSecret(
      secure.FREE_PROXY_TOKEN_SECRET,
      'tok-browser-proxy',
    );

    secure.flushSecretsToLocalStorageFallback();

    expect(
      JSON.parse(window.localStorage.getItem('ugs_providers')!)[0].apiKey,
    ).toBe('sk-browser-provider');
    expect(
      JSON.parse(window.localStorage.getItem('ugs_model_gateway_v1')!).providers[0]
        .channels[0].apiKey,
    ).toBe('sk-browser-gateway');
    expect(
      JSON.parse(window.localStorage.getItem('ugs_free_channel_keys_v1')!),
    ).toEqual({ groq: 'sk-browser-free' });
    expect(window.localStorage.getItem('ugs_free_proxy_token_v1')).toBe(
      'tok-browser-proxy',
    );
    expect(freeChannels.setFreeChannelKey('deepseek', 'sk-browser-ds')).toBe(
      true,
    );
    expect(
      JSON.parse(window.localStorage.getItem('ugs_free_channel_keys_v1')!),
    ).toMatchObject({ groq: 'sk-browser-free', deepseek: 'sk-browser-ds' });
  });
});
