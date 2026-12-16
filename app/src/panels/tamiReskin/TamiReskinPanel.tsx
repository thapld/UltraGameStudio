import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FolderOpen,
  ImagePlus,
  Loader2,
  Palette,
  Play,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  UploadCloud,
  Wand2,
  X,
} from 'lucide-react';
import ImageComparePane from '@/components/ai/ImageComparePane';
import { cn } from '@/lib/cn';
import { pickFile, pickFolder } from '@/lib/folderPicker';
import type { Locale } from '@/lib/i18n';
import {
  loadImageGenerationSettings,
  type ImageGenerationSettings,
  type ImageProviderId,
} from '@/lib/imageGeneration';
import {
  estimateReskinCost,
  type ReskinCostEstimate,
} from '@/lib/reskinCostGuard';
import {
  TamiClient,
  type TamiArtSet,
  type TamiGame,
} from '@/lib/tamiClient';
import {
  createTauriReskinFs,
  resolveDefaultTamiReskinDir,
} from '@/lib/tamiReskinDesktopFs';
import {
  TamiReskinOrchestrator,
  createMemoryReskinFs,
  type PublishReskinResult,
  type ReskinFsAdapter,
  type TamiManifestSlot,
  type TamiReskinManifest,
  type TamiReskinProgressEvent,
} from '@/lib/tamiReskinOrchestrator';
import { loadTamiSettings, tamiSettingsReady, type TamiSettings } from '@/lib/tamiSettings';
import { isTauri, readLocalFileForUpload } from '@/lib/tauri';
import { resolveVisionModelRoute } from '@/lib/visionModel';
import TamiCostGuardModal from './TamiCostGuardModal';
import TamiPublishModal from './TamiPublishModal';
import TamiSlotGrid from './TamiSlotGrid';
import {
  MAX_STYLE_REFS,
  STYLE_PRESETS,
  fileToDataUrl,
  getSlotDimensions,
  isSlotUnfinished,
  localUploadToDataUrl,
  resolvePanelImageProviders,
  safeErrorMessage,
  type SlotRunState,
} from './tamiReskinHelpers';
import { tr, type TamiReskinI18nKey } from './tamiReskinI18n';

export type TamiQuickSettingsTab = 'tami' | 'imageGeneration' | 'visionModel';

export interface TamiReskinPanelProps {
  locale: Locale;
  onClose: () => void;
  onOpenSettings?: (tab?: TamiQuickSettingsTab) => void;
  settingsVersion?: number;
}

interface CompareTarget {
  slotKey: string;
  beforeSrc: string;
  afterSrc: string;
  beforeDimensions: { width: number; height: number } | null;
  afterDimensions: { width: number; height: number } | null;
}

const PHASE_LABEL_KEY: Record<TamiReskinProgressEvent['phase'], TamiReskinI18nKey> = {
  queued: 'slotStatusQueued',
  generating: 'slotStatusGenerating',
  verifying: 'slotStatusVerifying',
  retrying: 'slotStatusRetrying',
  done: 'slotStatusQaPass',
  failed: 'slotStatusFailed',
  cancelled: 'slotStatusCancelled',
};

