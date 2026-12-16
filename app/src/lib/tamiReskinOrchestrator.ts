import { extractJsonObject } from './anthropic';
import { verifyAsset, type AssetVerdict, type VerifyAssetInput } from './assetVerify';
import {
  generateImage,
  type ImageGenerationRequest,
  type ImageGenerationResult,
  type ImageGenerationSettings,
  type ImageProviderId,
} from './imageGeneration';
import type { SettingsProfileOptions } from './generationSettingsStore';
import {
  completeGatewayText,
  resolveDirectGatewayRoute,
  type GatewaySelection,
} from './modelGateway';
import {
  OPENAI_IMAGE_MAX_BYTES,
  createContactSheetJpeg,
  estimateDataUrlBytes,
  type OpenAIImageEncoder,
} from './openaiPayloadGuard';
import { buildCompareMetaPatch } from './reskinCompare';
import {
  assertReskinCostGuard,
  type ReskinCostGuardDecision,
} from './reskinCostGuard';
import {
  TamiClient,
  TamiClientError,
  decodeBase64Bytes,
  encodeBytesToBase64,
  redactTamiSecrets,
  stripDataUrlPrefix,
  type TamiArtSlot,
} from './tamiClient';
import { resolveVisionModelRoute } from './visionModel';

export interface ReskinFsAdapter {
  mkdir(dirPath: string): Promise<void>;
  readText(filePath: string): Promise<string | null>;
  writeText(filePath: string, content: string): Promise<void>;
  readBinary(filePath: string): Promise<Uint8Array | null>;
  writeBinary(filePath: string, bytes: Uint8Array): Promise<number>;
}

export function createMemoryReskinFs(): ReskinFsAdapter {
  const texts = new Map<string, string>();
  const binaries = new Map<string, Uint8Array>();
  return {
    async mkdir() {
      /* in-memory */
    },
    async readText(filePath: string) {
      return texts.get(filePath) ?? null;
    },
    async writeText(filePath: string, content: string) {
      texts.set(filePath, content);
    },
    async readBinary(filePath: string) {
      return binaries.get(filePath) ?? null;
    },
    async writeBinary(filePath: string, bytes: Uint8Array) {
      const copy = bytes.slice();
      binaries.set(filePath, copy);
      return copy.byteLength;
    },
  };
}

export type TamiSlotRunPhase =
  | 'queued'
  | 'generating'
  | 'verifying'
  | 'retrying'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface TamiReskinProgressEvent {
  slotKey: string;
  index: number;
  total: number;
  completed: number;
  attempt: number;
  maxAttempts: number;
  phase: TamiSlotRunPhase;
  verdict?: AssetVerdict | null;
  error?: string;
}

export interface TamiBatchSlotError {
  slotKey: string;
  error: string;
}

export interface TamiManifestSlot {
  key: string;
  compareBeforePath: string;
  compareBeforeUrl: string;
  actualW: number | null;
  actualH: number | null;
  wantW: number | null;
  wantH: number | null;
  sha256: string | null;
  kind: string | null;
  custom: boolean;
  bytes: number;
  ext: string;
  reskinnedPath?: string;
  reskinnedExt?: string;
  reskinnedAt?: number;
  lastScore?: number;
  lastQaPass?: boolean;
  lastQaNotes?: string;
  lastProviderId?: string;
  lastModel?: string;
}

export interface TamiReskinManifest {
  version: 1;
  gameSlug: string;
  sourceSetId: string | null;
  lastDraftSetId?: string;
  pulledAt: number;
  slots: Record<string, TamiManifestSlot>;
}

export interface TamiReskinOrchestratorDeps {
  client: TamiClient;
  fs: ReskinFsAdapter;
  workspaceDir: string;
  imageSettings?: ImageGenerationSettings;
  settingsProfile?: SettingsProfileOptions;
  selection?: GatewaySelection;
  generateImageFn?: (
    request: ImageGenerationRequest,
    settings?: ImageGenerationSettings,
  ) => Promise<ImageGenerationResult>;
  verifyAssetFn?: (input: VerifyAssetInput) => Promise<AssetVerdict | null>;
  completeTextFn?: (params: {
    system: string;
    userContent: string;
    userImages: string[];
  }) => Promise<string>;
  encodeImage?: OpenAIImageEncoder;
  fetchFn?: typeof fetch;
}

export interface PullReskinProgressEvent {
  completed: number;
  total: number;
  slotKey: string;
}

export interface PullReskinOptions {
  gameSlug: string;
  setId?: string;
  concurrency?: number;
  onProgress?: (event: PullReskinProgressEvent) => void;
  signal?: AbortSignal;
}

export interface PullReskinResult {
  gameSlug: string;
  sourceSetId: string;
  manifestPath: string;
  pulledSlots: TamiManifestSlot[];
  skippedCount: number;
}

export interface ExtractStyleResult {
  contactSheetDataUrl: string;
  contactSheetBytes: number;
  stylePromptPrefix: string;
  styleSummary: string;
  raw: string;
}

export interface PilotReskinResult {
  slotKey: string;
  size: string;
  outputPath: string;
  compareBeforePath: string;
  verdict: AssetVerdict | null;
  providerId: ImageProviderId;
  model: string;
  beforeDataUrl?: string;
  afterDataUrl?: string;
}

