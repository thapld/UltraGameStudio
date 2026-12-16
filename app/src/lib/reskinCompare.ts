export type CompareMode = 'slider' | 'onion' | 'side-by-side';

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface AssetCompareMetadata {
  compareBeforePath: string | null;
  compareBeforeUrl: string | null;
  compareBeforeLabel: string | null;
  originalDimensions: ImageDimensions | null;
  afterDimensions: ImageDimensions | null;
}

export interface DimensionComparison {
  before: ImageDimensions | null;
  after: ImageDimensions | null;
  status: 'match' | 'mismatch' | 'unknown';
  exactPixelMatch: boolean;
  aspectRatioMismatch: boolean;
  pixelDelta: { width: number; height: number } | null;
  badgeText: string;
  warningText: string | null;
}

export const COMPARE_MIN_ZOOM = 0.1;
export const COMPARE_MAX_ZOOM = 16;
export const PIXEL_GRID_ZOOM_THRESHOLD = 4;
export const ONION_OPACITY_PRESETS = [0, 50, 100] as const;

const ASPECT_RATIO_EPSILON = 0.01;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function clampSliderPosition(value: number): number {
  return clamp(value, 0, 100, 50);
}

export function clampOnionOpacity(value: number): number {
  return clamp(value, 0, 100, 50);
}

export function clampCompareZoom(scale: number): number {
  return clamp(scale, COMPARE_MIN_ZOOM, COMPARE_MAX_ZOOM, 1);
}

export function zoomPercentage(scale: number): number {
  return Math.round(clampCompareZoom(scale) * 100);
}

export function shouldShowPixelGrid(scale: number): boolean {
  return Number.isFinite(scale) && scale >= PIXEL_GRID_ZOOM_THRESHOLD;
}

export function isDirectImageSource(source: string | null | undefined): boolean {
  if (!source) return false;
  return /^(?:https?:\/\/|data:image\/|blob:)/i.test(source.trim());
}

export function normalizeDimensions(
  input?: Partial<ImageDimensions> | null,
): ImageDimensions | null {
  if (!input) return null;
  const width = Number(input.width);
  const height = Number(input.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return {
    width: Math.round(width),
    height: Math.round(height),
  };
}

function formatSignedDelta(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

export function compareDimensions(
  beforeInput?: Partial<ImageDimensions> | null,
  afterInput?: Partial<ImageDimensions> | null,
): DimensionComparison {
  const before = normalizeDimensions(beforeInput);
  const after = normalizeDimensions(afterInput);

  if (before && after) {
    const pixelDelta = {
      width: after.width - before.width,
      height: after.height - before.height,
    };
    const exactPixelMatch = pixelDelta.width === 0 && pixelDelta.height === 0;
    const beforeRatio = before.width / before.height;
    const afterRatio = after.width / after.height;
    const aspectRatioMismatch = Math.abs(beforeRatio - afterRatio) > ASPECT_RATIO_EPSILON;
    const status = exactPixelMatch ? 'match' : 'mismatch';
    const badgeText = `Original ${before.width}×${before.height} vs New ${after.width}×${after.height}`;
    const warningText = exactPixelMatch
      ? null
      : `Pixel dimension mismatch warning (${formatSignedDelta(pixelDelta.width)}×${formatSignedDelta(pixelDelta.height)} px${aspectRatioMismatch ? ' · aspect ratio mismatch' : ''})`;

    return {
      before,
      after,
      status,
      exactPixelMatch,
      aspectRatioMismatch,
      pixelDelta,
      badgeText,
      warningText,
    };
  }

  const beforeLabel = before ? `${before.width}×${before.height}` : '?×?';
  const afterLabel = after ? `${after.width}×${after.height}` : '?×?';

  return {
    before,
    after,
    status: 'unknown',
    exactPixelMatch: false,
    aspectRatioMismatch: false,
    pixelDelta: null,
    badgeText: before || after
      ? `Original ${beforeLabel} vs New ${afterLabel}`
      : 'Unknown dimensions (Original ?×? vs New ?×?)',
    warningText: null,
  };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pathBasename(path: string): string | null {
  const cleaned = path.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  const base = idx === -1 ? cleaned : cleaned.slice(idx + 1);
  return base || null;
}

function dimensionsFromRecord(
  record: Record<string, unknown>,
  objectKey: string,
  widthKeys: string[],
  heightKeys: string[],
): ImageDimensions | null {
  const nested = record[objectKey];
  if (nested && typeof nested === 'object') {
    const dim = normalizeDimensions(nested as Partial<ImageDimensions>);
    if (dim) return dim;
  }
  for (let i = 0; i < widthKeys.length; i += 1) {
    const width = Number(record[widthKeys[i]]);
    const height = Number(record[heightKeys[i]]);
    const dim = normalizeDimensions({ width, height });
    if (dim) return dim;
  }
  return null;
}

export function extractCompareMetadataFromMeta(
  meta?: Record<string, unknown> | null,
): AssetCompareMetadata {
  if (!meta) {
    return {
      compareBeforePath: null,
      compareBeforeUrl: null,
      compareBeforeLabel: null,
      originalDimensions: null,
      afterDimensions: null,
    };
  }

  const compareBeforePath =
    nonEmptyString(meta.compareBeforePath) ??
    nonEmptyString(meta.originalPath) ??
    null;
  const compareBeforeUrl =
    nonEmptyString(meta.compareBeforeUrl) ??
    nonEmptyString(meta.originalUrl) ??
    null;
  const compareBeforeLabel =
    nonEmptyString(meta.compareBeforeLabel) ??
    (compareBeforePath ? pathBasename(compareBeforePath) : null);

  const originalDimensions = dimensionsFromRecord(
    meta,
    'originalSize',
    ['originalWidth', 'actualW', 'wantW'],
    ['originalHeight', 'actualH', 'wantH'],
  );

  const afterDimensions = dimensionsFromRecord(
    meta,
    'afterSize',
    ['reskinWidth', 'afterWidth', 'width'],
    ['reskinHeight', 'afterHeight', 'height'],
  );

  return {
    compareBeforePath,
    compareBeforeUrl,
    compareBeforeLabel,
    originalDimensions,
    afterDimensions,
  };
}

export function buildCompareMetaPatch(input: {
  compareBeforePath?: string | null;
  compareBeforeUrl?: string | null;
  compareBeforeLabel?: string | null;
  originalDimensions?: Partial<ImageDimensions> | null;
  afterDimensions?: Partial<ImageDimensions> | null;
}): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if ('compareBeforePath' in input) {
    patch.compareBeforePath = input.compareBeforePath ? input.compareBeforePath.trim() : undefined;
  }
  if ('compareBeforeUrl' in input) {
    patch.compareBeforeUrl = input.compareBeforeUrl ? input.compareBeforeUrl.trim() : undefined;
  }
  if ('compareBeforeLabel' in input) {
    patch.compareBeforeLabel = input.compareBeforeLabel ? input.compareBeforeLabel.trim() : undefined;
  }
  if ('originalDimensions' in input) {
    const norm = normalizeDimensions(input.originalDimensions);
    patch.originalWidth = norm?.width;
    patch.originalHeight = norm?.height;
  }
  if ('afterDimensions' in input) {
    const norm = normalizeDimensions(input.afterDimensions);
    patch.reskinWidth = norm?.width;
    patch.reskinHeight = norm?.height;
  }
  return patch;
}
