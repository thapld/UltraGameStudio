import {
  ensureDefaultWorkspaceDir,
  tamiReskinFsMkdir,
  tamiReskinFsReadBinary,
  tamiReskinFsReadText,
  tamiReskinFsWriteBinary,
  tamiReskinFsWriteText,
} from './tauri';
import type { ReskinFsAdapter } from './tamiReskinOrchestrator';

const RESKIN_DIR_NAME = '.tami-reskin';
const BASE64_CHUNK_SIZE = 0x4000;

function normalizePosixSeparators(input: string): string {
  return input.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');
}

/**
 * Encode bytes to base64 using bounded chunks so large payloads never overflow
 * the JS argument stack (`String.fromCharCode(...largeBytes)`).
 */
export function encodeReskinBytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const end = Math.min(i + BASE64_CHUNK_SIZE, bytes.length);
    let chunk = '';
    for (let j = i; j < end; j += 1) {
      chunk += String.fromCharCode(bytes[j]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

export function decodeReskinBase64ToBytes(base64: string): Uint8Array {
  const raw = base64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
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

/**
 * Extract the relative path inside `<rootDir>/.tami-reskin`.
 * Throws `TAMI_RESKIN_FS_OUT_OF_SCOPE` if `targetPath` is outside `.tami-reskin`
 * or contains traversal (`..`) / NUL bytes.
 */
export function extractReskinRelPath(rootDir: string, targetPath: string): string {
  if (!rootDir || !rootDir.trim() || rootDir.includes('\0') || targetPath.includes('\0')) {
    throw new Error('TAMI_RESKIN_FS_OUT_OF_SCOPE: invalid root or target path');
  }

  const normalizedRoot = normalizePosixSeparators(rootDir.trim());
  const normalizedTarget = normalizePosixSeparators(targetPath.trim());
  const base = normalizedRoot === '/' ? `/${RESKIN_DIR_NAME}` : `${normalizedRoot}/${RESKIN_DIR_NAME}`;

  const rawSegs = normalizedTarget.split('/');
  if (rawSegs.some((seg) => seg === '..')) {
    throw new Error('TAMI_RESKIN_FS_OUT_OF_SCOPE: path traversal is not allowed');
  }

  if (normalizedTarget === base) {
    return '';
  }

  const prefix = `${base}/`;
  if (!normalizedTarget.startsWith(prefix)) {
    throw new Error(
      `TAMI_RESKIN_FS_OUT_OF_SCOPE: "${targetPath}" is outside "${base}"`,
    );
  }

  const rel = normalizedTarget.slice(prefix.length);
  const cleanSegments = rel
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.');
  if (cleanSegments.some((seg) => seg === '..')) {
    throw new Error('TAMI_RESKIN_FS_OUT_OF_SCOPE: path traversal is not allowed');
  }

  return cleanSegments.join('/');
}

export function createTauriReskinFs(rootDir: string): ReskinFsAdapter {
  return {
    async mkdir(dirPath: string): Promise<void> {
      const rel = extractReskinRelPath(rootDir, dirPath);
      await tamiReskinFsMkdir(rootDir, rel);
    },
    async readText(filePath: string): Promise<string | null> {
      const rel = extractReskinRelPath(rootDir, filePath);
      return tamiReskinFsReadText(rootDir, rel);
    },
    async writeText(filePath: string, content: string): Promise<void> {
      const rel = extractReskinRelPath(rootDir, filePath);
      await tamiReskinFsWriteText(rootDir, rel, content);
    },
    async readBinary(filePath: string): Promise<Uint8Array | null> {
      const rel = extractReskinRelPath(rootDir, filePath);
      const encoded = await tamiReskinFsReadBinary(rootDir, rel);
      if (encoded === null) return null;
      return decodeReskinBase64ToBytes(encoded);
    },
    async writeBinary(filePath: string, bytes: Uint8Array): Promise<number> {
      const rel = extractReskinRelPath(rootDir, filePath);
      const encoded = encodeReskinBytesToBase64(bytes);
      return tamiReskinFsWriteBinary(rootDir, rel, encoded);
    },
  };
}

function mimeFromExtOrPath(filePath: string, ext?: string): string {
  const rawExt = (
    ext?.trim() ||
    /\.([a-z0-9]+)$/i.exec(filePath.trim())?.[1] ||
    'png'
  )
    .toLowerCase()
    .replace(/^\./, '');
  switch (rawExt) {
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

export async function readReskinFileAsDataUrl(
  fs: ReskinFsAdapter,
  filePath: string,
  ext?: string,
): Promise<string | null> {
  const bytes = await fs.readBinary(filePath);
  if (!bytes || bytes.byteLength === 0) return null;
  const mime = mimeFromExtOrPath(filePath, ext);
  return `data:${mime};base64,${encodeReskinBytesToBase64(bytes)}`;
}

function sanitizeGameSlug(gameSlug: string): string {
  const cleaned = gameSlug
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return cleaned || 'default-game';
}

export async function resolveDefaultTamiReskinDir(
  gameSlug: string,
): Promise<string | null> {
  const baseDir = await ensureDefaultWorkspaceDir();
  if (!baseDir) return null;
  const safeSlug = sanitizeGameSlug(gameSlug);
  const useBackslash = baseDir.includes('\\') && !baseDir.includes('/');
  const sep = useBackslash ? '\\' : '/';
  const trimmedBase = baseDir.replace(/[/\\]+$/, '');
  return `${trimmedBase}${sep}tami-reskin${sep}${safeSlug}`;
}
