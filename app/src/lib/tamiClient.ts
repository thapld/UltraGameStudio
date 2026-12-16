import { createTraceId, redactLogSecrets } from './traceId';

export const DEFAULT_TAMI_BASE_URL = 'https://tami.demover.site';

export const TAMI_FILE_UPLOAD_MAX_BYTES = 24 * 1024 * 1024;
export const TAMI_ZIP_IMPORT_MAX_BYTES = 28 * 1024 * 1024;
export const TAMI_ITEM_ART_MAX_BYTES = 5 * 1024 * 1024;

export const TAMI_ALLOWED_EXTENSIONS = [
  'png',
  'jpg',
  'webp',
  'gif',
  'svg',
  'bmp',
  'tiff',
  'avif',
  'ico',
] as const;

export type TamiAllowedExtension = (typeof TAMI_ALLOWED_EXTENSIONS)[number];

export const TAMI_REQUIRED_SLOTS = {
  icon: { width: 512, height: 512 },
  logo: { width: 1024, height: 512 },
  splash: { width: 1080, height: 1920 },
  banner_home: { width: 1200, height: 630 },
  maintenance_art: { width: 800, height: 600 },
} as const;

export interface TamiGame {
  id?: string;
  slug: string;
  name: string;
  [key: string]: unknown;
}

export interface TamiArtSet {
  setId: string;
  id?: string;
  gameSlug?: string;
  name?: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface TamiArtSlot {
  key: string;
  present: boolean;
  bytes: number;
  actualW: number | null;
  actualH: number | null;
  wantW: number | null;
  wantH: number | null;
  sha256: string | null;
  kind: string | null;
  custom: boolean;
  previewUrl: string;
}

export interface TamiItemArtBackupRequest {
  gameSlug: string;
  itemId: string;
  slot: string;
  ext: string;
  relativePath: string;
  bytes: Uint8Array;
}

export type TamiItemArtBackupWriter = (
  request: TamiItemArtBackupRequest,
) => Promise<{ path: string; bytesWritten: number }>;

export interface TamiClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export class TamiClientError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly traceId?: string;

  constructor(
    message: string,
    opts?: { status?: number; code?: string; traceId?: string },
  ) {
    super(redactTamiSecrets(message));
    this.name = 'TamiClientError';
    this.status = opts?.status;
    this.code = opts?.code;
    this.traceId = opts?.traceId;
  }
}

export function normalizeTamiBaseUrl(raw?: string | null): string {
  const trimmed = raw?.trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_TAMI_BASE_URL;
}

export function redactTamiSecrets(
  input: string,
  extraSecrets: ReadonlyArray<string | undefined | null> = [],
): string {
  return redactLogSecrets(input, extraSecrets);
}

export function estimateBase64ByteLength(base64: string): number {
  const cleaned = base64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function stripDataUrlPrefix(value: string): string {
  return value.replace(/^data:[^;]+;base64,/i, '').trim();
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const raw = stripDataUrlPrefix(base64).replace(/\s+/g, '');
  if (!raw) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(raw, 'base64'));
  }
  const binary = atob(raw);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function normalizeExt(raw?: string | null): TamiAllowedExtension | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/^\./, '');
  if (!cleaned) return undefined;
  const normalized = cleaned === 'jpeg' ? 'jpg' : cleaned;
  if (
    !(TAMI_ALLOWED_EXTENSIONS as readonly string[]).includes(normalized)
  ) {
    throw new TamiClientError(
      `Unsupported Tami art extension "${cleaned}". Allowed: ${TAMI_ALLOWED_EXTENSIONS.join(', ')}.`,
      { code: 'UNSUPPORTED_EXTENSION' },
    );
  }
  return normalized as TamiAllowedExtension;
}

function extFromContentType(contentType: string): string {
  const lower = contentType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('avif')) return 'avif';
  return 'png';
}

