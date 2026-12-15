import {
  TAMI_CREDENTIALS_SECRET,
  readSecureRecord,
  secureStorageAllowsInlineFallback,
  secureStorageReadFailed,
  writeSecureRecord,
} from './secureStorage';
import {
  DEFAULT_TAMI_BASE_URL,
  TamiClient,
  normalizeTamiBaseUrl,
  redactTamiSecrets,
  type TamiGame,
} from './tamiClient';
import { tauriAvailable } from './tauri';

export const TAMI_SETTINGS_STORAGE_KEY = 'ultragamestudio.tami.v1';
export const TAMI_SETTINGS_REL_PATH = 'settings/tami.v1.json';

export interface TamiSettings {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  defaultGameSlug: string;
}

export interface PersistedTamiSettings {
  enabled: boolean;
  baseUrl: string;
  defaultGameSlug: string;
}

export interface TamiConnectionTestResult {
  ok: boolean;
  baseUrl: string;
  gameCount?: number;
  games?: TamiGame[];
  error?: string;
}

export const DEFAULT_TAMI_SETTINGS: TamiSettings = {
  enabled: true,
  baseUrl: DEFAULT_TAMI_BASE_URL,
  apiKey: '',
  defaultGameSlug: '',
};

let cachedDiskJson: string | null = null;

/** Test-only: clear in-memory disk cache between test cases. */
export function resetTamiSettingsForTests(): void {
  cachedDiskJson = null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stripTamiSettingsSecrets(
  value: unknown,
): PersistedTamiSettings {
  const source = isRecord(value) ? value : {};
  const enabled = source.enabled !== false;
  const baseUrl = normalizeTamiBaseUrl(
    typeof source.baseUrl === 'string' ? source.baseUrl : '',
  );
  const defaultGameSlug =
    typeof source.defaultGameSlug === 'string'
      ? source.defaultGameSlug.trim()
      : '';
  return {
    enabled,
    baseUrl,
    defaultGameSlug,
  };
}

function readRawTamiSettingsJson(): string | null {
  if (tauriAvailable() && cachedDiskJson !== null) {
    return cachedDiskJson;
  }
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(TAMI_SETTINGS_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function syncTamiDiskWrite(json: string): Promise<void> {
  if (!tauriAvailable()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('history_write_json', {
      relPath: TAMI_SETTINGS_REL_PATH,
      json,
    });
  } catch (err) {
    console.warn('[tamiSettings] disk write failed', err);
  }
}

export async function initializeTamiSettings(): Promise<void> {
  if (!tauriAvailable()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const disk = await invoke<string | null>('history_read_json', {
      relPath: TAMI_SETTINGS_REL_PATH,
    });
    if (disk != null) {
      const parsed = (() => {
        try {
          return JSON.parse(disk) as unknown;
        } catch {
          return null;
        }
      })();
      const sanitized = JSON.stringify(stripTamiSettingsSecrets(parsed));
      cachedDiskJson = sanitized;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(TAMI_SETTINGS_STORAGE_KEY, sanitized);
        } catch {
          /* ignore */
        }
      }
      if (sanitized !== disk) {
        await syncTamiDiskWrite(sanitized);
      }
      return;
    }
    const localRaw = readRawTamiSettingsJson();
    if (localRaw) {
      const parsed = (() => {
        try {
          return JSON.parse(localRaw) as unknown;
        } catch {
          return null;
        }
      })();
      const sanitized = JSON.stringify(stripTamiSettingsSecrets(parsed));
      cachedDiskJson = sanitized;
      await syncTamiDiskWrite(sanitized);
    }
  } catch (err) {
    console.warn('[tamiSettings] disk init failed', err);
  }
}

export function loadTamiSettings(): TamiSettings {
  const raw = readRawTamiSettingsJson();
  let parsed: Record<string, unknown> = {};
  if (raw) {
    try {
      const candidate = JSON.parse(raw) as unknown;
      if (isRecord(candidate)) parsed = candidate;
    } catch {
      parsed = {};
    }
  }
  const clean = stripTamiSettingsSecrets(parsed);

  let apiKey = '';
  if (!secureStorageReadFailed(TAMI_CREDENTIALS_SECRET)) {
    const record = readSecureRecord(TAMI_CREDENTIALS_SECRET);
    apiKey = record.apiKey?.trim() ?? '';
  }
  if (!apiKey && secureStorageAllowsInlineFallback(TAMI_CREDENTIALS_SECRET)) {
    for (const field of ['apiKey', 'token', 'bearerToken'] as const) {
      const inline = parsed[field];
      if (typeof inline === 'string' && inline.trim()) {
        apiKey = inline.trim();
        break;
      }
    }
  }

  return {
    ...clean,
    apiKey,
  };
}

export function saveTamiSettings(next: Partial<TamiSettings>): boolean {
  const current = loadTamiSettings();
  const merged: TamiSettings = {
    enabled: next.enabled ?? current.enabled,
    baseUrl: normalizeTamiBaseUrl(
      next.baseUrl !== undefined ? next.baseUrl : current.baseUrl,
    ),
    apiKey: (next.apiKey !== undefined ? next.apiKey : current.apiKey).trim(),
    defaultGameSlug: (
      next.defaultGameSlug !== undefined
        ? next.defaultGameSlug
        : current.defaultGameSlug
    ).trim(),
  };

  if (next.apiKey !== undefined) {
    if (secureStorageReadFailed(TAMI_CREDENTIALS_SECRET)) {
      return false;
    }
    const secretRecord: Record<string, string> = merged.apiKey
      ? { apiKey: merged.apiKey }
      : {};
    writeSecureRecord(TAMI_CREDENTIALS_SECRET, secretRecord);
  }

  const persisted = stripTamiSettingsSecrets(merged);
  const json = JSON.stringify(persisted);
  cachedDiskJson = json;

  if (tauriAvailable()) {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(TAMI_SETTINGS_STORAGE_KEY, json);
      }
    } catch {
      /* ignore mirror error in Tauri */
    }
    void syncTamiDiskWrite(json);
    return true;
  }

  try {
    if (typeof window === 'undefined') return false;
    window.localStorage.setItem(TAMI_SETTINGS_STORAGE_KEY, json);
    return true;
  } catch (err) {
    console.error('[tamiSettings] localStorage write failed', err);
    return false;
  }
}

export function tamiSettingsReady(
  settings: TamiSettings = loadTamiSettings(),
): boolean {
  return Boolean(
    settings.enabled &&
      settings.apiKey.trim() &&
      normalizeTamiBaseUrl(settings.baseUrl),
  );
}

export async function testTamiConnection(
  input: {
    apiKey?: string;
    baseUrl?: string;
    fetchFn?: typeof fetch;
  } = {},
): Promise<TamiConnectionTestResult> {
  const current = loadTamiSettings();
  const apiKey = (input.apiKey ?? current.apiKey).trim();
  const baseUrl = normalizeTamiBaseUrl(input.baseUrl ?? current.baseUrl);
  if (!apiKey) {
    return {
      ok: false,
      baseUrl,
      error: 'NO_API_KEY',
    };
  }
  const client = new TamiClient({
    apiKey,
    baseUrl,
    fetchFn: input.fetchFn,
  });
  try {
    const games = await client.listGames();
    return {
      ok: true,
      baseUrl,
      gameCount: games.length,
      games,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      baseUrl,
      error: redactTamiSecrets(msg, [apiKey]),
    };
  }
}
