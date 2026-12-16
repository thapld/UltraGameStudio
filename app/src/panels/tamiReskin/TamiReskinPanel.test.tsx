import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_IMAGE_GENERATION_SETTINGS,
  saveImageGenerationSettings,
  type ImageGenerationResult,
} from '@/lib/imageGeneration';
import { TamiClient } from '@/lib/tamiClient';
import { TamiReskinOrchestrator } from '@/lib/tamiReskinOrchestrator';
import {
  resetTamiSettingsForTests,
  saveTamiSettings,
} from '@/lib/tamiSettings';
import TamiReskinPanel, { type TamiQuickSettingsTab } from './TamiReskinPanel';
import { TAMI_RESKIN_I18N } from './tamiReskinI18n';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const CJK_RE = /[\u4e00-\u9fff]/u;

const TINY_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]);

const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;

const mocks = vi.hoisted(() => ({
  generateImage: vi.fn(),
  isTauri: vi.fn(() => false),
  pickFolder: vi.fn<() => Promise<string | null>>(async () => null),
  pickFile: vi.fn<() => Promise<string | null>>(async () => null),
  readLocalFileForUpload: vi.fn(),
}));

vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    isTauri: mocks.isTauri,
    tauriAvailable: mocks.isTauri,
    readLocalFileForUpload: mocks.readLocalFileForUpload,
  };
});

vi.mock('@/lib/folderPicker', () => ({
  pickFolder: mocks.pickFolder,
  pickFile: mocks.pickFile,
}));

vi.mock('@/lib/imageGeneration', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/imageGeneration')>();
  return {
    ...actual,
    generateImage: mocks.generateImage,
  };
});

let root: Root | undefined;
let container: HTMLDivElement;

async function flushEffects() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPanel(props?: {
  locale?: 'en-US' | 'zh-CN';
  onClose?: () => void;
  onOpenSettings?: (tab?: TamiQuickSettingsTab) => void;
  settingsVersion?: number;
}) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  const onClose = props?.onClose ?? vi.fn();
  const onOpenSettings = props?.onOpenSettings ?? vi.fn();
  await act(async () => {
    root!.render(
      <TamiReskinPanel
        locale={props?.locale ?? 'en-US'}
        onClose={onClose}
        onOpenSettings={onOpenSettings}
        settingsVersion={props?.settingsVersion ?? 0}
      />,
    );
  });
  await flushEffects();
  return { onClose, onOpenSettings };
}

function findButton(label: string): HTMLButtonElement | undefined {
  const buttons = Array.from(container.querySelectorAll('button'));
  return (
    buttons.find((btn) => btn.textContent?.trim() === label) ??
    buttons.find((btn) => btn.textContent?.includes(label))
  );
}

async function clickButton(label: string) {
  const btn = findButton(label);
  expect(btn, `Expected button containing "${label}"`).toBeTruthy();
  await act(async () => {
    btn!.click();
  });
  await flushEffects();
}

beforeEach(() => {
  window.localStorage.clear();
  resetTamiSettingsForTests();
  mocks.generateImage.mockReset();
  mocks.isTauri.mockReturnValue(false);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
  }
  root = undefined;
  container?.remove();
  // @ts-expect-error reset for next test
  container = undefined;
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetTamiSettingsForTests();
});

