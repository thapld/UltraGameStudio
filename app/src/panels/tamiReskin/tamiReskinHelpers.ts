import type { Locale } from '@/lib/i18n';
import {
  configuredImageProviderIds,
  imageProviderById,
  imageProviderDisplayLabel,
  imageProviders,
  preferredReadyImageProviderId,
  type ImageGenerationSettings,
  type ImageProviderId,
} from '@/lib/imageGeneration';
import type { ImageDimensions } from '@/lib/reskinCompare';
import { redactTamiSecrets } from '@/lib/tamiClient';
import type {
  TamiManifestSlot,
  TamiSlotRunPhase,
} from '@/lib/tamiReskinOrchestrator';
import type { LocalFileUploadPayload } from '@/lib/tauri';
import type { TamiReskinI18nKey } from './tamiReskinI18n';

export const MAX_STYLE_REFS = 4;

export interface StylePresetOption {
  labelKey: TamiReskinI18nKey;
  prompt: string;
}

export const STYLE_PRESETS: readonly StylePresetOption[] = [
  {
    labelKey: 'presetCyberpunk',
    prompt:
      'Cyberpunk neon aesthetic, vibrant cyan and magenta rim lighting, sleek futuristic materials, high-contrast studio shading',
  },
  {
    labelKey: 'presetWatercolor',
    prompt:
      'Cozy hand-painted watercolor illustration, warm pastel palette, soft ink linework, gentle paper texture',
  },
  {
    labelKey: 'presetDarkFantasy',
    prompt:
      'Dark fantasy painterly style, ornate gothic metallic trim, moody dramatic lighting, rich jewel-tone accents',
  },
  {
    labelKey: 'presetPixel',
    prompt:
      'Crisp 16-bit retro pixel art, clean silhouette readability, cohesive limited palette, sharp pixel clusters',
  },
];

export interface SlotRunState {
  phase: TamiSlotRunPhase;
  attempt?: number;
  maxAttempts?: number;
  error?: string;
}

export type SlotDisplayStatus =
  | 'original'
  | 'queued'
  | 'generating'
  | 'verifying'
  | 'retrying'
  | 'qa-pass'
  | 'qa-warn'
  | 'failed'
  | 'cancelled';

export interface ReadyImageProviderOption {
  id: ImageProviderId;
  label: string;
  defaultModel: string;
  models: string[];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getSlotDimensions(
  slot: Pick<TamiManifestSlot, 'wantW' | 'wantH' | 'actualW' | 'actualH'>,
): ImageDimensions | null {
  const width = slot.wantW ?? slot.actualW;
  const height = slot.wantH ?? slot.actualH;
  if (!width || !height || width <= 0 || height <= 0) return null;
  return { width, height };
}

export function formatDimensions(
  slot: Pick<TamiManifestSlot, 'wantW' | 'wantH' | 'actualW' | 'actualH'>,
): string {
  const dims = getSlotDimensions(slot);
  return dims ? `${dims.width}×${dims.height}` : '—';
}

export function suggestDraftSetName(gameSlug: string, date = new Date()): string {
  const safeSlug =
    gameSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'game';
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${safeSlug}-reskin-${yyyy}${mm}${dd}`;
}

export function resolvePanelImageProviders(
  settings: ImageGenerationSettings,
  locale: Locale,
): {
  providers: ReadyImageProviderOption[];
  defaultProviderId: ImageProviderId;
  defaultModel: string;
} {
  const readyIds = configuredImageProviderIds(settings);
  const all = imageProviders(settings);
  const readySet = new Set(readyIds);

  const providers: ReadyImageProviderOption[] = all
    .filter((p) => readySet.has(p.id))
    .map((p) => ({
      id: p.id,
      label: imageProviderDisplayLabel(p, locale, settings),
      defaultModel: settings.providerModels[p.id]?.trim() || p.defaultModel,
      models: p.models,
    }));

  // D-037: prefer flow-router whenever configured/ready
  let defaultProviderId: ImageProviderId = 'flow-router';
  if (readySet.has('flow-router')) {
    defaultProviderId = 'flow-router';
  } else {
    const preferred = preferredReadyImageProviderId(settings);
    if (preferred) {
      defaultProviderId = preferred;
    } else if (providers[0]) {
      defaultProviderId = providers[0].id;
    }
  }

  const defProvider = imageProviderById(defaultProviderId, settings);
  const defaultModel =
    settings.providerModels[defaultProviderId]?.trim() ||
    defProvider?.defaultModel ||
    'gpt-image-1';

  return { providers, defaultProviderId, defaultModel };
}

export function getSlotDisplayStatus(
  slot: TamiManifestSlot,
  runState?: SlotRunState,
): SlotDisplayStatus {
  if (runState) {
    if (runState.phase === 'queued') return 'queued';
    if (runState.phase === 'generating') return 'generating';
    if (runState.phase === 'verifying') return 'verifying';
    if (runState.phase === 'retrying') return 'retrying';
    if (runState.phase === 'failed') return 'failed';
    if (runState.phase === 'cancelled') return 'cancelled';
  }
  if (slot.reskinnedPath) {
    return slot.lastQaPass === false ? 'qa-warn' : 'qa-pass';
  }
  return 'original';
}

export function isSlotUnfinished(slot: TamiManifestSlot): boolean {
  return !slot.reskinnedPath || slot.lastQaPass === false;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file as data URL.'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read image file.'));
    };
    reader.readAsDataURL(file);
  });
}

function inferImageMimeFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/png';
}

export function localUploadToDataUrl(payload: LocalFileUploadPayload): string {
  const mime = payload.mime?.trim() || inferImageMimeFromName(payload.fileName);
  const cleaned = payload.bytesBase64.replace(/^data:[^;]+;base64,/i, '').trim();
  return `data:${mime};base64,${cleaned}`;
}

export function safeErrorMessage(
  err: unknown,
  extraSecrets: ReadonlyArray<string | undefined | null> = [],
): string {
  const raw = err instanceof Error ? err.message : String(err);
  return redactTamiSecrets(raw, extraSecrets);
}

export interface PublishDiffEntry {
  key: string;
  changed: boolean;
}

export function buildDiffEntries(
  slots: TamiManifestSlot[],
  uploadedKeys: string[],
): PublishDiffEntry[] {
  const uploadedSet = new Set(uploadedKeys);
  return slots.map((slot) => ({
    key: slot.key,
    changed: uploadedSet.has(slot.key),
  }));
}
