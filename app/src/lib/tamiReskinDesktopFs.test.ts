import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryReskinFs } from './tamiReskinOrchestrator';

const tauriMocks = vi.hoisted(() => ({
  ensureDefaultWorkspaceDir: vi.fn<() => Promise<string | null>>(),
  tamiReskinFsMkdir: vi.fn<(rootDir: string, relPath: string) => Promise<void>>(),
  tamiReskinFsReadText: vi.fn<(rootDir: string, relPath: string) => Promise<string | null>>(),
  tamiReskinFsWriteText: vi.fn<(rootDir: string, relPath: string, content: string) => Promise<void>>(),
  tamiReskinFsReadBinary: vi.fn<(rootDir: string, relPath: string) => Promise<string | null>>(),
  tamiReskinFsWriteBinary: vi.fn<(rootDir: string, relPath: string, bytesBase64: string) => Promise<number>>(),
}));

vi.mock('./tauri', () => tauriMocks);

import {
  createTauriReskinFs,
  decodeReskinBase64ToBytes,
  encodeReskinBytesToBase64,
  extractReskinRelPath,
  readReskinFileAsDataUrl,
  resolveDefaultTamiReskinDir,
} from './tamiReskinDesktopFs';

describe('tamiReskinDesktopFs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractReskinRelPath', () => {
    it('extracts relative paths for POSIX and Windows separators', () => {
      expect(extractReskinRelPath('/Users/dev/game', '/Users/dev/game/.tami-reskin')).toBe('');
      expect(
        extractReskinRelPath('/Users/dev/game/', '/Users/dev/game/.tami-reskin/manifest.json'),
      ).toBe('manifest.json');
      expect(
        extractReskinRelPath(
          'C:\\Users\\dev\\game\\',
          'C:\\Users\\dev\\game\\.tami-reskin\\originals\\set-1\\icon.png',
        ),
      ).toBe('originals/set-1/icon.png');
    });

    it('rejects out-of-scope, traversal, and NUL-byte paths', () => {
      expect(() =>
        extractReskinRelPath('/Users/dev/game', '/Users/dev/game/src/index.ts'),
      ).toThrow(/TAMI_RESKIN_FS_OUT_OF_SCOPE/);
      expect(() =>
        extractReskinRelPath('/Users/dev/game', '/Users/dev/game/.tami-reskin/../secret.txt'),
      ).toThrow(/TAMI_RESKIN_FS_OUT_OF_SCOPE/);
      expect(() =>
        extractReskinRelPath('/Users/dev/game', '/Users/dev/other/.tami-reskin/manifest.json'),
      ).toThrow(/TAMI_RESKIN_FS_OUT_OF_SCOPE/);
      expect(() =>
        extractReskinRelPath('/Users/dev/game', '/Users/dev/game/.tami-reskin/bad\0.png'),
      ).toThrow(/TAMI_RESKIN_FS_OUT_OF_SCOPE/);
    });
  });

  describe('createTauriReskinFs', () => {
    it('delegates mkdir, text, and binary operations with relative paths', async () => {
      const rootDir = '/Users/dev/hero-clash';
      const texts = new Map<string, string>();
      const binaries = new Map<string, string>();

      tauriMocks.tamiReskinFsMkdir.mockResolvedValue(undefined);
      tauriMocks.tamiReskinFsWriteText.mockImplementation(async (_r, rel, content) => {
        texts.set(rel, content);
      });
      tauriMocks.tamiReskinFsReadText.mockImplementation(async (_r, rel) => {
        return texts.get(rel) ?? null;
      });
      tauriMocks.tamiReskinFsWriteBinary.mockImplementation(async (_r, rel, b64) => {
        binaries.set(rel, b64);
        return decodeReskinBase64ToBytes(b64).byteLength;
      });
      tauriMocks.tamiReskinFsReadBinary.mockImplementation(async (_r, rel) => {
        return binaries.get(rel) ?? null;
      });

      const fs = createTauriReskinFs(rootDir);
      await fs.mkdir(`${rootDir}/.tami-reskin/originals/set-1`);
      expect(tauriMocks.tamiReskinFsMkdir).toHaveBeenCalledWith(rootDir, 'originals/set-1');

      expect(await fs.readText(`${rootDir}/.tami-reskin/manifest.json`)).toBeNull();
      await fs.writeText(`${rootDir}/.tami-reskin/manifest.json`, '{"ok":true}');
      expect(await fs.readText(`${rootDir}/.tami-reskin/manifest.json`)).toBe('{"ok":true}');

      expect(await fs.readBinary(`${rootDir}/.tami-reskin/missing.png`)).toBeNull();

      // Large payload (> 128 KB) exercises chunked base64 without stack overflow
      const large = new Uint8Array(160 * 1024);
      for (let i = 0; i < large.length; i += 1) {
        large[i] = i % 251;
      }
      const written = await fs.writeBinary(
        `${rootDir}/.tami-reskin/originals/set-1/splash.png`,
        large,
      );
      expect(written).toBe(large.byteLength);

      const loaded = await fs.readBinary(
        `${rootDir}/.tami-reskin/originals/set-1/splash.png`,
      );
      expect(loaded).not.toBeNull();
      expect(Array.from(loaded!.slice(0, 64))).toEqual(Array.from(large.slice(0, 64)));
      expect(loaded!.byteLength).toBe(large.byteLength);
    });

    it('chunked base64 helper works identically without Buffer', () => {
      const sample = new Uint8Array(40_000);
      for (let i = 0; i < sample.length; i += 1) sample[i] = (i * 7) & 0xff;
      const b64 = encodeReskinBytesToBase64(sample);
      const roundTripped = decodeReskinBase64ToBytes(b64);
      expect(roundTripped.byteLength).toBe(sample.byteLength);
      expect(roundTripped[39_999]).toBe(sample[39_999]);
    });
  });

  describe('readReskinFileAsDataUrl', () => {
    it('returns data URL with inferred MIME or null when missing/empty', async () => {
      const fs = createMemoryReskinFs();
      expect(await readReskinFileAsDataUrl(fs, '/ws/.tami-reskin/missing.png')).toBeNull();

      await fs.writeBinary('/ws/.tami-reskin/empty.png', new Uint8Array(0));
      expect(await readReskinFileAsDataUrl(fs, '/ws/.tami-reskin/empty.png')).toBeNull();

      await fs.writeBinary('/ws/.tami-reskin/a.bin', new Uint8Array([1, 2, 3]));
      const jpgUrl = await readReskinFileAsDataUrl(fs, '/ws/.tami-reskin/a.bin', 'jpg');
      expect(jpgUrl).toMatch(/^data:image\/jpeg;base64,/);

      await fs.writeBinary('/ws/.tami-reskin/b.webp', new Uint8Array([4, 5, 6]));
      const webpUrl = await readReskinFileAsDataUrl(fs, '/ws/.tami-reskin/b.webp');
      expect(webpUrl).toMatch(/^data:image\/webp;base64,/);
    });
  });

  describe('resolveDefaultTamiReskinDir', () => {
    it('resolves per-game subdirectory under default workspace and sanitizes slug', async () => {
      tauriMocks.ensureDefaultWorkspaceDir.mockResolvedValue('/Users/dev/UltraGameStudio');
      expect(await resolveDefaultTamiReskinDir('hero-clash')).toBe(
        '/Users/dev/UltraGameStudio/tami-reskin/hero-clash',
      );
      expect(await resolveDefaultTamiReskinDir('../evil slug/../../x')).toBe(
        '/Users/dev/UltraGameStudio/tami-reskin/evil-slug-x',
      );
      expect(await resolveDefaultTamiReskinDir('..')).toBe(
        '/Users/dev/UltraGameStudio/tami-reskin/default-game',
      );

      tauriMocks.ensureDefaultWorkspaceDir.mockResolvedValue('C:\\UltraGameStudio');
      expect(await resolveDefaultTamiReskinDir('tower_defense')).toBe(
        'C:\\UltraGameStudio\\tami-reskin\\tower_defense',
      );

      tauriMocks.ensureDefaultWorkspaceDir.mockResolvedValue(null);
      expect(await resolveDefaultTamiReskinDir('hero-clash')).toBeNull();
    });
  });
});