export default function TamiReskinPanel({
  locale,
  onClose,
  onOpenSettings,
  settingsVersion = 0,
}: TamiReskinPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const memoryFsMapRef = useRef<Map<string, ReskinFsAdapter>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const thumbInFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const gamesReqSeqRef = useRef(0);
  const hydrateReqSeqRef = useRef(0);
  const activeGameSlugRef = useRef('');
  const providerIdRef = useRef<ImageProviderId>('flow-router');

  useEffect(() => {
    mountedRef.current = true;
    panelRef.current?.focus();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  const [tamiSettings, setTamiSettings] = useState<TamiSettings>(() =>
    loadTamiSettings(),
  );
  const [imageSettings, setImageSettings] = useState<ImageGenerationSettings>(() =>
    loadImageGenerationSettings(),
  );
  const [visionRoute, setVisionRoute] = useState(() => resolveVisionModelRoute());

  const tamiReady = tamiSettingsReady(tamiSettings);
  const {
    providers: readyProviders,
    defaultProviderId,
    defaultModel,
  } = useMemo(
    () => resolvePanelImageProviders(imageSettings, locale),
    [imageSettings, locale],
  );

  const [providerId, setProviderId] = useState<ImageProviderId>(defaultProviderId);
  const [model, setModel] = useState<string>(defaultModel);
  providerIdRef.current = providerId;

  const extraSecrets = useMemo(
    () => [
      tamiSettings.apiKey,
      ...Object.values(imageSettings.providerKeys ?? {}),
    ],
    [tamiSettings.apiKey, imageSettings.providerKeys],
  );

  const prevSettingsReloadRef = useRef({ settingsVersion, locale });

  useEffect(() => {
    if (
      prevSettingsReloadRef.current.settingsVersion === settingsVersion &&
      prevSettingsReloadRef.current.locale === locale
    ) {
      return;
    }
    prevSettingsReloadRef.current = { settingsVersion, locale };
    const nextTami = loadTamiSettings();
    const nextImage = loadImageGenerationSettings();
    const nextVision = resolveVisionModelRoute();
    setTamiSettings(nextTami);
    setImageSettings(nextImage);
    setVisionRoute(nextVision);
    const resolved = resolvePanelImageProviders(nextImage, locale);
    const currentProviderId = providerIdRef.current;
    const nextProviderId = resolved.providers.some((p) => p.id === currentProviderId)
      ? currentProviderId
      : resolved.defaultProviderId;
    const providerChanged = nextProviderId !== currentProviderId;
    providerIdRef.current = nextProviderId;
    setProviderId(nextProviderId);
    const nextProviderOption = resolved.providers.find(
      (p) => p.id === nextProviderId,
    );
    const nextDefaultModel =
      nextProviderOption?.defaultModel ?? resolved.defaultModel;
    setModel((prev) => {
      if (providerChanged || !prev) {
        return nextDefaultModel;
      }
      if (
        nextProviderOption &&
        nextProviderOption.models.length > 0 &&
        !nextProviderOption.models.includes(prev)
      ) {
        return nextDefaultModel;
      }
      return prev;
    });
  }, [settingsVersion, locale]);

  // Master column: games & art sets
  const [games, setGames] = useState<TamiGame[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);
  const [gameQuery, setGameQuery] = useState('');
  const [selectedGameSlug, setSelectedGameSlug] = useState<string>('');
  activeGameSlugRef.current = selectedGameSlug;
  const [artSets, setArtSets] = useState<TamiArtSet[]>([]);
  const [loadingArtSets, setLoadingArtSets] = useState(false);
  const [selectedSetId, setSelectedSetId] = useState<string>('');

  // Storage folder state
  const customFoldersRef = useRef<Record<string, string>>({});
  const [workspaceDir, setWorkspaceDir] = useState<string>('');
  const [usingMemoryFs, setUsingMemoryFs] = useState<boolean>(() => !isTauri());

  // Manifest & slots state
  const [manifest, setManifest] = useState<TamiReskinManifest | null>(null);
  const [skippedCount, setSkippedCount] = useState<number>(0);
  const [selectedSlotKeys, setSelectedSlotKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [thumbnails, setThumbnails] = useState<
    Record<string, { before?: string; after?: string }>
  >({});
  const [thumbGeneration, setThumbGeneration] = useState<number>(0);
  const [slotRunStates, setSlotRunStates] = useState<Record<string, SlotRunState>>(
    {},
  );

  // Style & generation bar state
  const [stylePrompt, setStylePrompt] = useState('');
  const [styleRefs, setStyleRefs] = useState<string[]>([]);
  const [stylePrefix, setStylePrefix] = useState('');
  const [verifyEnabled, setVerifyEnabled] = useState<boolean>(
    () => imageSettings.verifyEnabled,
  );
  const [verifyMaxRetries, setVerifyMaxRetries] = useState<number>(() =>
    Math.min(2, Math.max(0, imageSettings.verifyMaxRetries ?? 1)),
  );

  // Operational state
  const [pulling, setPulling] = useState(false);
  const [pullProgress, setPullProgress] = useState<{
    completed: number;
    total: number;
    slotKey: string;
  } | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<TamiReskinProgressEvent | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Modals & Compare
  const [compareTarget, setCompareTarget] = useState<CompareTarget | null>(null);
  const [costGuardOpen, setCostGuardOpen] = useState(false);
  const [costEstimate, setCostEstimate] = useState<ReskinCostEstimate | null>(null);
  const [pendingBatchKeys, setPendingBatchKeys] = useState<string[]>([]);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<PublishReskinResult | null>(
    null,
  );
  const [publishError, setPublishError] = useState<string | null>(null);

  const client = useMemo(
    () =>
      new TamiClient({
        apiKey: tamiSettings.apiKey,
        baseUrl: tamiSettings.baseUrl,
      }),
    [tamiSettings.apiKey, tamiSettings.baseUrl],
  );

  const getFsAdapter = useCallback(
    (slug: string, dir: string): { fs: ReskinFsAdapter; memoryOnly: boolean } => {
      if (isTauri() && dir) {
        return { fs: createTauriReskinFs(dir), memoryOnly: false };
      }
      const key = `${slug}::${dir || 'memory'}`;
      let mem = memoryFsMapRef.current.get(key);
      if (!mem) {
        mem = createMemoryReskinFs();
        memoryFsMapRef.current.set(key, mem);
      }
      return { fs: mem, memoryOnly: true };
    },
    [],
  );

  const orchestrator = useMemo(() => {
    const slug = selectedGameSlug || 'default';
    const effectiveDir = workspaceDir || `/memory/${slug}`;
    const { fs } = getFsAdapter(slug, workspaceDir);
    return new TamiReskinOrchestrator({
      client,
      fs,
      workspaceDir: effectiveDir,
      imageSettings,
    });
  }, [client, getFsAdapter, imageSettings, selectedGameSlug, workspaceDir]);

  const slots = useMemo(
    () => (manifest ? Object.values(manifest.slots) : []),
    [manifest],
  );
  const reskinnedCount = useMemo(
    () => slots.filter((s) => Boolean(s.reskinnedPath)).length,
    [slots],
  );

  const filteredGames = useMemo(() => {
    const q = gameQuery.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.name.toLowerCase().includes(q) || g.slug.toLowerCase().includes(q),
    );
  }, [games, gameQuery]);

  // Escape key handling: close top-most modal -> compare -> panel (scoped to panelRef)
  useEffect(() => {
    const node = panelRef.current;
    if (!node) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (costGuardOpen) {
        event.preventDefault();
        setCostGuardOpen(false);
        return;
      }
      if (publishOpen) {
        event.preventDefault();
        if (!publishing) setPublishOpen(false);
        return;
      }
      if (compareTarget) {
        event.preventDefault();
        setCompareTarget(null);
        return;
      }
      if (!running && !pulling && !extracting) {
        onClose();
      }
    };
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, [
    costGuardOpen,
    publishOpen,
    publishing,
    compareTarget,
    running,
    pulling,
    extracting,
    onClose,
  ]);

  const hydrateForGame = useCallback(
    async (slug: string, dirOverride?: string) => {
      if (!slug) return;
      const reqId = ++hydrateReqSeqRef.current;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      setPulling(false);
      setPullProgress(null);
      setLoadingArtSets(true);
      setErrorMessage(null);
      setStatusNotice(null);
      setCompareTarget(null);
      setManifest(null);
      setSkippedCount(0);
      setThumbnails({});
      setThumbGeneration((g) => g + 1);
      thumbInFlightRef.current.clear();
      setSlotRunStates({});
      setSelectedSlotKeys(new Set());

      try {
        const [sets, resolvedDefault] = await Promise.all([
          client.listArtSets(slug),
          dirOverride !== undefined
            ? Promise.resolve(dirOverride)
            : customFoldersRef.current[slug]
              ? Promise.resolve(customFoldersRef.current[slug])
              : isTauri()
                ? resolveDefaultTamiReskinDir(slug)
                : Promise.resolve(null),
        ]);
        if (!mountedRef.current || hydrateReqSeqRef.current !== reqId) return;

        setArtSets(sets);
        const activeSet = sets.find((s) => s.status === 'active') ?? sets[0];
        setSelectedSetId(activeSet?.setId ?? '');

        const dir = resolvedDefault ?? '';
        setWorkspaceDir(dir);
        const { fs, memoryOnly } = getFsAdapter(slug, dir);
        setUsingMemoryFs(memoryOnly);

        const tempOrch = new TamiReskinOrchestrator({
          client,
          fs,
          workspaceDir: dir || `/memory/${slug}`,
          imageSettings,
        });
        const existing = await tempOrch.loadManifest();
        if (!mountedRef.current || hydrateReqSeqRef.current !== reqId) return;

        if (existing && existing.gameSlug === slug) {
          setManifest(existing);
          setSkippedCount(0);
          if (existing.sourceSetId) {
            setSelectedSetId(existing.sourceSetId);
          }
          setStatusNotice(
            tr(locale, 'resumedManifest', {
              count: Object.keys(existing.slots).length,
            }),
          );
        } else {
          setManifest(null);
          setSkippedCount(0);
        }
      } catch (err) {
        if (!mountedRef.current || hydrateReqSeqRef.current !== reqId) return;
        setErrorMessage(safeErrorMessage(err, extraSecrets));
      } finally {
        if (mountedRef.current && hydrateReqSeqRef.current === reqId) {
          setLoadingArtSets(false);
        }
      }
    },
    [
      client,
      extraSecrets,
      getFsAdapter,
      imageSettings,
      locale,
    ],
  );

  const loadGames = useCallback(async () => {
    if (!tamiSettingsReady(tamiSettings)) return;
    const reqId = ++gamesReqSeqRef.current;
    setLoadingGames(true);
    setErrorMessage(null);
    try {
      const list = await client.listGames();
      if (!mountedRef.current || gamesReqSeqRef.current !== reqId) return;
      setGames(list);
      if (
        !activeGameSlugRef.current &&
        tamiSettings.defaultGameSlug &&
        list.some((g) => g.slug === tamiSettings.defaultGameSlug)
      ) {
        activeGameSlugRef.current = tamiSettings.defaultGameSlug;
        setSelectedGameSlug(tamiSettings.defaultGameSlug);
        void hydrateForGame(tamiSettings.defaultGameSlug);
      }
    } catch (err) {
      if (!mountedRef.current || gamesReqSeqRef.current !== reqId) return;
      setErrorMessage(safeErrorMessage(err, extraSecrets));
    } finally {
      if (mountedRef.current && gamesReqSeqRef.current === reqId) {
        setLoadingGames(false);
      }
    }
  }, [client, extraSecrets, hydrateForGame, tamiSettings]);

  useEffect(() => {
    if (tamiReady) {
      void loadGames();
    }
  }, [tamiReady, loadGames]);

  const handleSelectGame = (slug: string) => {
    activeGameSlugRef.current = slug;
    setSelectedGameSlug(slug);
    void hydrateForGame(slug);
  };

  const handleChangeFolder = async () => {
    const picked = await pickFolder();
    if (!mountedRef.current || !picked) return;
    if (selectedGameSlug) {
      customFoldersRef.current[selectedGameSlug] = picked;
      await hydrateForGame(selectedGameSlug, picked);
    } else {
      setWorkspaceDir(picked);
      setUsingMemoryFs(!isTauri());
    }
  };

  const handlePull = async () => {
    if (!selectedGameSlug) return;
    let currentToken = ++hydrateReqSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current?.abort();
    activeAbortRef.current = controller;
    let pullSettled = false;
    setPulling(true);
    setPullProgress(null);
    setErrorMessage(null);
    setStatusNotice(null);
    setCompareTarget(null);
    try {
      const result = await orchestrator.pull({
        gameSlug: selectedGameSlug,
        setId: selectedSetId || undefined,
        signal: controller.signal,
        onProgress: (ev) => {
          if (
            pullSettled ||
            controller.signal.aborted ||
            !mountedRef.current ||
            hydrateReqSeqRef.current !== currentToken
          ) {
            return;
          }
          setPullProgress(ev);
          setStatusNotice(
            tr(locale, 'pullProgressText', {
              completed: ev.completed,
              total: ev.total,
              slot: ev.slotKey,
            }),
          );
        },
      });
      pullSettled = true;
      if (!mountedRef.current || hydrateReqSeqRef.current !== currentToken) {
        return;
      }
      const updated = await orchestrator.loadManifest();
      if (!mountedRef.current || hydrateReqSeqRef.current !== currentToken) {
        return;
      }
      // Reset thumbnail caches only after pull + manifest commit so mounted
      // pre-pull slots do not re-fetch stale disk artwork mid-pull (#13).
      currentToken = ++hydrateReqSeqRef.current;
      thumbInFlightRef.current.clear();
      setThumbnails({});
      setThumbGeneration((g) => g + 1);
      setManifest(updated);
      setSkippedCount(result.skippedCount);
      setSelectedSlotKeys(new Set());
      setSlotRunStates({});
      setStatusNotice(
        tr(locale, 'pulledSummary', {
          pulled: result.pulledSlots.length,
          skipped: result.skippedCount,
        }),
      );
    } catch (err) {
      pullSettled = true;
      const wasAborted =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      controller.abort();
      if (!mountedRef.current || hydrateReqSeqRef.current !== currentToken) {
        return;
      }
      if (wasAborted) {
        setStatusNotice(tr(locale, 'pullCancelled'));
      } else {
        setErrorMessage(safeErrorMessage(err, extraSecrets));
      }
    } finally {
      pullSettled = true;
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (mountedRef.current && hydrateReqSeqRef.current === currentToken) {
        setPulling(false);
        setPullProgress(null);
      }
    }
  };

  const handleCancelPull = () => {
    activeAbortRef.current?.abort();
  };

  const handleRequestThumbnail = useCallback(
    async (slot: TamiManifestSlot) => {
      const key = slot.key;
      const hydrateToken = hydrateReqSeqRef.current;
      const inFlightKey = `${hydrateToken}:${key}`;
      if (thumbInFlightRef.current.has(inFlightKey)) return;
      thumbInFlightRef.current.add(inFlightKey);
      try {
        const [before, after] = await Promise.all([
          slot.compareBeforePath
            ? orchestrator.readSlotDataUrl(slot, 'before')
            : Promise.resolve(null),
          slot.reskinnedPath
            ? orchestrator.readSlotDataUrl(slot, 'after')
            : Promise.resolve(null),
        ]);
        if (!mountedRef.current || hydrateReqSeqRef.current !== hydrateToken) {
          return;
        }
        if (before || after) {
          setThumbnails((prev) => ({
            ...prev,
            [key]: {
              before: before ?? prev[key]?.before,
              after: after ?? prev[key]?.after,
            },
          }));
        }
      } finally {
        thumbInFlightRef.current.delete(inFlightKey);
      }
    },
    [orchestrator],
  );

  const handleAddStyleRef = async () => {
    if (styleRefs.length >= MAX_STYLE_REFS) return;
    if (isTauri()) {
      try {
        const path = await pickFile();
        if (!path || !mountedRef.current) return;
        const payload = await readLocalFileForUpload(path);
        if (!mountedRef.current) return;
        const dataUrl = localUploadToDataUrl(payload);
        setStyleRefs((prev) => [...prev, dataUrl].slice(0, MAX_STYLE_REFS));
      } catch (err) {
        if (!mountedRef.current) return;
        setErrorMessage(safeErrorMessage(err, extraSecrets));
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      const remaining = MAX_STYLE_REFS - styleRefs.length;
      const urls = await Promise.all(
        files.slice(0, remaining).map((file) => fileToDataUrl(file)),
      );
      if (!mountedRef.current) return;
      setStyleRefs((prev) => [...prev, ...urls].slice(0, MAX_STYLE_REFS));
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(safeErrorMessage(err, extraSecrets));
    }
  };

  const handleExtractStyle = async () => {
    setExtracting(true);
    setErrorMessage(null);
    try {
      const result = await orchestrator.extractStyle({
        gameSlug: selectedGameSlug || undefined,
        sources: styleRefs.length > 0 ? styleRefs : undefined,
      });
      if (!mountedRef.current) return;
      setStylePrefix(result.stylePromptPrefix || result.styleSummary);
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(safeErrorMessage(err, extraSecrets));
    } finally {
      if (mountedRef.current) {
        setExtracting(false);
      }
    }
  };

  const openCompareForSlot = useCallback(
    async (
      slot: TamiManifestSlot,
      inlineBefore?: string,
      inlineAfter?: string,
    ) => {
      const beforeSrc =
        inlineBefore ??
        thumbnails[slot.key]?.before ??
        (await orchestrator.readSlotDataUrl(slot, 'before')) ??
        slot.compareBeforeUrl;
      const afterSrc =
        inlineAfter ??
        thumbnails[slot.key]?.after ??
        (await orchestrator.readSlotDataUrl(slot, 'after')) ??
        '';
      if (!mountedRef.current || !beforeSrc || !afterSrc) return;
      const dims = getSlotDimensions(slot);
      setCompareTarget({
        slotKey: slot.key,
        beforeSrc,
        afterSrc,
        beforeDimensions: dims,
        afterDimensions: dims,
      });
    },
    [orchestrator, thumbnails],
  );

  const handlePilotSlot = async (slotKey: string) => {
    if (!manifest || !slotKey) return;
    setRunning(true);
    setCancelling(false);
    setErrorMessage(null);
    setStatusNotice(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await orchestrator.pilot({
        gameSlug: selectedGameSlug || undefined,
        slotKey,
        prompt: stylePrompt,
        stylePromptPrefix: stylePrefix || undefined,
        providerId,
        model: model || undefined,
        verifyEnabled: verifyEnabled && Boolean(visionRoute),
        referenceImageDataUrls: styleRefs,
        signal: controller.signal,
        onProgress: (ev) => {
          if (!mountedRef.current) return;
          setProgress(ev);
          setSlotRunStates((prev) => ({
            ...prev,
            [ev.slotKey]: {
              phase: ev.phase,
              attempt: ev.attempt,
              maxAttempts: ev.maxAttempts,
              error: ev.error,
            },
          }));
        },
      });
      if (!mountedRef.current) return;
      const updated = await orchestrator.loadManifest();
      if (!mountedRef.current) return;
      setManifest(updated);
      if (result.beforeDataUrl || result.afterDataUrl) {
        setThumbnails((prev) => ({
          ...prev,
          [slotKey]: {
            before: result.beforeDataUrl ?? prev[slotKey]?.before,
            after: result.afterDataUrl ?? prev[slotKey]?.after,
          },
        }));
      }
      const updatedSlot = updated?.slots[slotKey] ?? manifest.slots[slotKey];
      if (updatedSlot) {
        await openCompareForSlot(
          updatedSlot,
          result.beforeDataUrl,
          result.afterDataUrl,
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(safeErrorMessage(err, extraSecrets));
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        setRunning(false);
        setCancelling(false);
        setProgress(null);
      }
    }
  };

  const defaultPilotSlotKey = useMemo(() => {
    if (selectedSlotKeys.size > 0) {
      return Array.from(selectedSlotKeys)[0];
    }
    if (manifest?.slots.icon) return 'icon';
    return slots[0]?.key ?? '';
  }, [selectedSlotKeys, manifest, slots]);

  const handleOpenBatchCostGuard = () => {
    if (slots.length === 0) return;
    const targetKeys =
      selectedSlotKeys.size > 0
        ? Array.from(selectedSlotKeys)
        : slots.map((s) => s.key);
    if (targetKeys.length === 1) {
      void handlePilotSlot(targetKeys[0]);
      return;
    }
    const effectiveVerify = verifyEnabled && Boolean(visionRoute);
    const est = estimateReskinCost({
      slotCount: targetKeys.length,
      verifyEnabled: effectiveVerify,
      verifyMaxRetries: effectiveVerify ? verifyMaxRetries : 0,
      provider: providerId,
      model: model || 'default',
    });
    setPendingBatchKeys(targetKeys);
    setCostEstimate(est);
    setCostGuardOpen(true);
  };

  const handleConfirmBatch = async () => {
    setCostGuardOpen(false);
    const targetKeys = pendingBatchKeys;
    if (targetKeys.length === 0) return;

    setRunning(true);
    setCancelling(false);
    setErrorMessage(null);
    setStatusNotice(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const effectiveVerify = verifyEnabled && Boolean(visionRoute);
      const result = await orchestrator.batch({
        gameSlug: selectedGameSlug || undefined,
        slotKeys: targetKeys,
        prompt: stylePrompt,
        stylePromptPrefix: stylePrefix || undefined,
        providerId,
        model: model || undefined,
        verifyEnabled: effectiveVerify,
        verifyMaxRetries: effectiveVerify ? verifyMaxRetries : 0,
        confirmed: true,
        continueOnError: true,
        referenceImageDataUrls: styleRefs,
        signal: controller.signal,
        onProgress: (ev) => {
          if (!mountedRef.current) return;
          setProgress(ev);
          setSlotRunStates((prev) => ({
            ...prev,
            [ev.slotKey]: {
              phase: ev.phase,
              attempt: ev.attempt,
              maxAttempts: ev.maxAttempts,
              error: ev.error,
            },
          }));
        },
      });

      if (!mountedRef.current) return;
      const updated = await orchestrator.loadManifest();
      if (!mountedRef.current) return;
      setManifest(updated);

      for (const item of result.items) {
        if (item.beforeDataUrl || item.afterDataUrl) {
          setThumbnails((prev) => ({
            ...prev,
            [item.slotKey]: {
              before: item.beforeDataUrl ?? prev[item.slotKey]?.before,
              after: item.afterDataUrl ?? prev[item.slotKey]?.after,
            },
          }));
        }
      }

      if (result.cancelled) {
        setStatusNotice(tr(locale, 'batchCancelled'));
      } else {
        setStatusNotice(
          tr(locale, 'batchCompleted', {
            done: result.items.length,
            failed: result.failedSlots?.length ?? 0,
          }),
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMessage(safeErrorMessage(err, extraSecrets));
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        setRunning(false);
        setCancelling(false);
        setProgress(null);
      }
    }
  };

  const handleCancelRun = () => {
    if (!abortRef.current) return;
    setCancelling(true);
    abortRef.current.abort();
  };

  const handleOpenPublish = () => {
    setPublishResult(null);
    setPublishError(null);
    setPublishOpen(true);
  };

  const handleConfirmPublish = async (draftName: string) => {
    setPublishing(true);
    setPublishError(null);
    try {
      const result = await orchestrator.publish({
        gameSlug: selectedGameSlug || undefined,
        draftName: draftName || undefined,
        sourceSetId: selectedSetId || undefined,
      });
      if (!mountedRef.current) return;
      setPublishResult(result);
    } catch (err) {
      if (!mountedRef.current) return;
      setPublishError(safeErrorMessage(err, extraSecrets));
    } finally {
      if (mountedRef.current) {
        setPublishing(false);
      }
    }
  };

  const canGenerate =
    tamiReady && slots.length > 0 && readyProviders.length > 0 && !pulling;

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="tami-reskin-title"
      data-testid="tami-reskin-panel"
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg outline-none"
    >
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label={tr(locale, 'backToChat')}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-panel-2 px-2 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg"
          >
            <ArrowLeft size={14} />
            <span>{tr(locale, 'backToChat')}</span>
          </button>
          <Palette size={17} className="text-accent" />
          <h2 id="tami-reskin-title" className="text-sm font-semibold text-fg">
            {tr(locale, 'panelTitle')}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'max-w-xs truncate rounded border px-2 py-1 font-mono text-[11px]',
              usingMemoryFs
                ? 'border-border bg-panel-2 text-fg-faint'
                : 'border-border bg-panel text-fg-dim',
            )}
            title={usingMemoryFs ? tr(locale, 'memoryModeBadge') : workspaceDir}
          >
            {usingMemoryFs
              ? tr(locale, 'memoryModeBadge')
              : tr(locale, 'folderLabel', { path: workspaceDir || '—' })}
          </span>

          <button
            type="button"
            onClick={() => void handleChangeFolder()}
            disabled={running || pulling}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2.5 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FolderOpen size={13} />
            <span>{tr(locale, 'changeFolder')}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings?.('tami')}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2.5 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg"
          >
            <Settings size={13} />
            <span>{tr(locale, 'tamiSettings')}</span>
          </button>
        </div>
      </header>

      {/* Body */}
      {!tamiReady ? (
        <div
          className="flex flex-1 flex-col items-center justify-center p-8 text-center"
          data-testid="tami-empty-state"
        >
          <div className="max-w-md space-y-4 rounded-xl border border-border bg-panel p-6">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-panel-2 text-accent">
              <Palette size={22} />
            </div>
            <h3 className="text-base font-semibold text-fg">
              {tr(locale, 'emptyTitle')}
            </h3>
            <p className="text-xs leading-relaxed text-fg-dim">
              {tr(locale, 'emptyDescription')}
            </p>
            <button
              type="button"
              onClick={() => onOpenSettings?.('tami')}
              className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-medium text-bg hover:opacity-90"
            >
              <Settings size={14} />
              <span>{tr(locale, 'openTamiSettings')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left Column: Master (Games & Art Sets) */}
          <aside className="flex w-full shrink-0 flex-col border-b border-border-soft bg-panel md:w-72 md:border-b-0 md:border-r">
            {/* Games */}
            <div className="flex min-h-0 flex-1 flex-col border-b border-border-soft p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-fg-dim">
                  {tr(locale, 'gamesHeader')}
                </span>
                <button
                  type="button"
                  onClick={() => void loadGames()}
                  disabled={loadingGames}
                  aria-label={tr(locale, 'refreshGames')}
                  title={tr(locale, 'refreshGames')}
                  className="rounded p-1 text-fg-dim hover:bg-panel-2 hover:text-fg disabled:opacity-50"
                >
                  <RefreshCw
                    size={13}
                    className={loadingGames ? 'animate-spin' : ''}
                  />
                </button>
              </div>

              <div className="relative mb-2">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-faint"
                />
                <input
                  type="text"
                  value={gameQuery}
                  onChange={(e) => setGameQuery(e.target.value)}
                  placeholder={tr(locale, 'searchGamesPlaceholder')}
                  className="w-full rounded-md border border-border bg-bg py-1.5 pl-8 pr-2.5 text-xs text-fg outline-none focus:border-accent placeholder:text-fg-faint"
                />
              </div>

              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                {loadingGames && games.length === 0 ? (
                  <p className="px-2 py-3 text-xs text-fg-faint">
                    {tr(locale, 'loadingGames')}
                  </p>
                ) : filteredGames.length === 0 ? (
                  <p className="px-2 py-3 text-xs text-fg-faint">
                    {tr(locale, 'noGamesFound')}
                  </p>
                ) : (
                  filteredGames.map((game) => {
                    const active = game.slug === selectedGameSlug;
                    return (
                      <button
                        key={game.slug}
                        type="button"
                        onClick={() => handleSelectGame(game.slug)}
                        className={cn(
                          'flex w-full flex-col rounded-md border px-2.5 py-2 text-left transition-colors',
                          active
                            ? 'border-accent bg-panel-2'
                            : 'border-transparent hover:bg-panel-2',
                        )}
                      >
                        <span className="truncate text-xs font-medium text-fg">
                          {game.name}
                        </span>
                        <span className="truncate font-mono text-[11px] text-fg-faint">
                          {game.slug}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Art Sets */}
            <div className="flex flex-col gap-2 p-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-fg-dim">
                {tr(locale, 'artSetsHeader')}
              </span>

              {!selectedGameSlug ? (
                <p className="text-xs text-fg-faint">
                  {tr(locale, 'selectGameHint')}
                </p>
              ) : loadingArtSets ? (
                <p className="text-xs text-fg-faint">
                  {tr(locale, 'loadingArtSets')}
                </p>
              ) : artSets.length === 0 ? (
                <p className="text-xs text-fg-faint">
                  {tr(locale, 'noArtSetsFound')}
                </p>
              ) : (
                <div className="max-h-44 space-y-1 overflow-y-auto">
                  {artSets.map((set) => {
                    const selected = set.setId === selectedSetId;
                    const isActive = set.status === 'active';
                    return (
                      <label
                        key={set.setId}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs',
                          selected
                            ? 'border-accent bg-panel-2'
                            : 'border-border-soft hover:bg-panel-2',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="radio"
                            name="tami-art-set"
                            checked={selected}
                            onChange={() => setSelectedSetId(set.setId)}
                            className="accent-accent"
                          />
                          <span className="truncate text-fg">
                            {set.name || set.setId}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                            isActive
                              ? 'bg-status-success/15 text-status-success'
                              : 'bg-bg-alt text-fg-dim',
                          )}
                        >
                          {tr(locale, isActive ? 'statusActive' : 'statusDraft')}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="mt-1 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handlePull()}
                  disabled={!selectedGameSlug || !selectedSetId || pulling || running}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-2 text-xs font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {pulling && <Loader2 size={13} className="animate-spin" />}
                  <span className="truncate">
                    {pulling && pullProgress
                      ? tr(locale, 'pullProgressText', {
                          completed: pullProgress.completed,
                          total: pullProgress.total,
                          slot: pullProgress.slotKey,
                        })
                      : tr(locale, pulling ? 'pullingArtSet' : 'pullArtSet')}
                  </span>
                </button>
                {pulling && (
                  <button
                    type="button"
                    onClick={handleCancelPull}
                    className="inline-flex shrink-0 items-center justify-center rounded-md border border-status-error/40 bg-status-error/10 px-2.5 py-2 text-xs font-medium text-status-error hover:bg-status-error/20"
                  >
                    {tr(locale, 'cancel')}
                  </button>
                )}
              </div>
            </div>
          </aside>

          {/* Right Column: Detail */}
          <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {/* Banners */}
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start justify-between gap-2 rounded-lg border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle size={15} className="mt-0.5 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {statusNotice && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-panel px-3 py-2 text-xs text-fg">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0 text-status-success" />
                  <span>{statusNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  className="shrink-0 text-fg-faint hover:text-fg"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Style & Generation Bar */}
            <section className="space-y-3 rounded-xl border border-border bg-panel p-3.5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="tami-style-prompt"
                    className="text-xs font-semibold text-fg"
                  >
                    {tr(locale, 'stylePromptLabel')}
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-fg-faint">
                      {tr(locale, 'presetsLabel')}
                    </span>
                    {STYLE_PRESETS.map((preset) => (
                      <button
                        key={preset.labelKey}
                        type="button"
                        onClick={() => setStylePrompt(preset.prompt)}
                        className="rounded border border-border bg-panel-2 px-2 py-0.5 text-[11px] text-fg-dim hover:border-accent hover:text-fg"
                      >
                        {tr(locale, preset.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="tami-style-prompt"
                  rows={2}
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  placeholder={tr(locale, 'stylePromptPlaceholder')}
                  className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs text-fg outline-none focus:border-accent placeholder:text-fg-faint"
                />
              </div>

              {/* Style Refs + Extract Style */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-fg-dim">
                    {tr(locale, 'styleRefsLabel', {
                      count: styleRefs.length,
                      max: MAX_STYLE_REFS,
                    })}
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => void handleBrowserFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddStyleRef()}
                    disabled={styleRefs.length >= MAX_STYLE_REFS || running}
                    className="inline-flex items-center gap-1 rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ImagePlus size={12} />
                    <span>{tr(locale, 'addRef')}</span>
                  </button>

                  {styleRefs.map((refUrl, idx) => (
                    <div
                      key={`${idx}-${refUrl.slice(0, 24)}`}
                      className="relative h-8 w-8 overflow-hidden rounded border border-border bg-panel-2"
                    >
                      <img
                        src={refUrl}
                        alt={`ref-${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setStyleRefs((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={tr(locale, 'removeRef')}
                        className="absolute right-0 top-0 rounded-bl bg-black/70 p-0.5 text-white hover:bg-black"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void handleExtractStyle()}
                  disabled={
                    extracting ||
                    running ||
                    (slots.length === 0 && styleRefs.length === 0)
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2.5 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {extracting ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Sparkles size={12} />
                  )}
                  <span>
                    {tr(locale, extracting ? 'extractingStyle' : 'extractStyle')}
                  </span>
                </button>
              </div>

              {stylePrefix && (
                <div className="flex items-center gap-2 rounded-md border border-border-soft bg-panel-2 px-2.5 py-1.5">
                  <span className="shrink-0 text-[11px] font-medium text-fg-dim">
                    {tr(locale, 'extractedPrefixLabel')}
                  </span>
                  <input
                    type="text"
                    value={stylePrefix}
                    onChange={(e) => setStylePrefix(e.target.value)}
                    placeholder={tr(locale, 'extractedPrefixPlaceholder')}
                    className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setStylePrefix('')}
                    className="text-fg-faint hover:text-fg"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* Provider, Model, Vision QA */}
              <div className="grid grid-cols-1 gap-3 border-t border-border-soft pt-3 lg:grid-cols-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-fg-dim">
                    <span>{tr(locale, 'providerLabel')}</span>
                    <select
                      aria-label={tr(locale, 'providerLabel')}
                      value={readyProviders.length > 0 ? providerId : ''}
                      onChange={(e) => {
                        const nextId = e.target.value as ImageProviderId;
                        setProviderId(nextId);
                        const found = readyProviders.find((p) => p.id === nextId);
                        if (found) setModel(found.defaultModel);
                      }}
                      disabled={readyProviders.length === 0 || running}
                      className="rounded border border-border bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-accent"
                    >
                      {readyProviders.length === 0 ? (
                        <option value="">
                          {tr(locale, 'noImageProviderReady')}
                        </option>
                      ) : (
                        readyProviders.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="flex items-center gap-1.5 text-xs text-fg-dim">
                    <span>{tr(locale, 'modelLabel')}</span>
                    <input
                      type="text"
                      aria-label={tr(locale, 'modelLabel')}
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      disabled={running}
                      className="w-36 rounded border border-border bg-bg px-2 py-1 font-mono text-xs text-fg outline-none focus:border-accent"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => onOpenSettings?.('imageGeneration')}
                    className="text-[11px] text-accent hover:underline"
                  >
                    {tr(locale, 'configureImages')}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fg">
                    <input
                      type="checkbox"
                      checked={verifyEnabled}
                      onChange={(e) => setVerifyEnabled(e.target.checked)}
                      disabled={running}
                      className="accent-accent"
                    />
                    <span>{tr(locale, 'visionQaLabel')}</span>
                  </label>

                  <label className="flex items-center gap-1 text-xs text-fg-dim">
                    <span>{tr(locale, 'retriesLabel')}</span>
                    <select
                      aria-label={tr(locale, 'retriesLabel')}
                      value={verifyMaxRetries}
                      onChange={(e) =>
                        setVerifyMaxRetries(Number(e.target.value))
                      }
                      disabled={!verifyEnabled || running}
                      className="rounded border border-border bg-bg px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
                    >
                      <option value={0}>0</option>
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </label>

                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-medium',
                      visionRoute
                        ? 'bg-status-success/15 text-status-success'
                        : 'bg-panel-2 text-fg-faint',
                    )}
                  >
                    {tr(
                      locale,
                      visionRoute ? 'visionReady' : 'visionNotConfigured',
                    )}
                  </span>

                  <button
                    type="button"
                    onClick={() => onOpenSettings?.('visionModel')}
                    className="text-[11px] text-accent hover:underline"
                  >
                    {tr(locale, 'configureVision')}
                  </button>
                </div>
              </div>

              {/* Primary Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePilotSlot(defaultPilotSlotKey)}
                    disabled={!canGenerate || !defaultPilotSlotKey || running}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-3 py-1.5 text-xs font-medium text-fg hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play size={13} />
                    <span>
                      {defaultPilotSlotKey
                        ? tr(locale, 'runPilotSlot', {
                            slot: defaultPilotSlotKey,
                          })
                        : tr(locale, 'runPilot')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenBatchCostGuard}
                    disabled={!canGenerate || running}
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Wand2 size={13} />
                    <span>
                      {selectedSlotKeys.size > 0
                        ? tr(locale, 'applyToSelected', {
                            count: selectedSlotKeys.size,
                          })
                        : tr(locale, 'applyToAll', { count: slots.length })}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleOpenPublish}
                  disabled={running || pulling || reskinnedCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-3 py-1.5 text-xs font-medium text-fg hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <UploadCloud size={13} />
                  <span>{tr(locale, 'publishDraft')}</span>
                </button>
              </div>

              {/* Progress Bar */}
              {running && (
                <div
                  className="space-y-1.5 rounded-lg border border-border-soft bg-panel-2 p-2.5"
                  data-testid="tami-progress-bar"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-fg">
                      {progress
                        ? tr(locale, 'progressText', {
                            completed: progress.completed,
                            total: progress.total,
                            slot: progress.slotKey,
                            phase: tr(locale, PHASE_LABEL_KEY[progress.phase]),
                          })
                        : tr(locale, 'slotStatusGenerating')}
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelRun}
                      disabled={cancelling}
                      className="rounded border border-status-error/40 bg-status-error/10 px-2.5 py-0.5 text-[11px] font-medium text-status-error hover:bg-status-error/20 disabled:opacity-50"
                    >
                      {tr(locale, cancelling ? 'cancelling' : 'cancel')}
                    </button>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg">
                    <div
                      className="h-full bg-accent transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </section>

            {/* Inline Compare Inspector */}
            {compareTarget && (
              <section
                className="space-y-2.5 rounded-xl border border-accent/50 bg-panel p-3.5"
                data-testid="tami-compare-inspector"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-xs font-semibold text-fg">
                    {tr(locale, 'compareInspectorTitle', {
                      slot: compareTarget.slotKey,
                    })}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePilotSlot(compareTarget.slotKey)}
                      disabled={running || !canGenerate}
                      className="inline-flex items-center gap-1 rounded border border-border bg-panel-2 px-2.5 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:opacity-50"
                    >
                      <RefreshCw size={12} />
                      <span>{tr(locale, 'regenerateThisSlot')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareTarget(null)}
                      className="rounded border border-border bg-panel-2 px-2.5 py-1 text-xs text-fg-dim hover:border-accent hover:text-fg"
                    >
                      {tr(locale, 'closeCompare')}
                    </button>
                  </div>
                </div>

                <ImageComparePane
                  beforeSrc={compareTarget.beforeSrc}
                  afterSrc={compareTarget.afterSrc}
                  beforeDimensions={compareTarget.beforeDimensions}
                  afterDimensions={compareTarget.afterDimensions}
                  onClearCompare={() => setCompareTarget(null)}
                  labels={{
                    beforeLabel: tr(locale, 'compareBeforeLabel'),
                    afterLabel: tr(locale, 'compareAfterLabel'),
                    sliderTab: tr(locale, 'compareSliderTab'),
                    onionTab: tr(locale, 'compareOnionTab'),
                    sideBySideTab: tr(locale, 'compareSideBySideTab'),
                    resetLabel: tr(locale, 'compareReset'),
                    pixelGridLabel: tr(locale, 'comparePixelGrid'),
                    clearCompareLabel: tr(locale, 'closeCompare'),
                  }}
                />
              </section>
            )}

            {/* Slots Grid */}
            <TamiSlotGrid
              locale={locale}
              gameSlug={selectedGameSlug}
              slots={slots}
              selectedKeys={selectedSlotKeys}
              onToggleSelect={(key) => {
                setSelectedSlotKeys((prev) => {
                  const next = new Set(prev);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                });
              }}
              onSelectAll={(targetSlots) =>
                setSelectedSlotKeys(new Set(targetSlots.map((s) => s.key)))
              }
              onSelectUnfinished={(targetSlots) =>
                setSelectedSlotKeys(
                  new Set(targetSlots.filter(isSlotUnfinished).map((s) => s.key)),
                )
              }
              onClearSelection={() => setSelectedSlotKeys(new Set())}
              slotRunStates={slotRunStates}
              thumbnails={thumbnails}
              thumbGeneration={thumbGeneration}
              onRequestThumbnail={handleRequestThumbnail}
              onPilotSlot={(key) => void handlePilotSlot(key)}
              onCompareSlot={(key) => {
                const slot = manifest?.slots[key];
                if (slot) void openCompareForSlot(slot);
              }}
              onRegenerateSlot={(key) => void handlePilotSlot(key)}
              busy={running || pulling}
              canGenerate={canGenerate}
              skippedCount={skippedCount}
            />
          </main>
        </div>
      )}

      {/* Modals */}
      <TamiCostGuardModal
        locale={locale}
        open={costGuardOpen}
        estimate={costEstimate}
        onCancel={() => setCostGuardOpen(false)}
        onConfirm={() => void handleConfirmBatch()}
        confirming={running}
      />

      <TamiPublishModal
        locale={locale}
        open={publishOpen}
        gameSlug={selectedGameSlug || manifest?.gameSlug || 'game'}
        slots={slots}
        publishing={publishing}
        publishResult={publishResult}
        publishError={publishError}
        onClose={() => setPublishOpen(false)}
        onPublish={(draftName) => void handleConfirmPublish(draftName)}
      />
    </section>
  );
}