export interface BatchReskinItemResult {
  slotKey: string;
  size: string;
  outputPath: string;
  compareBeforePath: string;
  attempts: number;
  verdict: AssetVerdict | null;
  beforeDataUrl?: string;
  afterDataUrl?: string;
}

export interface BatchReskinResult {
  gameSlug: string;
  decision: ReskinCostGuardDecision;
  items: BatchReskinItemResult[];
  cancelled?: boolean;
  failedSlots?: TamiBatchSlotError[];
}

export interface PublishReskinResult {
  gameSlug: string;
  draftSetId: string;
  status: 'draft';
  strategy: 'clone' | 'create' | 'existing-draft';
  uploadedSlots: string[];
  preview: Record<string, unknown>;
  activated: false;
}

const DEFAULT_FALLBACK_SELECTION: GatewaySelection = {
  adapter: 'codex',
  modelClass: 'gpt-4o',
  providerId: 'openai',
  channelId: 'default',
};

function joinPath(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .map((part, idx) =>
      idx === 0 ? part.replace(/\/+$/, '') : part.replace(/^\/+|\/+$/g, ''),
    )
    .join('/');
}

function dirName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx > 0 ? filePath.slice(0, idx) : '.';
}

function safeFileSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '');
  return cleaned || 'asset';
}

function extFromMimeOrUrl(contentType: string, url: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('svg')) return 'svg';
  if (ct.includes('avif')) return 'avif';
  const match = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url);
  if (match) {
    const ext = match[1].toLowerCase();
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  return 'png';
}

function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'svg':
      return 'image/svg+xml';
    case 'avif':
      return 'image/avif';
    default:
      return 'image/png';
  }
}

function slotSizeString(slot: Pick<TamiManifestSlot, 'wantW' | 'wantH' | 'actualW' | 'actualH'>): string {
  const w = slot.wantW ?? slot.actualW ?? 512;
  const h = slot.wantH ?? slot.actualH ?? 512;
  return `${w}x${h}`;
}

function slotDimensions(slot: Pick<TamiManifestSlot, 'wantW' | 'wantH' | 'actualW' | 'actualH'>): {
  width: number;
  height: number;
} {
  return {
    width: slot.wantW ?? slot.actualW ?? 512,
    height: slot.wantH ?? slot.actualH ?? 512,
  };
}

function composeReskinPrompt(
  prompt: string,
  stylePrefix?: string,
  patch?: string,
): string {
  const parts = [stylePrefix?.trim(), prompt.trim(), patch?.trim()].filter(
    Boolean,
  );
  return parts.join('\n\n');
}

class ReskinAbortedError extends Error {
  constructor(message = 'Reskin cancelled') {
    super(message);
    this.name = 'ReskinAbortedError';
  }
}

function createPullAbortError(): Error {
  const err = new Error('Tami pull cancelled');
  err.name = 'AbortError';
  return err;
}

function toRedactedErrorMessage(
  err: unknown,
  extraSecrets?: Array<string | null | undefined>,
): string {
  const raw = err instanceof Error ? err.message : String(err);
  return redactTamiSecrets(raw, extraSecrets);
}

export class TamiReskinOrchestrator {
  private readonly deps: TamiReskinOrchestratorDeps;

  constructor(deps: TamiReskinOrchestratorDeps) {
    this.deps = deps;
  }

  private redactError(err: unknown): string {
    const providerSecrets = Object.values(
      this.deps.imageSettings?.providerKeys ?? {},
    );
    return toRedactedErrorMessage(err, providerSecrets);
  }

  manifestPath(): string {
    return joinPath(this.deps.workspaceDir, '.tami-reskin', 'manifest.json');
  }

  async loadManifest(): Promise<TamiReskinManifest | null> {
    const raw = await this.deps.fs.readText(this.manifestPath());
    if (!raw) return null;
    return JSON.parse(raw) as TamiReskinManifest;
  }

  async readSlotDataUrl(
    slot: TamiManifestSlot,
    kind: 'before' | 'after',
  ): Promise<string | null> {
    const filePath =
      kind === 'before' ? slot.compareBeforePath : slot.reskinnedPath;
    if (!filePath) return null;
    const bytes = await this.deps.fs.readBinary(filePath);
    if (!bytes || bytes.byteLength === 0) return null;
    const ext = kind === 'before' ? slot.ext : (slot.reskinnedExt ?? slot.ext);
    return `data:${mimeFromExt(ext)};base64,${encodeBytesToBase64(bytes)}`;
  }

  private async saveManifest(manifest: TamiReskinManifest): Promise<void> {
    const path = this.manifestPath();
    await this.deps.fs.mkdir(dirName(path));
    await this.deps.fs.writeText(path, JSON.stringify(manifest, null, 2));
  }