describe('TamiReskinPanel & tamiReskinI18n', () => {
  it('maintains 100% en-US / zh-CN key parity and 0 CJK characters in en-US', () => {
    const enKeys = Object.keys(TAMI_RESKIN_I18N['en-US']).sort();
    const zhKeys = Object.keys(TAMI_RESKIN_I18N['zh-CN']).sort();
    expect(enKeys).toEqual(zhKeys);

    for (const key of enKeys) {
      const val = TAMI_RESKIN_I18N['en-US'][key as keyof typeof TAMI_RESKIN_I18N['en-US']];
      expect(CJK_RE.test(val), `CJK leaked in en-US key "${key}": ${val}`).toBe(
        false,
      );
    }
  });

  it('shows empty state when Tami is not configured, opens Tami settings, and reloads on settingsVersion bump', async () => {
    saveTamiSettings({ enabled: false, apiKey: '' });
    const listGamesSpy = vi
      .spyOn(TamiClient.prototype, 'listGames')
      .mockResolvedValue([{ slug: 'hero-clash', name: 'Hero Clash' }]);

    const onOpenSettings = vi.fn();
    await renderPanel({ onOpenSettings, settingsVersion: 0 });

    expect(
      container.querySelector('[data-testid="tami-empty-state"]'),
    ).not.toBeNull();
    expect(CJK_RE.test(container.textContent ?? '')).toBe(false);

    await clickButton('Open Settings -> Tami CMS');
    expect(onOpenSettings).toHaveBeenCalledWith('tami');
    expect(listGamesSpy).not.toHaveBeenCalled();

    // Configure Tami and bump settingsVersion
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    await renderPanel({ onOpenSettings, settingsVersion: 1 });

    expect(
      container.querySelector('[data-testid="tami-empty-state"]'),
    ).toBeNull();
    expect(listGamesSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Hero Clash');
    expect(CJK_RE.test(container.textContent ?? '')).toBe(false);
  });

  it('browses games, selects Art Set, pulls slots with Trap #1 skipped report, and runs Pilot opening ImageComparePane', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_test_key' },
      providerBaseUrls: { 'flow-router': 'https://flow.example.com/v1' },
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'active-set-1', name: 'Live v3', status: 'active' },
      { setId: 'draft-set-0', name: 'Halloween', status: 'draft' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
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
          previewUrl: 'https://cdn.example.com/icon.png',
        },
      ],
      skippedCount: 2,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/icon.png',
    });

    mocks.generateImage.mockResolvedValue({
      providerId: 'flow-router',
      providerLabel: 'Flow Router (VPS)',
      model: 'gpt-image-1',
      prompt: 'cyberpunk',
      images: [TINY_PNG_DATA_URL],
      removeBackground: false,
    } satisfies ImageGenerationResult);

    await renderPanel();

    await clickButton('Hero Clash');
    expect(container.textContent).toContain('Live v3');
    expect(container.textContent).toContain('Halloween');

    await clickButton('Pull Art Set');
    expect(container.textContent).toContain('Pulled 1 slots (skipped 2 empty)');
    expect(
      container.querySelector('[data-slot-key="icon"]'),
    ).not.toBeNull();

    await clickButton('Run Pilot (icon)');
    expect(mocks.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'flow-router',
        removeBackground: false,
        reskinMode: true,
        size: '512x512',
      }),
      expect.anything(),
    );

    const comparePane = container.querySelector(
      '[data-testid="tami-compare-inspector"]',
    );
    expect(comparePane).not.toBeNull();
    const imgs = Array.from(comparePane!.querySelectorAll('img'));
    expect(imgs.length).toBeGreaterThanOrEqual(2);
    expect(imgs.some((img) => img.getAttribute('src') === TINY_PNG_DATA_URL)).toBe(
      true,
    );
    expect(CJK_RE.test(container.textContent ?? '')).toBe(false);
  });

  it('gates batch behind TamiCostGuardModal, passes confirmed: true & continueOnError: true, and supports Cancel', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_test_key' },
      providerBaseUrls: { 'flow-router': 'https://flow.example.com/v1' },
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'active-set-1', name: 'Live v3', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
        {
          key: 'logo',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 1024,
          actualH: 512,
          wantW: 1024,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/logo.png',
        },
        {
          key: 'splash',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 1080,
          actualH: 1920,
          wantW: 1080,
          wantH: 1920,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/splash.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/asset.png',
    });

    const batchSpy = vi.spyOn(TamiReskinOrchestrator.prototype, 'batch');
    let resolveSecondCall!: (value: ImageGenerationResult) => void;
    let callCount = 0;
    mocks.generateImage.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve({
          providerId: 'flow-router',
          providerLabel: 'Flow Router (VPS)',
          model: 'gpt-image-1',
          prompt: 'test',
          images: [TINY_PNG_DATA_URL],
        });
      }
      return new Promise<ImageGenerationResult>((resolve) => {
        resolveSecondCall = resolve;
      });
    });

    await renderPanel();
    await clickButton('Hero Clash');
    await clickButton('Pull Art Set');

    await clickButton('Apply to All (3)');

    // Cost Guard modal MUST appear before batch() is ever called
    const modal = container.querySelector('[data-testid="tami-cost-guard-modal"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain('3');
    expect(modal!.textContent).toContain('flow-router');
    expect(batchSpy).not.toHaveBeenCalled();

    // Confirm batch
    await clickButton('Confirm & Run Batch');
    expect(batchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmed: true,
        continueOnError: true,
        slotKeys: ['icon', 'logo', 'splash'],
      }),
    );

    // Progress bar is visible while 2nd slot is in-flight; click Cancel
    expect(
      container.querySelector('[data-testid="tami-progress-bar"]'),
    ).not.toBeNull();

    const cancelBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="tami-progress-bar"] button',
      ),
    ).find((b) => b.textContent?.includes('Cancel'));
    expect(cancelBtn).toBeTruthy();
    await act(async () => {
      cancelBtn!.click();
    });

    // Finish the in-flight 2nd generation call so batch settles
    await act(async () => {
      resolveSecondCall({
        providerId: 'flow-router',
        providerLabel: 'Flow Router (VPS)',
        model: 'gpt-image-1',
        prompt: 'test',
        images: [TINY_PNG_DATA_URL],
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(container.textContent).toContain('Batch cancelled');
  });

  it('publishes Draft Art Set with Diff Preview and Draft Only badge, never calling activateArtSet', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'active-set-1', name: 'Live v3', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
        {
          key: 'logo',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 1024,
          actualH: 512,
          wantW: 1024,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/logo.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/asset.png',
    });

    const cloneSpy = vi
      .spyOn(TamiClient.prototype, 'cloneArtSet')
      .mockResolvedValue({ setId: 'draft-set-2', status: 'draft' });
    const uploadSpy = vi
      .spyOn(TamiClient.prototype, 'uploadArtFile')
      .mockResolvedValue({ ok: true });
    const previewSpy = vi
      .spyOn(TamiClient.prototype, 'previewArtSet')
      .mockResolvedValue({ setId: 'draft-set-2', status: 'draft' });
    const activateSpy = vi.spyOn(TamiClient.prototype, 'activateArtSet');

    mocks.generateImage.mockResolvedValue({
      providerId: 'flow-router',
      providerLabel: 'Flow Router (VPS)',
      model: 'gpt-image-1',
      prompt: 'test',
      images: [TINY_PNG_DATA_URL],
    });

    await renderPanel();
    await clickButton('Hero Clash');
    await clickButton('Pull Art Set');
    await clickButton('Run Pilot (icon)');

    await clickButton('Publish Draft to Tami');
    const publishModal = container.querySelector(
      '[data-testid="tami-publish-modal"]',
    );
    expect(publishModal).not.toBeNull();
    expect(publishModal!.textContent).toContain('Draft Only — Live Unchanged');
    expect(publishModal!.textContent).toContain('Reskinned slots to upload: 1');
    expect(publishModal!.textContent).toContain('Original slots preserved (CoW): 1');

    // Assert zero Activate Live buttons exist
    const activateButtons = Array.from(
      container.querySelectorAll('button'),
    ).filter((b) => /activate/i.test(b.textContent ?? ''));
    expect(activateButtons).toHaveLength(0);

    await clickButton('Publish Draft');

    expect(cloneSpy).toHaveBeenCalledWith(
      'active-set-1',
      expect.stringMatching(/^hero-clash-reskin-\d{8}$/),
    );
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenCalledWith('draft-set-2', 'hero-clash');
    expect(activateSpy).not.toHaveBeenCalled();

    expect(publishModal!.textContent).toContain('draft-set-2');
    expect(publishModal!.textContent).toContain('Uploaded');
    expect(publishModal!.textContent).toContain('Preserved');
    expect(publishModal!.textContent).toContain('Draft Only — Live Unchanged');
  });

  it('aborts in-flight Pilot/Batch run when panel unmounts (#2)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_test_key' },
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/icon.png',
    });

    let capturedSignal: AbortSignal | undefined;
    let resolvePilot!: (v: Awaited<ReturnType<TamiReskinOrchestrator['pilot']>>) => void;
    vi.spyOn(TamiReskinOrchestrator.prototype, 'pilot').mockImplementationOnce(
      (opts) => {
        capturedSignal = opts.signal;
        return new Promise((resolve) => {
          resolvePilot = resolve;
        });
      },
    );

    await renderPanel();
    await clickButton('Hero Clash');
    await clickButton('Pull Art Set');

    const pilotBtn = findButton('Run Pilot (icon)');
    expect(pilotBtn).toBeTruthy();
    await act(async () => {
      pilotBtn!.click();
    });

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    // Unmount while pilot is still in-flight
    await act(async () => {
      root!.unmount();
    });
    root = undefined;
    expect(capturedSignal!.aborted).toBe(true);

    // Settling the promise after unmount must not throw
    await act(async () => {
      resolvePilot({
        slotKey: 'icon',
        size: '512x512',
        outputPath: '/memory/hero-clash/.tami-reskin/reskinned/icon.png',
        compareBeforePath: '/memory/hero-clash/.tami-reskin/originals/icon.png',
        verdict: null,
        providerId: 'flow-router',
        model: 'gpt-image-1',
        beforeDataUrl: TINY_PNG_DATA_URL,
        afterDataUrl: TINY_PNG_DATA_URL,
      });
      await new Promise((r) => setTimeout(r, 10));
    });
  });

  it('discards stale hydrateForGame responses when switching games quickly (#3)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'game-a', name: 'Game A' },
      { slug: 'game-b', name: 'Game B' },
    ]);

    let resolveGameASets!: (sets: { setId: string; name: string; status: 'active' | 'draft' }[]) => void;
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockImplementation((slug) => {
      if (slug === 'game-a') {
        return new Promise((resolve) => {
          resolveGameASets = resolve;
        });
      }
      return Promise.resolve([
        { setId: 'set-b', name: 'Game B Set', status: 'active' },
      ]);
    });

    await renderPanel();
    // Click Game A (slow) then immediately click Game B (fast)
    const btnA = findButton('Game A');
    const btnB = findButton('Game B');
    expect(btnA).toBeTruthy();
    expect(btnB).toBeTruthy();
    await act(async () => {
      btnA!.click();
    });
    await act(async () => {
      btnB!.click();
    });
    await flushEffects();

    expect(container.textContent).toContain('Game B Set');

    // Now resolve Game A's stale request — must NOT overwrite Game B's Art Sets
    await act(async () => {
      resolveGameASets([
        { setId: 'set-a', name: 'Stale Game A Set', status: 'active' },
      ]);
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(container.textContent).toContain('Game B Set');
    expect(container.textContent).not.toContain('Stale Game A Set');
  });

  it('syncs model when settingsVersion switches providerId (#4) and supports provider dropdown (#9)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    // Initially flow-router is configured -> defaults to flow-router / gpt-image-1
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_key_000' },
      providerBaseUrls: { 'flow-router': 'https://flow.example.com/v1' },
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);

    await renderPanel({ settingsVersion: 0 });
    const initialProviderSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Provider"]',
    );
    const modelInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Model"]',
    );
    expect(initialProviderSelect?.value).toBe('flow-router');
    expect(modelInput?.value).toBe('gemini-3-pro-image-preview');

    // Remove flow-router and configure siliconflow + google-imagen, then bump settingsVersion
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      preferredProviderId: 'siliconflow',
      providerKeys: {
        siliconflow: 'sf_key_123',
        'google-imagen': 'gim_key_456',
      },
      providerModels: {
        ...DEFAULT_IMAGE_GENERATION_SETTINGS.providerModels,
        siliconflow: 'Kwai-Kolors/Kolors',
        'google-imagen': 'imagen-3.0-generate-002',
      },
    });

    await renderPanel({ settingsVersion: 1 });
    const updatedModelInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Model"]',
    );
    const providerSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Provider"]',
    );
    expect(providerSelect?.value).toBe('siliconflow');
    expect(updatedModelInput?.value).toBe('Kwai-Kolors/Kolors');

    // Switch provider via dropdown
    await act(async () => {
      providerSelect!.value = 'google-imagen';
      providerSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(updatedModelInput?.value).toBe('imagen-3.0-generate-002');
  });

  it('auto-hydrates defaultGameSlug on mount and does not refetch listGames on game click (#5)', async () => {
    saveTamiSettings({
      enabled: true,
      apiKey: 'tami_sk_test_123',
      defaultGameSlug: 'hero-clash',
    });

    const listGamesSpy = vi
      .spyOn(TamiClient.prototype, 'listGames')
      .mockResolvedValue([
        { slug: 'hero-clash', name: 'Hero Clash' },
        { slug: 'tower-defense', name: 'Tower Defense' },
      ]);
    const listArtSetsSpy = vi
      .spyOn(TamiClient.prototype, 'listArtSets')
      .mockImplementation(async (slug) => [
        { setId: `${slug}-set`, name: `${slug} Active Set`, status: 'active' },
      ]);

    await renderPanel();

    // defaultGameSlug should auto-hydrate Art Sets immediately
    expect(listGamesSpy).toHaveBeenCalledTimes(1);
    expect(listArtSetsSpy).toHaveBeenCalledWith('hero-clash');
    expect(container.textContent).toContain('hero-clash Active Set');

    // Clicking another game should NOT refetch listGames
    await clickButton('Tower Defense');
    expect(listGamesSpy).toHaveBeenCalledTimes(1);
    expect(listArtSetsSpy).toHaveBeenCalledWith('tower-defense');
    expect(container.textContent).toContain('tower-defense Active Set');
  });

  it('scopes Escape key handling to panelRef so external modal Escape does not close panel (#6)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([]);

    const onClose = vi.fn();
    await renderPanel({ onClose });

    // Escape dispatched on document.body (outside panelRef, e.g. SettingsModal) must NOT close panel
    await act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(onClose).not.toHaveBeenCalled();

    // Escape dispatched inside panelRef MUST close panel
    const panelEl = container.querySelector('[data-testid="tami-reskin-panel"]');
    expect(panelEl).not.toBeNull();
    await act(async () => {
      panelEl!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('redacts configured image provider API keys from displayed errors (#7) and avoids thumbnail re-fetch on keystroke (#8) and supports Regenerate This Slot (#9)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_secret_key_xyz' },
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/icon.png',
    });

    // Spy on readSlotDataUrl to verify missing thumbnail isn't re-fetched on every keystroke.
    // Force null on first call so `needsBefore` stays true across re-renders (#12).
    const readSlotSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl')
      .mockResolvedValue(null);

    // First generateImage fails with raw provider secret in error
    mocks.generateImage
      .mockRejectedValueOnce(new Error('Upstream rejected fr_secret_key_xyz'))
      .mockResolvedValue({
        providerId: 'flow-router',
        providerLabel: 'Flow Router (VPS)',
        model: 'gpt-image-1',
        prompt: 'test',
        images: [TINY_PNG_DATA_URL],
      });

    await renderPanel();
    await clickButton('Hero Clash');
    await clickButton('Pull Art Set');

    const callsAfterPull = readSlotSpy.mock.calls.length;
    expect(callsAfterPull).toBeGreaterThan(0);
    const promptTextarea = container.querySelector<HTMLTextAreaElement>('textarea');
    expect(promptTextarea).not.toBeNull();
    const nativeValueSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    expect(nativeValueSetter).toBeDefined();
    await act(async () => {
      nativeValueSetter!.call(promptTextarea!, 'cyberpunk neon');
      promptTextarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();
    expect(promptTextarea!.value).toBe('cyberpunk neon');
    expect(readSlotSpy.mock.calls.length).toBe(callsAfterPull);

    // Run Pilot -> fails with redacted provider key
    await clickButton('Run Pilot (icon)');
    expect(container.textContent).not.toContain('fr_secret_key_xyz');
    expect(container.textContent).toContain('[REDACTED]');

    // Run Pilot again -> succeeds and opens Compare; click Regenerate This Slot
    await clickButton('Run Pilot (icon)');
    expect(
      container.querySelector('[data-testid="tami-compare-inspector"]'),
    ).not.toBeNull();
    const callsBeforeRegen = mocks.generateImage.mock.calls.length;
    await clickButton('Regenerate This Slot');
    expect(mocks.generateImage.mock.calls.length).toBe(callsBeforeRegen + 1);
  });

  it('reloads local reskinned thumbnails when switching Game A -> Game B -> Game A (#10, #12)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_secret_key_xyz' },
    });

    const RESKINNED_DATA_URL = 'data:image/png;base64,RESKINNED_AFTER_MOCK';
    const BEFORE_DATA_URL = 'data:image/png;base64,BEFORE_LOCAL_MOCK';

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'game-a', name: 'Game A' },
      { slug: 'game-b', name: 'Game B' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/game-a-icon.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/game-a-icon.png',
    });
    mocks.generateImage.mockResolvedValue({
      providerId: 'flow-router',
      providerLabel: 'Flow Router (VPS)',
      model: 'gpt-image-1',
      prompt: 'test',
      images: [TINY_PNG_DATA_URL],
    });

    const readSlotSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl')
      .mockImplementation(async (_slot, which) =>
        which === 'after' ? RESKINNED_DATA_URL : BEFORE_DATA_URL,
      );

    await renderPanel();

    // 1. Select Game A, pull, and pilot `icon` so Game A has a local reskinned slot
    await clickButton('Game A');
    await clickButton('Pull Art Set');
    await clickButton('Run Pilot (icon)');

    const iconImgBeforeSwitch = container.querySelector<HTMLImageElement>(
      '[data-slot-key="icon"] img',
    );
    expect(iconImgBeforeSwitch?.getAttribute('src')).toBe(TINY_PNG_DATA_URL);

    // 2. Switch to Game B (clears thumbnails while TamiSlotGrid remains mounted)
    await clickButton('Game B');
    const callsBeforeReturn = readSlotSpy.mock.calls.length;

    // 3. Switch back to Game A -> must reload local reskinned thumbnail via readSlotDataUrl
    await clickButton('Game A');
    expect(readSlotSpy.mock.calls.length).toBeGreaterThan(callsBeforeReturn);
    const iconImgAfterReturn = container.querySelector<HTMLImageElement>(
      '[data-slot-key="icon"] img',
    );
    expect(iconImgAfterReturn?.getAttribute('src')).toBe(RESKINNED_DATA_URL);
  });

  it('guards handleChangeFolder against unmount and avoids refetching listGames (#11)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });

    const listGamesSpy = vi
      .spyOn(TamiClient.prototype, 'listGames')
      .mockResolvedValue([{ slug: 'hero-clash', name: 'Hero Clash' }]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    const loadManifestSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'loadManifest')
      .mockResolvedValue(null);

    mocks.pickFolder.mockResolvedValueOnce('/custom/reskin/dir');

    await renderPanel();
    await clickButton('Hero Clash');
    expect(listGamesSpy).toHaveBeenCalledTimes(1);
    const manifestCallsBeforeFolder = loadManifestSpy.mock.calls.length;

    await clickButton('Change Folder');
    expect(listGamesSpy).toHaveBeenCalledTimes(1);
    expect(loadManifestSpy.mock.calls.length).toBeGreaterThan(
      manifestCallsBeforeFolder,
    );

    // Unmount while pickFolder is pending -> resolving after unmount must be a no-op
    let resolvePendingFolder!: (val: string | null) => void;
    mocks.pickFolder.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolvePendingFolder = resolve;
        }),
    );

    const changeBtn = findButton('Change Folder');
    expect(changeBtn).toBeTruthy();
    await act(async () => {
      changeBtn!.click();
    });

    await act(async () => {
      root!.unmount();
    });
    root = undefined;

    const manifestCallsAtUnmount = loadManifestSpy.mock.calls.length;
    await act(async () => {
      resolvePendingFolder('/late/folder');
    });
    await flushEffects();
    expect(loadManifestSpy.mock.calls.length).toBe(manifestCallsAtUnmount);
  });

  it('does not re-cache stale thumbnails during a deferred re-pull and replaces old reskinned after artwork (#13)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });
    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      providerKeys: { 'flow-router': 'fr_secret_key_xyz' },
    });

    const V1_AFTER_DATA_URL = 'data:image/png;base64,AQIDBA==';
    const V2_PNG_BYTES = new Uint8Array([9, 8, 7, 6]);
    const V2_DATA_URL = `data:image/png;base64,${Buffer.from(V2_PNG_BYTES).toString('base64')}`;

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
      ],
      skippedCount: 0,
    });

    let resolveSecondDownload!: (val: {
      bytes: Uint8Array;
      contentType: string;
      byteLength: number;
      url: string;
    }) => void;
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset')
      .mockResolvedValueOnce({
        bytes: TINY_PNG_BYTES,
        contentType: 'image/png',
        byteLength: TINY_PNG_BYTES.byteLength,
        url: 'https://cdn.example.com/icon.png',
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondDownload = resolve;
          }),
      );

    mocks.generateImage.mockResolvedValue({
      providerId: 'flow-router',
      providerLabel: 'Flow Router (VPS)',
      model: 'gpt-image-1',
      prompt: 'test',
      images: [V1_AFTER_DATA_URL],
    });

    const readSlotSpy = vi.spyOn(
      TamiReskinOrchestrator.prototype,
      'readSlotDataUrl',
    );

    await renderPanel();
    await clickButton('Hero Clash');
    await clickButton('Pull Art Set');
    await clickButton('Run Pilot (icon)');

    expect(
      container
        .querySelector<HTMLImageElement>('[data-slot-key="icon"] img')
        ?.getAttribute('src'),
    ).toBe(V1_AFTER_DATA_URL);

    const callsBeforeRepull = readSlotSpy.mock.calls.length;

    // Start re-pull while downloadPublicAsset (inside pull) is deferred
    await clickButton('Pull Art Set');

    // Must not re-read stale pre-pull thumbnails while pull is still pending
    expect(readSlotSpy.mock.calls.length).toBe(callsBeforeRepull);

    await act(async () => {
      resolveSecondDownload({
        bytes: V2_PNG_BYTES,
        contentType: 'image/png',
        byteLength: V2_PNG_BYTES.byteLength,
        url: 'https://cdn.example.com/icon.png',
      });
    });
    await flushEffects();

    expect(readSlotSpy.mock.calls.length).toBeGreaterThan(callsBeforeRepull);
    const updatedSrc = container
      .querySelector<HTMLImageElement>('[data-slot-key="icon"] img')
      ?.getAttribute('src');
    expect(updatedSrc).toBe(V2_DATA_URL);
    expect(updatedSrc).not.toBe(V1_AFTER_DATA_URL);
  });

  it('clears previous slots during Game A -> Game B switch with deferred loadManifest so Game B loads its own thumbnail (#13)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });

    const GAME_A_DATA_URL = 'data:image/png;base64,R0FNRV9BX0lDT04=';
    const GAME_B_DATA_URL = 'data:image/png;base64,R0FNRV9CX0lDT04=';

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'game-a', name: 'Game A' },
      { slug: 'game-b', name: 'Game B' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'icon',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/icon.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/icon.png',
    });

    const readSlotSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl')
      .mockImplementation(async (slot) =>
        slot.compareBeforePath.includes('game-a')
          ? GAME_A_DATA_URL
          : GAME_B_DATA_URL,
      );

    await renderPanel();

    // Populate local manifests for both Game A and Game B
    await clickButton('Game A');
    await clickButton('Pull Art Set');
    await clickButton('Game B');
    await clickButton('Pull Art Set');

    // Switch back to Game A so Game A's manifest + thumbnail are active
    await clickButton('Game A');
    expect(
      container
        .querySelector<HTMLImageElement>('[data-slot-key="icon"] img')
        ?.getAttribute('src'),
    ).toBe(GAME_A_DATA_URL);

    // Defer the next loadManifest call (for Game B)
    const origLoadManifest = TamiReskinOrchestrator.prototype.loadManifest;
    let releaseGameBManifest!: () => void;
    const gameBManifestGate = new Promise<void>((resolve) => {
      releaseGameBManifest = resolve;
    });
    vi.spyOn(
      TamiReskinOrchestrator.prototype,
      'loadManifest',
    ).mockImplementationOnce(async function (this: TamiReskinOrchestrator) {
      await gameBManifestGate;
      return origLoadManifest.call(this);
    });

    const readsBeforeSwitch = readSlotSpy.mock.calls.length;
    await clickButton('Game B');

    // Old Game A slot must be unmounted while Game B is hydrating
    expect(container.querySelector('[data-slot-key="icon"]')).toBeNull();
    expect(readSlotSpy.mock.calls.length).toBe(readsBeforeSwitch);

    await act(async () => {
      releaseGameBManifest();
    });
    await flushEffects();

    expect(
      container
        .querySelector<HTMLImageElement>('[data-slot-key="icon"] img')
        ?.getAttribute('src'),
    ).toBe(GAME_B_DATA_URL);
  });

  it('ignores late pull resolution when switching to another game mid-pull (#14)', async () => {
    saveTamiSettings({ enabled: true, apiKey: 'tami_sk_test_123' });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'game-a', name: 'Game A' },
      { slug: 'game-b', name: 'Game B' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-1', name: 'Live v1', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: [
        {
          key: 'slot-b',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 512,
          actualH: 512,
          wantW: 512,
          wantH: 512,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: 'https://cdn.example.com/slot-b.png',
        },
      ],
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/slot-b.png',
    });

    await renderPanel();

    // Give Game B a cached local manifest
    await clickButton('Game B');
    await clickButton('Pull Art Set');
    expect(container.querySelector('[data-slot-key="slot-b"]')).not.toBeNull();

    // Switch to Game A and start a deferred pull
    await clickButton('Game A');
    let resolveStalePull!: (val: {
      gameSlug: string;
      sourceSetId: string;
      manifestPath: string;
      pulledSlots: Array<{
        key: string;
        compareBeforePath: string;
        compareBeforeUrl: string;
        actualW: number;
        actualH: number;
        wantW: number;
        wantH: number;
        sha256: null;
        kind: 'required';
        custom: false;
        bytes: number;
        ext: string;
      }>;
      skippedCount: number;
    }) => void;
    vi.spyOn(TamiReskinOrchestrator.prototype, 'pull').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStalePull = resolve;
        }),
    );

    await clickButton('Pull Art Set');

    // Switch back to Game B before Game A's pull finishes
    await clickButton('Game B');
    expect(container.querySelector('[data-slot-key="slot-b"]')).not.toBeNull();
    expect(container.textContent).toContain('Resumed local manifest (1 slots)');
    expect(findButton('Pull Art Set')?.disabled).toBe(false);

    // Resolve stale Game A pull -> must not overwrite Game B's manifest or status
    await act(async () => {
      resolveStalePull({
        gameSlug: 'game-a',
        sourceSetId: 'set-1',
        manifestPath: '/memory/game-a/.tami-reskin/manifest.json',
        pulledSlots: [
          {
            key: 'slot-a',
            compareBeforePath: '/memory/game-a/.tami-reskin/originals/slot-a.png',
            compareBeforeUrl: 'https://cdn.example.com/slot-a.png',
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
        ],
        skippedCount: 0,
      });
    });
    await flushEffects();

    expect(container.querySelector('[data-slot-key="slot-b"]')).not.toBeNull();
    expect(container.querySelector('[data-slot-key="slot-a"]')).toBeNull();
    expect(container.textContent).toContain('Resumed local manifest (1 slots)');
    expect(container.textContent).not.toContain('Pulled 1 slots');
  });

  it('paginates >50 slots at 48 cards, requests thumbnails only for visible cards, and filters by Core/Custom/Search', async () => {
    saveTamiSettings({
      enabled: true,
      baseUrl: 'https://tami.demover.site',
      apiKey: 'tami_sk_pagination_test',
    });

    const sixtySlots = [
      {
        key: 'icon',
        present: true,
        bytes: TINY_PNG_BYTES.byteLength,
        actualW: 512,
        actualH: 512,
        wantW: 512,
        wantH: 512,
        sha256: null,
        kind: 'required',
        custom: false,
        previewUrl: 'https://cdn.example.com/icon.png',
      },
      ...Array.from({ length: 39 }, (_, i) => ({
        key: `core_asset_${i}`,
        present: true,
        bytes: TINY_PNG_BYTES.byteLength,
        actualW: 128,
        actualH: 128,
        wantW: 128,
        wantH: 128,
        sha256: null,
        kind: 'optional',
        custom: false,
        previewUrl: `https://cdn.example.com/core_asset_${i}.png`,
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        key: `custom_prop_${i}`,
        present: true,
        bytes: TINY_PNG_BYTES.byteLength,
        actualW: 128,
        actualH: 128,
        wantW: 128,
        wantH: 128,
        sha256: null,
        kind: 'custom',
        custom: true,
        previewUrl: `https://cdn.example.com/custom_prop_${i}.png`,
      })),
    ];

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'clawmaster', name: 'Claw Master' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-60', gameSlug: 'clawmaster', name: 'Live', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: sixtySlots,
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/asset.png',
    });

    const readSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl')
      .mockResolvedValue(TINY_PNG_DATA_URL);

    await renderPanel();
    await clickButton('Claw Master');
    await clickButton('Pull Art Set');
    await flushEffects();

    // Only 48 cards rendered initially and only 48 thumbnails requested
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(48);
    expect(readSpy).toHaveBeenCalledTimes(48);

    // Filter to Custom (20)
    await clickButton('Custom (20)');
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(20);
    expect(container.querySelector('[data-slot-key="custom_prop_0"]')).not.toBeNull();
    expect(container.querySelector('[data-slot-key="icon"]')).toBeNull();

    // Filter to Core (40)
    await clickButton('Core (40)');
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(40);
    expect(container.querySelector('[data-slot-key="icon"]')).not.toBeNull();

    // Search slots
    const searchInput = container.querySelector(
      'input[placeholder="Search slots..."]',
    ) as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(searchInput, 'core_asset_12');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(1);
    expect(container.querySelector('[data-slot-key="core_asset_12"]')).not.toBeNull();

    // Clear search, switch back to All (60), then click Show more (+12)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(searchInput, '');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();
    await clickButton('All (60)');
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(48);

    await clickButton('Show more (+12)');
    await flushEffects();
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(60);
    expect(readSpy).toHaveBeenCalledTimes(60);

    // #3: Re-pulling after Show more must synchronously cap at 48 visible slots & <=48 thumbnail requests
    readSpy.mockClear();
    await clickButton('Pull Art Set');
    await flushEffects();
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(48);
    expect(readSpy).toHaveBeenCalledTimes(48);

    // #2: Select All and Select Unfinished operate only on filteredSlots, and disable when 0 match
    await clickButton('Custom (20)');
    await clickButton('Select All');
    expect(container.textContent).toContain('Apply to Selected (20)');
    expect(container.textContent).not.toContain('Apply to Selected (60)');

    await clickButton('Core (40)');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(searchInput, 'core_asset_12');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();
    await clickButton('Select Unfinished');
    expect(container.textContent).toContain('Apply to Selected (1)');

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(searchInput, 'nonexistent_slot_xyz');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();
    const selectAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Select All'),
    ) as HTMLButtonElement | undefined;
    const selectUnfinishedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Select Unfinished'),
    ) as HTMLButtonElement | undefined;
    expect(selectAllBtn?.disabled).toBe(true);
    expect(selectUnfinishedBtn?.disabled).toBe(true);
  });

  it('caps thumbnails at 48 when switching to another >48 filter after Show more', async () => {
    saveTamiSettings({
      enabled: true,
      baseUrl: 'https://tami.demover.site',
      apiKey: 'tami_sk_filter_page_test',
    });

    const hundredSlots = [
      ...Array.from({ length: 50 }, (_, i) => ({
        key: `core_${i}`,
        present: true,
        bytes: TINY_PNG_BYTES.byteLength,
        actualW: 128,
        actualH: 128,
        wantW: 128,
        wantH: 128,
        sha256: null,
        kind: 'optional',
        custom: false,
        previewUrl: `https://cdn.example.com/core_${i}.png`,
      })),
      ...Array.from({ length: 50 }, (_, i) => ({
        key: `custom_${i}`,
        present: true,
        bytes: TINY_PNG_BYTES.byteLength,
        actualW: 128,
        actualH: 128,
        wantW: 128,
        wantH: 128,
        sha256: null,
        kind: 'custom',
        custom: true,
        previewUrl: `https://cdn.example.com/custom_${i}.png`,
      })),
    ];

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'clawmaster', name: 'Claw Master' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockResolvedValue([
      { setId: 'set-100', gameSlug: 'clawmaster', name: 'Live', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockResolvedValue({
      slots: hundredSlots,
      skippedCount: 0,
    });
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/asset.png',
    });
    const readSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl')
      .mockResolvedValue(TINY_PNG_DATA_URL);

    await renderPanel();
    await clickButton('Claw Master');
    await clickButton('Pull Art Set');
    await flushEffects();
    expect(readSpy).toHaveBeenCalledTimes(48);

    await clickButton('Show more (+48)');
    await flushEffects();
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(96);

    readSpy.mockClear();
    await clickButton('Custom (50)');
    await flushEffects();
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(48);
    // custom_0..custom_45 were already cached from Show more; only custom_46 and custom_47 are newly requested (not 48/49)
    expect(readSpy).toHaveBeenCalledTimes(2);
    expect(readSpy.mock.calls.map((c) => c[0]?.key)).toEqual([
      'custom_46',
      'custom_47',
    ]);
  });

  it('cancels an in-flight pull via Cancel button, filters Reskinned (N), and resets search/filter on game switch', async () => {
    saveTamiSettings({
      enabled: true,
      baseUrl: 'https://tami.demover.site',
      apiKey: 'tami_sk_cancel_reskinned_test',
    });

    vi.spyOn(TamiClient.prototype, 'listGames').mockResolvedValue([
      { slug: 'clawmaster', name: 'Claw Master' },
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSets').mockImplementation(async (slug) => [
      { setId: `set-${slug}`, gameSlug: slug, name: 'Live', status: 'active' },
    ]);
    vi.spyOn(TamiClient.prototype, 'listArtSlotsWithReport').mockImplementation(async (setId) => ({
      slots: [
        {
          key: setId === 'set-clawmaster' ? 'claw_arm' : 'hero_sword',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 128,
          actualH: 128,
          wantW: 128,
          wantH: 128,
          sha256: null,
          kind: 'required',
          custom: false,
          previewUrl: `https://cdn.example.com/${setId}_1.png`,
        },
        {
          key: setId === 'set-clawmaster' ? 'claw_bg' : 'hero_shield',
          present: true,
          bytes: TINY_PNG_BYTES.byteLength,
          actualW: 128,
          actualH: 128,
          wantW: 128,
          wantH: 128,
          sha256: null,
          kind: 'custom',
          custom: true,
          previewUrl: `https://cdn.example.com/${setId}_2.png`,
        },
      ],
      skippedCount: 0,
    }));
    vi.spyOn(TamiClient.prototype, 'downloadPublicAsset').mockResolvedValue({
      bytes: TINY_PNG_BYTES,
      contentType: 'image/png',
      byteLength: TINY_PNG_BYTES.byteLength,
      url: 'https://cdn.example.com/asset.png',
    });
    vi.spyOn(TamiReskinOrchestrator.prototype, 'readSlotDataUrl').mockResolvedValue(
      TINY_PNG_DATA_URL,
    );

    // 1. Cancel in-flight pull
    let capturedSignal: AbortSignal | undefined;
    const pullSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'pull')
      .mockImplementationOnce(async (opts) => {
        capturedSignal = opts.signal;
        return await new Promise((_, reject) => {
          opts.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('Tami pull cancelled');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      });

    await renderPanel();
    await clickButton('Claw Master');
    await act(async () => {
      const pullBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Pull Art Set'),
      );
      pullBtn?.click();
      await Promise.resolve();
    });

    await clickButton('Cancel');
    await flushEffects();
    expect(capturedSignal?.aborted).toBe(true);
    expect(container.textContent).toContain('Pull cancelled.');
    expect(
      Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Cancel'),
      ),
    ).toBeUndefined();
    pullSpy.mockRestore();

    // 2. Reskinned (1) filter pill
    const loadManifestSpy = vi
      .spyOn(TamiReskinOrchestrator.prototype, 'loadManifest')
      .mockImplementation(async function (this: TamiReskinOrchestrator) {
        return {
          version: 1,
          gameSlug: 'clawmaster',
          sourceSetId: 'set-clawmaster',
          pulledAt: Date.now(),
          slots: {
            claw_arm: {
              key: 'claw_arm',
              compareBeforePath: '/ws/.tami-reskin/originals/set-clawmaster/claw_arm.png',
              compareBeforeUrl: 'https://cdn.example.com/claw_arm.png',
              actualW: 128,
              actualH: 128,
              wantW: 128,
              wantH: 128,
              sha256: null,
              kind: 'required',
              custom: false,
              bytes: TINY_PNG_BYTES.byteLength,
              ext: 'png',
              reskinnedPath: '/ws/.tami-reskin/reskinned/claw_arm.png',
              qaPassed: true,
            },
            claw_bg: {
              key: 'claw_bg',
              compareBeforePath: '/ws/.tami-reskin/originals/set-clawmaster/claw_bg.png',
              compareBeforeUrl: 'https://cdn.example.com/claw_bg.png',
              actualW: 128,
              actualH: 128,
              wantW: 128,
              wantH: 128,
              sha256: null,
              kind: 'custom',
              custom: true,
              bytes: TINY_PNG_BYTES.byteLength,
              ext: 'png',
            },
          },
        };
      });

    await clickButton('Claw Master');
    await flushEffects();
    await clickButton('Reskinned (1)');
    expect(container.querySelectorAll('[data-slot-key]')).toHaveLength(1);
    expect(container.querySelector('[data-slot-key="claw_arm"]')).not.toBeNull();
    expect(container.querySelector('[data-slot-key="claw_bg"]')).toBeNull();

    // 3. Search + filter reset when switching games
    const searchInput = container.querySelector(
      'input[placeholder="Search slots..."]',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(searchInput, 'claw_arm');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushEffects();

    loadManifestSpy.mockRestore();
    await clickButton('Hero Clash');
    await flushEffects();
    await clickButton('Pull Art Set');
    await flushEffects();
    const updatedSearchInput = container.querySelector(
      'input[placeholder="Search slots..."]',
    ) as HTMLInputElement;
    expect(updatedSearchInput.value).toBe('');
    const allPill = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.startsWith('All ('),
    );
    expect(allPill?.getAttribute('aria-pressed')).toBe('true');
  });
});