function optionalPositiveInt(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Filter Tami Art Set slots per Trap #1 contract:
 * - Slot identifier is `slot.key` (never `logicalKey`).
 * - Drop any slot where `present !== true`, `bytes <= 0`, or `previewUrl` is empty.
 * - Never fabricate a URL from `key` or `logicalKey`.
 */
export function filterPresentArtSlotsWithReport(rawSlots: unknown): {
  slots: TamiArtSlot[];
  skippedCount: number;
} {
  if (!Array.isArray(rawSlots)) return { slots: [], skippedCount: 0 };
  const out: TamiArtSlot[] = [];
  let skippedCount = 0;
  for (const item of rawSlots) {
    if (!isRecord(item)) {
      skippedCount += 1;
      continue;
    }
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    const present = item.present === true;
    const bytes = Number(item.bytes);
    const previewUrl =
      (typeof item.previewUrl === 'string' && item.previewUrl.trim()) ||
      (typeof item.url === 'string' && item.url.trim()) ||
      '';
    if (!key || !present || !Number.isFinite(bytes) || bytes <= 0 || !previewUrl) {
      skippedCount += 1;
      continue;
    }
    out.push({
      key,
      present: true,
      bytes,
      actualW: optionalPositiveInt(item.actualW),
      actualH: optionalPositiveInt(item.actualH),
      wantW: optionalPositiveInt(item.wantW),
      wantH: optionalPositiveInt(item.wantH),
      sha256:
        typeof item.sha256 === 'string' && item.sha256.trim()
          ? item.sha256.trim()
          : null,
      kind:
        typeof item.kind === 'string' && item.kind.trim()
          ? item.kind.trim()
          : null,
      custom: item.custom === true,
      previewUrl,
    });
  }
  return { slots: out, skippedCount };
}

export function filterPresentArtSlots(rawSlots: unknown): TamiArtSlot[] {
  return filterPresentArtSlotsWithReport(rawSlots).slots;
}

function normalizeArtSetRecord(
  raw: unknown,
  defaultStatus: 'draft' | 'active' = 'draft',
): TamiArtSet {
  if (!isRecord(raw)) {
    throw new TamiClientError('Invalid Tami art set payload.', {
      code: 'INVALID_RESPONSE',
    });
  }
  const rec = isRecord(raw.artSet)
    ? raw.artSet
    : isRecord(raw.set)
      ? raw.set
      : raw;
  const setId =
    (typeof rec.setId === 'string' && rec.setId.trim()) ||
    (typeof rec.id === 'string' && rec.id.trim()) ||
    '';
  if (!setId) {
    throw new TamiClientError('Tami art set response is missing setId.', {
      code: 'INVALID_RESPONSE',
    });
  }
  const status =
    typeof rec.status === 'string' && rec.status.trim()
      ? rec.status.trim()
      : rec.activeForTenant === true ||
          rec.activeForPlatform === true ||
          defaultStatus === 'active'
        ? 'active'
        : 'draft';
  return {
    ...rec,
    setId,
    status,
  };
}

async function resolveDefaultFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  traceId?: string,
): Promise<Response> {
  if (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>)
  ) {
    const { tauriFetch } = await import('./tauri');
    return tauriFetch(input, init, traceId ? { traceId } : undefined);
  }
  return fetch(input, init);
}

function sanitizeSafeSegment(segment: string): string {
  const cleaned = segment
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '');
  return cleaned || 'unknown';
}

function extractExistingItemArtCandidate(
  data: unknown,
  slot: string,
): { previewUrl?: string; contentBase64?: string; ext?: string } | null {
  if (!isRecord(data)) return null;
  const checkEntry = (
    entry: unknown,
  ): { previewUrl?: string; contentBase64?: string; ext?: string } | null => {
    if (!isRecord(entry)) return null;
    if (entry.present === false) return null;
    const previewUrl =
      (typeof entry.previewUrl === 'string' && entry.previewUrl.trim()) ||
      (typeof entry.url === 'string' && entry.url.trim()) ||
      undefined;
    const contentBase64 =
      (typeof entry.contentBase64 === 'string' && entry.contentBase64.trim()) ||
      (typeof entry.base64 === 'string' && entry.base64.trim()) ||
      undefined;
    const ext =
      typeof entry.ext === 'string' && entry.ext.trim()
        ? entry.ext.trim()
        : undefined;
    if (!previewUrl && !contentBase64) return null;
    return { previewUrl, contentBase64, ext };
  };

  if (isRecord(data.slots) && slot in data.slots) {
    return checkEntry(data.slots[slot]);
  }
  if (Array.isArray(data.slots)) {
    const match = data.slots.find(
      (item) =>
        isRecord(item) &&
        ((typeof item.key === 'string' && item.key === slot) ||
          (typeof item.slot === 'string' && item.slot === slot)),
    );
    if (match) return checkEntry(match);
  }
  if (isRecord(data.art) && slot in data.art) {
    return checkEntry(data.art[slot]);
  }
  if (slot in data) {
    return checkEntry(data[slot]);
  }
  return checkEntry(data);
}