  private async imageToDataUrl(
    imageSource: string,
  ): Promise<{ bytes: Uint8Array; ext: string; dataUrl: string }> {
    const trimmed = imageSource.trim();
    if (/^data:image\//i.test(trimmed)) {
      const match = /^data:image\/([a-z0-9+.-]+);base64,/i.exec(trimmed);
      const ext = match?.[1]?.toLowerCase() === 'jpeg' ? 'jpg' : match?.[1]?.toLowerCase() || 'png';
      return {
        bytes: decodeBase64Bytes(trimmed),
        ext,
        dataUrl: trimmed,
      };
    }
    if (/^https?:\/\//i.test(trimmed)) {
      const downloaded = await this.deps.client.downloadPublicAsset(trimmed);
      const ext = extFromMimeOrUrl(downloaded.contentType, trimmed);
      return {
        bytes: downloaded.bytes,
        ext,
        dataUrl: `data:${mimeFromExt(ext)};base64,${encodeBytesToBase64(downloaded.bytes)}`,
      };
    }
    throw new TamiClientError(
      `Unsupported generated image output format: ${trimmed.slice(0, 64)}`,
      { code: 'UNSUPPORTED_IMAGE_OUTPUT' },
    );
  }

  private async slotOriginalDataUrl(slot: TamiManifestSlot): Promise<string> {
    if (slot.compareBeforePath) {
      const bytes = await this.deps.fs.readBinary(slot.compareBeforePath);
      if (bytes && bytes.byteLength > 0) {
        return `data:${mimeFromExt(slot.ext)};base64,${encodeBytesToBase64(bytes)}`;
      }
    }
    if (slot.compareBeforeUrl) {
      const downloaded = await this.deps.client.downloadPublicAsset(
        slot.compareBeforeUrl,
      );
      return `data:${mimeFromExt(slot.ext)};base64,${encodeBytesToBase64(downloaded.bytes)}`;
    }
    throw new TamiClientError(
      `No original reference image available for slot "${slot.key}".`,
      { code: 'MISSING_ORIGINAL_REFERENCE' },
    );
  }

  private async maybeRegisterInAssetHub(options: {
    enabled?: boolean;
    slot: TamiManifestSlot;
    outputPath: string;
    outputBytes: number;
    outputDataUrl: string;
    prompt: string;
    providerId: string;
    model: string;
  }): Promise<void> {
    if (!options.enabled) return;
    const { markAssetDone, registerAsset } = await import('./downloadRegistry');
    const dims = slotDimensions(options.slot);
    const meta = buildCompareMetaPatch({
      compareBeforePath: options.slot.compareBeforePath || null,
      compareBeforeUrl: options.slot.compareBeforeUrl || null,
      compareBeforeLabel: options.slot.key,
      originalDimensions: {
        width: options.slot.actualW ?? dims.width,
        height: options.slot.actualH ?? dims.height,
      },
      afterDimensions: dims,
    });
    const id = registerAsset({
      kind: 'image',
      source: 'generated',
      origin: 'local',
      status: 'pending',
      title: `${options.slot.key}.${options.slot.reskinnedExt ?? options.slot.ext}`,
      provider: options.providerId,
      model: options.model,
      prompt: options.prompt,
      meta: {
        ...meta,
        tamiSlotKey: options.slot.key,
      },
    });
    markAssetDone(id, {
      localPath: options.outputPath,
      sizeBytes: options.outputBytes,
      previewUrl: options.outputDataUrl,
      meta: {
        ...meta,
        tamiSlotKey: options.slot.key,
      },
    });
  }

  /**
   * Step 1: Pull present art slots from Tami (filtering empty slots via `slot.key`),
   * download public images WITHOUT Authorization, and persist `.tami-reskin/manifest.json`.
   */
  async pull(options: PullReskinOptions): Promise<PullReskinResult> {
    if (options.signal?.aborted) {
      throw createPullAbortError();
    }
    const gameSlug = options.gameSlug.trim();
    if (!gameSlug) {
      throw new TamiClientError('gameSlug is required for pull.', {
        code: 'MISSING_GAME_SLUG',
      });
    }

    let sourceSetId = options.setId?.trim() ?? '';
    if (!sourceSetId) {
      const active = await this.deps.client.getActiveArtSet(gameSlug);
      if (options.signal?.aborted) {
        throw createPullAbortError();
      }
      if (!active) {
        throw new TamiClientError(
          `No active Tami Art Set found for game "${gameSlug}".`,
          { code: 'NO_ACTIVE_ART_SET' },
        );
      }
      sourceSetId = active.setId;
    }

    const slotReport =
      typeof (this.deps.client as { listArtSlotsWithReport?: unknown })
        .listArtSlotsWithReport === 'function'
        ? await this.deps.client.listArtSlotsWithReport(sourceSetId)
        : {
            slots: await this.deps.client.listArtSlots(sourceSetId),
            skippedCount: 0,
          };
    if (options.signal?.aborted) {
      throw createPullAbortError();
    }
    let skippedCount = slotReport.skippedCount;
    const slots: TamiArtSlot[] = [];
    for (const slot of slotReport.slots) {
      if (
        !slot.key?.trim() ||
        slot.present !== true ||
        !Number.isFinite(slot.bytes) ||
        slot.bytes <= 0 ||
        !slot.previewUrl?.trim()
      ) {
        skippedCount += 1;
        continue;
      }
      slots.push(slot);
    }
    const originalsDir = joinPath(
      this.deps.workspaceDir,
      '.tami-reskin',
      'originals',
      safeFileSegment(sourceSetId),
    );
    await this.deps.fs.mkdir(originalsDir);

    const rawConcurrency = options.concurrency;
    const concurrency =
      typeof rawConcurrency === 'number' && Number.isFinite(rawConcurrency)
        ? Math.min(12, Math.max(1, Math.floor(rawConcurrency)))
        : 6;

    const results: Array<TamiManifestSlot | undefined> = new Array(slots.length);
    let nextIndex = 0;
    let completed = 0;
    let hasFailed = false;

    const shouldStop = () => hasFailed || Boolean(options.signal?.aborted);

    const worker = async () => {
      while (!shouldStop() && nextIndex < slots.length) {
        const idx = nextIndex++;
        if (idx >= slots.length) return;
        const slot = slots[idx];
        try {
          const downloaded = await this.deps.client.downloadPublicAsset(
            slot.previewUrl,
          );
          if (shouldStop()) {
            return;
          }
          const ext = extFromMimeOrUrl(downloaded.contentType, slot.previewUrl);
          const compareBeforePath = joinPath(
            originalsDir,
            `${safeFileSegment(slot.key)}.${ext}`,
          );
          const bytesWritten = await this.deps.fs.writeBinary(
            compareBeforePath,
            downloaded.bytes,
          );
          if (shouldStop()) {
            return;
          }
          results[idx] = {
            key: slot.key,
            compareBeforePath,
            compareBeforeUrl: slot.previewUrl,
            actualW: slot.actualW,
            actualH: slot.actualH,
            wantW: slot.wantW,
            wantH: slot.wantH,
            sha256: slot.sha256,
            kind: slot.kind,
            custom: slot.custom,
            bytes: bytesWritten,
            ext,
          };
          completed += 1;
          options.onProgress?.({
            completed,
            total: slots.length,
            slotKey: slot.key,
          });
        } catch (err) {
          hasFailed = true;
          throw err;
        }
      }
      if (options.signal?.aborted && !hasFailed) {
        throw createPullAbortError();
      }
    };

    if (slots.length > 0) {
      const workerCount = Math.min(concurrency, slots.length);
      const workersPromise = Promise.all(
        Array.from({ length: workerCount }, () => worker()),
      );
      if (options.signal) {
        await new Promise<void>((resolve, reject) => {
          if (options.signal?.aborted) {
            reject(createPullAbortError());
            return;
          }
          const onAbort = () => reject(createPullAbortError());
          options.signal?.addEventListener('abort', onAbort, { once: true });
          workersPromise.then(
            () => {
              options.signal?.removeEventListener('abort', onAbort);
              resolve();
            },
            (err) => {
              options.signal?.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        });
      } else {
        await workersPromise;
      }
    }

    if (options.signal?.aborted) {
      throw createPullAbortError();
    }

    const manifestSlots: Record<string, TamiManifestSlot> = {};
    const pulledSlots: TamiManifestSlot[] = [];
    for (const entry of results) {
      if (!entry) continue;
      manifestSlots[entry.key] = entry;
      pulledSlots.push(entry);
    }

    const manifest: TamiReskinManifest = {
      version: 1,
      gameSlug,
      sourceSetId,
      pulledAt: Date.now(),
      slots: manifestSlots,
    };
    await this.saveManifest(manifest);

    return {
      gameSlug,
      sourceSetId,
      manifestPath: this.manifestPath(),
      pulledSlots,
      skippedCount,
    };
  }

  /**
   * Step 2: Build a <= 160 KB JPEG contact sheet from pulled slots and extract
   * a reusable visual style guide via Vision LLM.
   */
  async extractStyle(options: {
    gameSlug?: string;
    slotKeys?: string[];
    sources?: string[];
    selection?: GatewaySelection;
  } = {}): Promise<ExtractStyleResult> {
    const imageSources = [...(options.sources ?? [])].filter(Boolean);
    if (imageSources.length === 0) {
      const manifest = await this.loadManifest();
      if (!manifest) {
        throw new TamiClientError(
          'No .tami-reskin/manifest.json found. Run pull first.',
          { code: 'MANIFEST_NOT_FOUND' },
        );
      }
      const candidates = Object.values(manifest.slots).filter((slot) =>
        options.slotKeys?.length ? options.slotKeys.includes(slot.key) : true,
      );
      for (const slot of candidates.slice(0, 6)) {
        imageSources.push(await this.slotOriginalDataUrl(slot));
      }
    }

    if (imageSources.length === 0) {
      throw new TamiClientError('No reference images available for style extraction.', {
        code: 'NO_REFERENCE_IMAGES',
      });
    }

    const contactSheetDataUrl = await createContactSheetJpeg(imageSources, {
      maxBytes: OPENAI_IMAGE_MAX_BYTES,
      encodeImage: this.deps.encodeImage,
    });
    const contactSheetBytes = estimateDataUrlBytes(contactSheetDataUrl);

    const system = [
      'You are a senior game art director.',
      'Analyze the provided contact sheet of current game art assets and return ONLY valid JSON:',
      '{"stylePromptPrefix": "...", "styleSummary": "..."}',
    ].join('\n');
    const userContent =
      'Summarize the layout density, silhouette language, palette, and rendering style so reskin prompts preserve visual coherence.';

    let raw = '';
    if (this.deps.completeTextFn) {
      raw = await this.deps.completeTextFn({
        system,
        userContent,
        userImages: [contactSheetDataUrl],
      });
    } else {
      const selection = options.selection ?? this.deps.selection ?? DEFAULT_FALLBACK_SELECTION;
      const route =
        resolveVisionModelRoute(this.deps.settingsProfile) ??
        resolveDirectGatewayRoute(selection);
      if (!route) {
        throw new TamiClientError('No direct Vision LLM route configured for extractStyle.', {
          code: 'NO_VISION_ROUTE',
        });
      }
      raw = await completeGatewayText({
        route,
        system,
        userContent,
        userImages: [contactSheetDataUrl],
        ...(route.transport === 'openai-compatible'
          ? {
              stream: false,
              responseFormat: { type: 'json_object' },
              encodeImage: this.deps.encodeImage,
            }
          : {}),
        maxTokens: 512,
      });
    }

    let stylePromptPrefix = '';
    let styleSummary = raw.trim();
    try {
      const parsed = JSON.parse(extractJsonObject(raw)) as {
        stylePromptPrefix?: unknown;
        styleSummary?: unknown;
      };
      if (typeof parsed.stylePromptPrefix === 'string') {
        stylePromptPrefix = parsed.stylePromptPrefix.trim();
      }
      if (typeof parsed.styleSummary === 'string' && parsed.styleSummary.trim()) {
        styleSummary = parsed.styleSummary.trim();
      }
    } catch {
      stylePromptPrefix = styleSummary.slice(0, 240);
    }

    return {
      contactSheetDataUrl,
      contactSheetBytes,
      stylePromptPrefix,
      styleSummary,
      raw,
    };
  }

  private async runSingleSlotReskin(options: {
    manifest: TamiReskinManifest;
    slot: TamiManifestSlot;
    prompt: string;
    stylePromptPrefix?: string;
    providerId: ImageProviderId;
    model?: string;
    verifyEnabled: boolean;
    verifyMaxRetries: number;
    verifyThreshold?: number;
    selection?: GatewaySelection;
    registerInAssetHub?: boolean;
    referenceImageDataUrls?: string[];
    onProgress?: (event: TamiReskinProgressEvent) => void;
    signal?: AbortSignal;
    index?: number;
    total?: number;
    completed?: number;
  }): Promise<BatchReskinItemResult> {
    const referenceDataUrl = await this.slotOriginalDataUrl(options.slot);
    const extraRefs = (options.referenceImageDataUrls ?? [])
      .map((u) => u.trim())
      .filter(Boolean)
      .slice(0, 4);
    const referenceImages = [referenceDataUrl, ...extraRefs];
    const size = slotSizeString(options.slot);
    const maxAttempts = 1 + (options.verifyEnabled ? Math.max(0, options.verifyMaxRetries) : 0);
    const runGenerate = this.deps.generateImageFn ?? generateImage;
    const runVerify = this.deps.verifyAssetFn ?? verifyAsset;
    const slotIndex = options.index ?? 0;
    const totalSlots = options.total ?? 1;
    const completedCount = options.completed ?? 0;

    let currentPrompt = composeReskinPrompt(
      options.prompt,
      options.stylePromptPrefix,
    );
    let lastResult: ImageGenerationResult | null = null;
    let lastVerdict: AssetVerdict | null = null;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (options.signal?.aborted) {
        throw new ReskinAbortedError();
      }
      attempts = attempt;
      options.onProgress?.({
        slotKey: options.slot.key,
        index: slotIndex,
        total: totalSlots,
        completed: completedCount,
        attempt,
        maxAttempts,
        phase: attempt === 1 ? 'generating' : 'retrying',
      });

      const genRequest: ImageGenerationRequest = {
        providerId: options.providerId,
        model: options.model,
        prompt: currentPrompt,
        referenceImages,
        size,
        n: 1,
        removeBackground: false,
        reskinMode: true,
      };
      lastResult = this.deps.imageSettings
        ? await runGenerate(genRequest, this.deps.imageSettings)
        : await runGenerate(genRequest);

      const generatedSource = lastResult.images[0];
      if (!generatedSource) {
        throw new TamiClientError(
          `Image generation returned no output for slot "${options.slot.key}".`,
          { code: 'EMPTY_GENERATION' },
        );
      }

      if (!options.verifyEnabled) {
        lastVerdict = null;
        break;
      }

      if (options.signal?.aborted) {
        throw new ReskinAbortedError();
      }

      options.onProgress?.({
        slotKey: options.slot.key,
        index: slotIndex,
        total: totalSlots,
        completed: completedCount,
        attempt,
        maxAttempts,
        phase: 'verifying',
      });

      lastVerdict = await runVerify({
        kind: 'image',
        prompt: currentPrompt,
        sources: [generatedSource],
        referenceSource: referenceDataUrl,
        expectedSize: size,
        selection:
          options.selection ?? this.deps.selection ?? DEFAULT_FALLBACK_SELECTION,
        settingsProfile: this.deps.settingsProfile,
        encodeImage: this.deps.encodeImage,
        threshold: options.verifyThreshold,
      });

      if (!lastVerdict || lastVerdict.pass) {
        break;
      }
      if (attempt < maxAttempts && lastVerdict.promptPatch) {
        currentPrompt = composeReskinPrompt(
          currentPrompt,
          undefined,
          lastVerdict.promptPatch,
        );
      }
    }

    const finalImage = lastResult?.images[0];
    if (!finalImage) {
      throw new TamiClientError(
        `No generated image produced for slot "${options.slot.key}".`,
        { code: 'EMPTY_GENERATION' },
      );
    }

    const decoded = await this.imageToDataUrl(finalImage);
    const setDir = safeFileSegment(options.manifest.sourceSetId ?? 'local');
    const outDir = joinPath(
      this.deps.workspaceDir,
      '.tami-reskin',
      'reskinned',
      setDir,
    );
    await this.deps.fs.mkdir(outDir);
    const outputPath = joinPath(
      outDir,
      `${safeFileSegment(options.slot.key)}.${decoded.ext}`,
    );
    const bytesWritten = await this.deps.fs.writeBinary(
      outputPath,
      decoded.bytes,
    );

    const resolvedProviderId = lastResult?.providerId ?? options.providerId;
    const resolvedModel = lastResult?.model ?? options.model ?? '';

    options.slot.reskinnedPath = outputPath;
    options.slot.reskinnedExt = decoded.ext;
    options.slot.reskinnedAt = Date.now();
    options.slot.lastProviderId = resolvedProviderId;
    options.slot.lastModel = resolvedModel;
    if (lastVerdict) {
      options.slot.lastScore = lastVerdict.score;
      options.slot.lastQaPass = lastVerdict.pass;
      options.slot.lastQaNotes =
        lastVerdict.defects.length > 0
          ? lastVerdict.defects.join('; ')
          : lastVerdict.promptPatch;
    }

    await this.maybeRegisterInAssetHub({
      enabled: options.registerInAssetHub,
      slot: options.slot,
      outputPath,
      outputBytes: bytesWritten,
      outputDataUrl: decoded.dataUrl,
      prompt: currentPrompt,
      providerId: resolvedProviderId,
      model: resolvedModel,
    });

    options.onProgress?.({
      slotKey: options.slot.key,
      index: slotIndex,
      total: totalSlots,
      completed: completedCount + 1,
      attempt: attempts,
      maxAttempts,
      phase: 'done',
      verdict: lastVerdict,
    });

    return {
      slotKey: options.slot.key,
      size,
      outputPath,
      compareBeforePath: options.slot.compareBeforePath,
      attempts,
      verdict: lastVerdict,
      beforeDataUrl: referenceDataUrl,
      afterDataUrl: decoded.dataUrl,
    };
  }

  /**
   * Step 3: Pilot reskin on a single slot with layout & WxH lock (`removeBackground: false`).
   */
  async pilot(options: {
    gameSlug?: string;
    slotKey?: string;
    prompt: string;
    stylePromptPrefix?: string;
    providerId?: ImageProviderId;
    model?: string;
    verifyEnabled?: boolean;
    verifyThreshold?: number;
    selection?: GatewaySelection;
    registerInAssetHub?: boolean;
    referenceImageDataUrls?: string[];
    onProgress?: (event: TamiReskinProgressEvent) => void;
    signal?: AbortSignal;
  }): Promise<PilotReskinResult> {
    const manifest = await this.loadManifest();
    if (!manifest) {
      throw new TamiClientError(
        'No .tami-reskin/manifest.json found. Run pull first.',
        { code: 'MANIFEST_NOT_FOUND' },
      );
    }
    const slotKey =
      options.slotKey?.trim() ||
      (manifest.slots.icon ? 'icon' : Object.keys(manifest.slots)[0]);
    if (!slotKey || !manifest.slots[slotKey]) {
      throw new TamiClientError(
        `Slot "${slotKey || ''}" not found in manifest.`,
        { code: 'SLOT_NOT_FOUND' },
      );
    }
    const providerId: ImageProviderId = options.providerId ?? 'flow-router';
    if (options.signal?.aborted) {
      options.onProgress?.({
        slotKey,
        index: 0,
        total: 1,
        completed: 0,
        attempt: 0,
        maxAttempts: 1,
        phase: 'cancelled',
      });
      throw new TamiClientError('Reskin pilot cancelled.', {
        code: 'RESKIN_CANCELLED',
      });
    }

    try {
      const item = await this.runSingleSlotReskin({
        manifest,
        slot: manifest.slots[slotKey],
        prompt: options.prompt,
        stylePromptPrefix: options.stylePromptPrefix,
        providerId,
        model: options.model,
        verifyEnabled: options.verifyEnabled ?? false,
        verifyMaxRetries: 0,
        verifyThreshold: options.verifyThreshold,
        selection: options.selection,
        registerInAssetHub: options.registerInAssetHub,
        referenceImageDataUrls: options.referenceImageDataUrls,
        onProgress: options.onProgress,
        signal: options.signal,
        index: 0,
        total: 1,
        completed: 0,
      });
      await this.saveManifest(manifest);

      return {
        slotKey: item.slotKey,
        size: item.size,
        outputPath: item.outputPath,
        compareBeforePath: item.compareBeforePath,
        verdict: item.verdict,
        providerId,
        model: options.model ?? '',
        beforeDataUrl: item.beforeDataUrl,
        afterDataUrl: item.afterDataUrl,
      };
    } catch (err) {
      if (err instanceof ReskinAbortedError || options.signal?.aborted) {
        options.onProgress?.({
          slotKey,
          index: 0,
          total: 1,
          completed: 0,
          attempt: 0,
          maxAttempts: 1,
          phase: 'cancelled',
        });
        throw new TamiClientError('Reskin pilot cancelled.', {
          code: 'RESKIN_CANCELLED',
        });
      }
      const redacted = this.redactError(err);
      options.onProgress?.({
        slotKey,
        index: 0,
        total: 1,
        completed: 0,
        attempt: 0,
        maxAttempts: 1,
        phase: 'failed',
        error: redacted,
      });
      if (err instanceof TamiClientError) {
        throw err;
      }
      throw new TamiClientError(redacted, { code: 'RESKIN_PILOT_FAILED' });
    }
  }

  /**
   * Step 4: Batch reskin across multiple slots gated by `reskinCostGuard`,
   * running Vision Auto-QA `[before, after]` retry loops when enabled.
   */
  async batch(options: {
    gameSlug?: string;
    slotKeys?: string[];
    prompt: string;
    stylePromptPrefix?: string;
    providerId?: ImageProviderId;
    model?: string;
    verifyEnabled?: boolean;
    verifyMaxRetries?: number;
    verifyThreshold?: number;
    unitPricePerCall?: number | null;
    currency?: string;
    confirmed?: boolean;
    selection?: GatewaySelection;
    registerInAssetHub?: boolean;
    referenceImageDataUrls?: string[];
    onProgress?: (event: TamiReskinProgressEvent) => void;
    signal?: AbortSignal;
    continueOnError?: boolean;
  }): Promise<BatchReskinResult> {
    const manifest = await this.loadManifest();
    if (!manifest) {
      throw new TamiClientError(
        'No .tami-reskin/manifest.json found. Run pull first.',
        { code: 'MANIFEST_NOT_FOUND' },
      );
    }
    const targets = Object.values(manifest.slots).filter((slot) =>
      options.slotKeys?.length ? options.slotKeys.includes(slot.key) : true,
    );
    const providerId: ImageProviderId = options.providerId ?? 'flow-router';
    const model = options.model ?? 'gpt-image-1';
    const verifyEnabled = options.verifyEnabled ?? false;
    const verifyMaxRetries = options.verifyMaxRetries ?? (verifyEnabled ? 1 : 0);

    const decision = assertReskinCostGuard({
      slotCount: targets.length,
      verifyEnabled,
      verifyMaxRetries,
      provider: providerId,
      model,
      unitPricePerCall: options.unitPricePerCall,
      currency: options.currency,
      confirmed: options.confirmed,
    });

    const maxAttempts = 1 + (verifyEnabled ? Math.max(0, decision.verifyMaxRetries) : 0);
    const items: BatchReskinItemResult[] = [];
    const failedSlots: TamiBatchSlotError[] = [];
    let cancelled = false;

    for (let index = 0; index < targets.length; index += 1) {
      const slot = targets[index];
      if (options.signal?.aborted) {
        cancelled = true;
        await this.saveManifest(manifest);
        options.onProgress?.({
          slotKey: slot.key,
          index,
          total: targets.length,
          completed: items.length,
          attempt: 0,
          maxAttempts,
          phase: 'cancelled',
        });
        break;
      }

      options.onProgress?.({
        slotKey: slot.key,
        index,
        total: targets.length,
        completed: items.length,
        attempt: 0,
        maxAttempts,
        phase: 'queued',
      });

      try {
        const item = await this.runSingleSlotReskin({
          manifest,
          slot,
          prompt: options.prompt,
          stylePromptPrefix: options.stylePromptPrefix,
          providerId,
          model,
          verifyEnabled,
          verifyMaxRetries: decision.verifyMaxRetries,
          verifyThreshold: options.verifyThreshold,
          selection: options.selection,
          registerInAssetHub: options.registerInAssetHub,
          referenceImageDataUrls: options.referenceImageDataUrls,
          onProgress: options.onProgress,
          signal: options.signal,
          index,
          total: targets.length,
          completed: items.length,
        });
        items.push(item);
        await this.saveManifest(manifest);
      } catch (err) {
        if (err instanceof ReskinAbortedError || options.signal?.aborted) {
          cancelled = true;
          await this.saveManifest(manifest);
          options.onProgress?.({
            slotKey: slot.key,
            index,
            total: targets.length,
            completed: items.length,
            attempt: 0,
            maxAttempts,
            phase: 'cancelled',
          });
          break;
        }
        const redacted = this.redactError(err);
        options.onProgress?.({
          slotKey: slot.key,
          index,
          total: targets.length,
          completed: items.length,
          attempt: 0,
          maxAttempts,
          phase: 'failed',
          error: redacted,
        });
        if (options.continueOnError) {
          failedSlots.push({ slotKey: slot.key, error: redacted });
          await this.saveManifest(manifest);
          continue;
        }
        await this.saveManifest(manifest);
        if (err instanceof TamiClientError) {
          throw err;
        }
        throw new TamiClientError(redacted, { code: 'RESKIN_BATCH_FAILED' });
      }
    }

    if (targets.length === 0) {
      await this.saveManifest(manifest);
    }

    return {
      gameSlug: manifest.gameSlug,
      decision,
      items,
      cancelled,
      failedSlots,
    };
  }

  /**
   * Step 5: Publish reskinned assets into a Draft Art Set using CoW clone by default
   * (or creating an empty Draft when no active set exists). NEVER auto-activates live.
   */
  async publish(options: {
    gameSlug?: string;
    draftName?: string;
    draftSetId?: string;
    sourceSetId?: string;
    slotKeys?: string[];
    zipPayload?: Uint8Array | ArrayBuffer | { base64: string } | string;
    dimensionPolicy?: string;
  } = {}): Promise<PublishReskinResult> {
    const manifest = await this.loadManifest();
    if (!manifest) {
      throw new TamiClientError(
        'No .tami-reskin/manifest.json found. Run pull first.',
        { code: 'MANIFEST_NOT_FOUND' },
      );
    }
    const gameSlug = options.gameSlug?.trim() || manifest.gameSlug;
    const readySlots = Object.values(manifest.slots).filter(
      (slot) =>
        Boolean(slot.reskinnedPath) &&
        (!options.slotKeys?.length || options.slotKeys.includes(slot.key)),
    );
    if (readySlots.length === 0 && !options.zipPayload) {
      throw new TamiClientError(
        'No reskinned slots found to publish. Run pilot or batch first.',
        { code: 'NO_RESKINNED_SLOTS' },
      );
    }

    let draftSetId = options.draftSetId?.trim() ?? '';
    let strategy: PublishReskinResult['strategy'] = 'existing-draft';

    if (!draftSetId) {
      const cloneSource =
        options.sourceSetId?.trim() ||
        manifest.sourceSetId?.trim() ||
        (await this.deps.client.getActiveArtSet(gameSlug))?.setId ||
        '';
      const draftName =
        options.draftName?.trim() ||
        `reskin-${gameSlug}-${new Date().toISOString().slice(0, 10)}`;
      if (cloneSource) {
        const cloned = await this.deps.client.cloneArtSet(cloneSource, draftName);
        draftSetId = cloned.setId;
        strategy = 'clone';
      } else {
        const created = await this.deps.client.createDraftArtSet(
          gameSlug,
          draftName,
        );
        draftSetId = created.setId;
        strategy = 'create';
      }
    }

    const uploadedSlots: string[] = [];
    if (options.zipPayload) {
      await this.deps.client.importArtZip(
        draftSetId,
        options.zipPayload,
        options.dimensionPolicy ?? 'strict_exact',
      );
      uploadedSlots.push(...readySlots.map((s) => s.key));
    } else {
      for (const slot of readySlots) {
        const bytes = await this.deps.fs.readBinary(slot.reskinnedPath!);
        if (!bytes || bytes.byteLength === 0) {
          throw new TamiClientError(
            `Missing reskinned file on disk for slot "${slot.key}": ${slot.reskinnedPath}`,
            { code: 'MISSING_RESKIN_FILE' },
          );
        }
        await this.deps.client.uploadArtFile(draftSetId, {
          logicalKey: slot.key,
          base64: encodeBytesToBase64(bytes),
          ext: slot.reskinnedExt ?? slot.ext,
        });
        uploadedSlots.push(slot.key);
      }
    }

    const preview = await this.deps.client.previewArtSet(draftSetId, gameSlug);
    manifest.lastDraftSetId = draftSetId;
    await this.saveManifest(manifest);

    return {
      gameSlug,
      draftSetId,
      status: 'draft',
      strategy,
      uploadedSlots,
      preview,
      activated: false,
    };
  }

  /**
   * Step 6: Upload item_art with mandatory pre-overwrite verified >0 byte local backup.
   */
  async itemUpload(options: {
    itemId: string;
    gameSlug: string;
    slot?: string;
    filePath?: string;
    contentBase64?: string;
    ext?: 'png' | 'jpg' | 'jpeg';
  }): Promise<{
    result: Record<string, unknown>;
    backupPath: string | null;
    backupBytes: number;
  }> {
    let contentBase64 = options.contentBase64?.trim() ?? '';
    let ext = options.ext;
    if (!contentBase64 && options.filePath) {
      const bytes = await this.deps.fs.readBinary(options.filePath);
      if (!bytes || bytes.byteLength === 0) {
        throw new TamiClientError(
          `Item art file not found or empty: ${options.filePath}`,
          { code: 'ITEM_ART_FILE_MISSING' },
        );
      }
      contentBase64 = encodeBytesToBase64(bytes);
      if (!ext) {
        const lower = options.filePath.toLowerCase();
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) ext = 'jpg';
        else if (lower.endsWith('.png')) ext = 'png';
      }
    }
    contentBase64 = stripDataUrlPrefix(contentBase64);

    return this.deps.client.uploadItemArt(options.itemId, {
      gameSlug: options.gameSlug,
      slot: options.slot,
      contentBase64,
      ext,
      writeBackup: async (req) => {
        const fullPath = joinPath(this.deps.workspaceDir, req.relativePath);
        await this.deps.fs.mkdir(dirName(fullPath));
        const bytesWritten = await this.deps.fs.writeBinary(fullPath, req.bytes);
        return { path: fullPath, bytesWritten };
      },
    });
  }
}