export class TamiClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn?: typeof fetch;

  constructor(options: TamiClientOptions = {}) {
    this.baseUrl = normalizeTamiBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey?.trim() ?? '';
    this.fetchFn = options.fetchFn;
  }

  private dispatchFetch(
    url: string,
    init: RequestInit,
    traceId: string,
  ): Promise<Response> {
    if (this.fetchFn) {
      return this.fetchFn(url, init);
    }
    return resolveDefaultFetch(url, init, traceId);
  }

  private redact(text: string): string {
    return redactTamiSecrets(text, [this.apiKey]);
  }

  private requireApiKey(): string {
    if (!this.apiKey) {
      throw new TamiClientError('Tami Studio API key is not configured.', {
        code: 'NO_API_KEY',
      });
    }
    return this.apiKey;
  }

  private resolveUrl(pathOrUrl: string): string {
    const trimmed = pathOrUrl.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return `${this.baseUrl}${path}`;
  }

  private async adminRequest<T>(
    path: string,
    init: {
      method?: string;
      body?: BodyInit;
      headers?: Record<string, string>;
      allowNotFoundNull?: boolean;
    } = {},
  ): Promise<T> {
    const apiKey = this.requireApiKey();
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${apiKey}`);
    if (init.headers) {
      for (const [k, v] of Object.entries(init.headers)) {
        if (k.toLowerCase() === 'x-tenant') continue;
        headers.set(k, v);
      }
    }

    const url = this.resolveUrl(path);
    const traceId = createTraceId('tami');
    let response: Response;
    try {
      response = await this.dispatchFetch(
        url,
        {
          method: init.method ?? 'GET',
          headers,
          body: init.body,
        },
        traceId,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new TamiClientError(
        this.redact(`Tami request failed: ${msg} [trace=${traceId}]`),
        {
          code: 'NETWORK_ERROR',
          traceId,
        },
      );
    }

    if (init.allowNotFoundNull && response.status === 404) {
      return null as T;
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        if (!response.ok) {
          throw new TamiClientError(
            this.redact(
              `Tami HTTP ${response.status}: ${rawText.slice(0, 300)} [trace=${traceId}]`,
            ),
            { status: response.status, code: 'HTTP_ERROR', traceId },
          );
        }
        throw new TamiClientError(
          this.redact(
            `Invalid JSON from Tami (${response.status}). [trace=${traceId}]`,
          ),
          { status: response.status, code: 'INVALID_JSON', traceId },
        );
      }
    }

    if (isRecord(parsed) && parsed.success === false) {
      const errMsg =
        (typeof parsed.error === 'string' && parsed.error) ||
        (isRecord(parsed.error) && typeof parsed.error.message === 'string'
          ? parsed.error.message
          : '') ||
        (typeof parsed.message === 'string' && parsed.message) ||
        `HTTP ${response.status}`;
      const errCode =
        (typeof parsed.code === 'string' && parsed.code) ||
        (isRecord(parsed.error) && typeof parsed.error.code === 'string'
          ? parsed.error.code
          : undefined);
      throw new TamiClientError(this.redact(`${errMsg} [trace=${traceId}]`), {
        status: response.status,
        code: errCode ?? 'TAMI_API_ERROR',
        traceId,
      });
    }

    if (!response.ok) {
      const detail =
        (isRecord(parsed) && typeof parsed.message === 'string' && parsed.message) ||
        rawText.slice(0, 300) ||
        response.statusText;
      throw new TamiClientError(
        this.redact(`Tami HTTP ${response.status}: ${detail} [trace=${traceId}]`),
        { status: response.status, code: 'HTTP_ERROR', traceId },
      );
    }

    if (isRecord(parsed) && 'success' in parsed && 'data' in parsed) {
      return parsed.data as T;
    }
    return parsed as T;
  }

  /**
   * Fetch a public asset URL (`/a/*` or CDN) WITHOUT `Authorization` or `X-Tenant`.
   */
  async downloadPublicAsset(
    urlOrPath: string,
  ): Promise<{ bytes: Uint8Array; contentType: string; byteLength: number; url: string }> {
    const trimmed = urlOrPath.trim();
    if (!trimmed) {
      throw new TamiClientError('Asset previewUrl is empty.', {
        code: 'EMPTY_ASSET_URL',
      });
    }
    const url = this.resolveUrl(trimmed);
    const traceId = createTraceId('tami');
    let response: Response;
    try {
      response = await this.dispatchFetch(
        url,
        {
          method: 'GET',
        },
        traceId,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      throw new TamiClientError(
        this.redact(`Failed to download public asset: ${msg} [trace=${traceId}]`),
        { code: 'NETWORK_ERROR', traceId },
      );
    }
    if (!response.ok) {
      throw new TamiClientError(
        this.redact(
          `Asset download HTTP ${response.status} for ${url} [trace=${traceId}]`,
        ),
        { status: response.status, code: 'ASSET_DOWNLOAD_FAILED', traceId },
      );
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new TamiClientError(
        this.redact(
          `Downloaded empty asset (0 bytes) from ${url} [trace=${traceId}]`,
        ),
        {
          code: 'EMPTY_ASSET_BODY',
          traceId,
        },
      );
    }
    return {
      bytes: buf,
      contentType: response.headers.get('content-type') ?? 'image/png',
      byteLength: buf.byteLength,
      url,
    };
  }

  async listGames(): Promise<TamiGame[]> {
    const data = await this.adminRequest<unknown>('/api/v1/admin/games');
    if (Array.isArray(data)) return data as TamiGame[];
    if (isRecord(data) && Array.isArray(data.items)) {
      return data.items as TamiGame[];
    }
    if (isRecord(data) && Array.isArray(data.games)) {
      return data.games as TamiGame[];
    }
    return [];
  }

  async listArtSets(gameSlug: string): Promise<TamiArtSet[]> {
    const slug = gameSlug.trim();
    if (!slug) {
      throw new TamiClientError('gameSlug is required.', {
        code: 'MISSING_GAME_SLUG',
      });
    }
    const data = await this.adminRequest<unknown>(
      `/api/v1/admin/art/sets?game=${encodeURIComponent(slug)}`,
    );
    const rows = Array.isArray(data)
      ? data
      : isRecord(data) && Array.isArray(data.items)
        ? data.items
        : isRecord(data) && Array.isArray(data.sets)
          ? data.sets
          : [];
    return rows.map((row) => normalizeArtSetRecord(row));
  }

  async getActiveArtSet(gameSlug: string): Promise<TamiArtSet | null> {
    const slug = gameSlug.trim();
    if (!slug) {
      throw new TamiClientError('gameSlug is required.', {
        code: 'MISSING_GAME_SLUG',
      });
    }
    const data = await this.adminRequest<unknown>(
      `/api/v1/admin/art/active?game=${encodeURIComponent(slug)}`,
      { allowNotFoundNull: true },
    );
    if (!data) return null;
    return normalizeArtSetRecord(data, 'active');
  }

  async listArtSlotsWithReport(setId: string): Promise<{
    slots: TamiArtSlot[];
    skippedCount: number;
  }> {
    const cleanId = setId.trim();
    if (!cleanId) {
      throw new TamiClientError('setId is required.', {
        code: 'MISSING_SET_ID',
      });
    }
    const data = await this.adminRequest<unknown>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/slots`,
    );
    const rawSlots = Array.isArray(data)
      ? data
      : isRecord(data) && Array.isArray(data.slots)
        ? data.slots
        : [];
    return filterPresentArtSlotsWithReport(rawSlots);
  }

  async listArtSlots(setId: string): Promise<TamiArtSlot[]> {
    const report = await this.listArtSlotsWithReport(setId);
    return report.slots;
  }

  async cloneArtSet(setId: string, name?: string): Promise<TamiArtSet> {
    const cleanId = setId.trim();
    if (!cleanId) {
      throw new TamiClientError('setId is required.', {
        code: 'MISSING_SET_ID',
      });
    }
    const body: Record<string, unknown> = {};
    if (name?.trim()) body.name = name.trim();
    const data = await this.adminRequest<unknown>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/clone`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    return normalizeArtSetRecord(data);
  }

  async createDraftArtSet(gameSlug: string, name: string): Promise<TamiArtSet> {
    const slug = gameSlug.trim();
    const cleanName = name.trim();
    if (!slug || !cleanName) {
      throw new TamiClientError('gameSlug and name are required.', {
        code: 'INVALID_PARAMS',
      });
    }
    const data = await this.adminRequest<unknown>('/api/v1/admin/art/sets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameSlug: slug, name: cleanName }),
    });
    return normalizeArtSetRecord(data);
  }

  async uploadArtFile(
    setId: string,
    payload: { logicalKey: string; base64: string; ext?: string },
  ): Promise<Record<string, unknown>> {
    const cleanId = setId.trim();
    const logicalKey = payload.logicalKey.trim();
    const base64 = stripDataUrlPrefix(payload.base64);
    if (!cleanId || !logicalKey || !base64) {
      throw new TamiClientError('setId, logicalKey, and base64 are required.', {
        code: 'INVALID_PARAMS',
      });
    }
    const byteLength = estimateBase64ByteLength(base64);
    if (byteLength <= 0 || byteLength > TAMI_FILE_UPLOAD_MAX_BYTES) {
      throw new TamiClientError(
        `Art file exceeds 24 MB limit (${byteLength} bytes).`,
        { code: 'PAYLOAD_TOO_LARGE' },
      );
    }
    const ext = normalizeExt(payload.ext);
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          logicalKey,
          base64,
          ...(ext ? { ext } : {}),
        }),
      },
    );
    return data ?? {};
  }

  async importArtZip(
    setId: string,
    zipPayload: Uint8Array | ArrayBuffer | { base64: string } | string,
    dimensionPolicy = 'strict_exact',
  ): Promise<Record<string, unknown>> {
    const cleanId = setId.trim();
    if (!cleanId) {
      throw new TamiClientError('setId is required.', {
        code: 'MISSING_SET_ID',
      });
    }
    let body: BodyInit;
    let headers: Record<string, string>;
    let byteLength: number;

    if (zipPayload instanceof Uint8Array) {
      byteLength = zipPayload.byteLength;
      headers = { 'Content-Type': 'application/zip' };
      body = new Blob([zipPayload.slice().buffer]);
    } else if (zipPayload instanceof ArrayBuffer) {
      byteLength = zipPayload.byteLength;
      headers = { 'Content-Type': 'application/zip' };
      body = new Blob([zipPayload.slice(0)]);
    } else {
      const b64 = stripDataUrlPrefix(
        typeof zipPayload === 'string' ? zipPayload : zipPayload.base64,
      );
      byteLength = estimateBase64ByteLength(b64);
      headers = { 'Content-Type': 'application/json' };
      body = JSON.stringify({ base64: b64 });
    }

    if (byteLength <= 0 || byteLength > TAMI_ZIP_IMPORT_MAX_BYTES) {
      throw new TamiClientError(
        `ZIP import payload exceeds 28 MB limit (${byteLength} bytes).`,
        { code: 'PAYLOAD_TOO_LARGE' },
      );
    }

    const query = `dimensionPolicy=${encodeURIComponent(dimensionPolicy)}`;
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/import-zip?${query}`,
      {
        method: 'POST',
        headers,
        body,
      },
    );
    return data ?? {};
  }

  async previewArtSet(
    setId: string,
    gameSlug: string,
  ): Promise<Record<string, unknown>> {
    const cleanId = setId.trim();
    const slug = gameSlug.trim();
    if (!cleanId || !slug) {
      throw new TamiClientError('setId and gameSlug are required.', {
        code: 'INVALID_PARAMS',
      });
    }
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/preview?game=${encodeURIComponent(slug)}`,
    );
    return data ?? {};
  }

  async deleteArtSet(setId: string): Promise<Record<string, unknown>> {
    const cleanId = setId.trim();
    if (!cleanId) {
      throw new TamiClientError('setId is required.', {
        code: 'MISSING_SET_ID',
      });
    }
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}`,
      { method: 'DELETE' },
    );
    return data ?? {};
  }

  async activateArtSet(
    setId: string,
    options: { gameSlug: string; reason?: string; confirmLiveActivate: boolean },
  ): Promise<Record<string, unknown>> {
    if (options.confirmLiveActivate !== true) {
      throw new TamiClientError(
        'Refusing live Tami Art Set activation without confirmLiveActivate: true.',
        { code: 'LIVE_ACTIVATE_CONFIRMATION_REQUIRED' },
      );
    }
    const cleanId = setId.trim();
    const slug = options.gameSlug.trim();
    if (!cleanId || !slug) {
      throw new TamiClientError('setId and gameSlug are required.', {
        code: 'INVALID_PARAMS',
      });
    }
    const body: Record<string, unknown> = { gameSlug: slug };
    if (options.reason?.trim()) body.reason = options.reason.trim();
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/art/sets/${encodeURIComponent(cleanId)}/activate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    return data ?? {};
  }

  async getItemArt(
    itemId: string,
    gameSlug: string,
  ): Promise<Record<string, unknown>> {
    const cleanItem = itemId.trim();
    const slug = gameSlug.trim();
    if (!cleanItem || !slug) {
      throw new TamiClientError('itemId and gameSlug are required.', {
        code: 'INVALID_PARAMS',
      });
    }
    const data = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/items/${encodeURIComponent(cleanItem)}/art?game=${encodeURIComponent(slug)}`,
      { allowNotFoundNull: true },
    );
    return data ?? {};
  }

  async uploadItemArt(
    itemId: string,
    options: {
      gameSlug: string;
      slot?: string;
      contentBase64: string;
      ext?: 'png' | 'jpg' | 'jpeg';
      writeBackup?: TamiItemArtBackupWriter;
    },
  ): Promise<{
    result: Record<string, unknown>;
    backupPath: string | null;
    backupBytes: number;
  }> {
    const cleanItem = itemId.trim();
    const slug = options.gameSlug.trim();
    const slot = (options.slot?.trim() || 'icon');
    const contentBase64 = stripDataUrlPrefix(options.contentBase64);
    if (!cleanItem || !slug || !contentBase64) {
      throw new TamiClientError(
        'itemId, gameSlug, and contentBase64 are required.',
        { code: 'INVALID_PARAMS' },
      );
    }

    const byteLength = estimateBase64ByteLength(contentBase64);
    if (byteLength <= 0 || byteLength > TAMI_ITEM_ART_MAX_BYTES) {
      throw new TamiClientError(
        `Item art exceeds 5 MB limit (${byteLength} bytes).`,
        { code: 'PAYLOAD_TOO_LARGE' },
      );
    }

    let ext: 'png' | 'jpg' | undefined;
    if (options.ext) {
      const normalized = options.ext.toLowerCase() === 'jpeg' ? 'jpg' : options.ext.toLowerCase();
      if (normalized !== 'png' && normalized !== 'jpg') {
        throw new TamiClientError(
          `Unsupported item art extension "${options.ext}". Allowed: png, jpg.`,
          { code: 'UNSUPPORTED_EXTENSION' },
        );
      }
      ext = normalized;
    }

    // Mandatory pre-overwrite check & verified >0 bytes local backup.
    const existingData = await this.getItemArt(cleanItem, slug);
    const existing = extractExistingItemArtCandidate(existingData, slot);
    let backupPath: string | null = null;
    let backupBytes = 0;

    if (existing) {
      if (!options.writeBackup) {
        throw new TamiClientError(
          `Refusing to overwrite existing item_art for ${slug}/${cleanItem}/${slot} without a verified local backup writer.`,
          { code: 'ITEM_ART_BACKUP_REQUIRED' },
        );
      }
      let existingBytes: Uint8Array;
      let existingExt = existing.ext ?? 'png';
      if (existing.previewUrl) {
        const downloaded = await this.downloadPublicAsset(existing.previewUrl);
        existingBytes = downloaded.bytes;
        if (!existing.ext) {
          existingExt = extFromContentType(downloaded.contentType);
        }
      } else if (existing.contentBase64) {
        existingBytes = decodeBase64Bytes(existing.contentBase64);
      } else {
        existingBytes = new Uint8Array(0);
      }
      if (existingBytes.byteLength <= 0) {
        throw new TamiClientError(
          `Existing item_art backup verification failed: downloaded 0 bytes for ${slug}/${cleanItem}/${slot}.`,
          { code: 'ITEM_ART_BACKUP_EMPTY' },
        );
      }
      const relativePath = `.tami-reskin/backups/items/${sanitizeSafeSegment(slug)}/${sanitizeSafeSegment(cleanItem)}/${sanitizeSafeSegment(slot)}-${Date.now()}.${sanitizeSafeSegment(existingExt)}`;
      const written = await options.writeBackup({
        gameSlug: slug,
        itemId: cleanItem,
        slot,
        ext: existingExt,
        relativePath,
        bytes: existingBytes,
      });
      if (!written || !Number.isFinite(written.bytesWritten) || written.bytesWritten <= 0) {
        throw new TamiClientError(
          `Existing item_art backup verification failed: wrote ${written?.bytesWritten ?? 0} bytes.`,
          { code: 'ITEM_ART_BACKUP_FAILED' },
        );
      }
      backupPath = written.path;
      backupBytes = written.bytesWritten;
    }

    const result = await this.adminRequest<Record<string, unknown>>(
      `/api/v1/admin/items/${encodeURIComponent(cleanItem)}/art/${encodeURIComponent(slot)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameSlug: slug,
          contentBase64,
          ...(ext ? { ext } : {}),
        }),
      },
    );

    return {
      result: result ?? {},
      backupPath,
      backupBytes,
    };
  }
}
