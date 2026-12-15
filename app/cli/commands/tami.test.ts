// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runTami } from './tami';

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  tempDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TINY_PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120,
  156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68,
  174, 66, 96, 130,
]);

describe('ugs tami CLI', () => {
  it('supports games, sets, pull, pilot, batch (with --yes guard), publish (CoW Draft), preview, item-upload, and activate confirmation gate while redacting secrets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ugs-tami-'));
    tempDirs.push(dir);
    const stdoutChunks: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === 'https://tami.demover.site/api/v1/admin/games') {
        return jsonResponse({
          success: true,
          data: [{ slug: 'hero-clash', name: 'Hero Clash' }],
        });
      }
      if (url === 'https://tami.demover.site/api/v1/admin/art/sets?game=hero-clash') {
        return jsonResponse({
          success: true,
          data: [{ setId: 'set-1', status: 'active', name: 'Base' }],
        });
      }
      if (url === 'https://tami.demover.site/api/v1/admin/art/active?game=hero-clash') {
        return jsonResponse({
          success: true,
          data: { setId: 'set-1', status: 'active', name: 'Base' },
        });
      }
      if (url === 'https://tami.demover.site/api/v1/admin/art/sets/set-1/slots') {
        return jsonResponse({
          success: true,
          data: {
            slots: [
              {
                key: 'icon',
                present: true,
                bytes: TINY_PNG.byteLength,
                actualW: 512,
                actualH: 512,
                wantW: 512,
                wantH: 512,
                previewUrl: '/a/set-1/icon.png',
              },
              {
                key: 'logo',
                present: true,
                bytes: TINY_PNG.byteLength,
                actualW: 1024,
                actualH: 512,
                wantW: 1024,
                wantH: 512,
                previewUrl: '/a/set-1/logo.png',
              },
            ],
          },
        });
      }
      if (url.startsWith('https://tami.demover.site/a/')) {
        return new Response(TINY_PNG, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.endsWith('/api/v1/admin/art/sets/set-1/clone')) {
        return jsonResponse(
          { success: true, data: { setId: 'draft-2', status: 'draft' } },
          201,
        );
      }
      if (url.endsWith('/api/v1/admin/art/sets/draft-2/files')) {
        return jsonResponse({ success: true, data: { ok: true } }, 201);
      }
      if (url.endsWith('/api/v1/admin/art/sets/draft-2/preview?game=hero-clash')) {
        return jsonResponse({
          success: true,
          data: { setId: 'draft-2', diffCount: 2 },
        });
      }
      if (url.endsWith('/api/v1/admin/items/sword-1/art?game=hero-clash')) {
        return jsonResponse({
          success: true,
          data: {
            slots: {
              icon: { present: true, previewUrl: '/a/items/sword-1/icon.png' },
            },
          },
        });
      }
      if (url.endsWith('/api/v1/admin/items/sword-1/art/icon') && method === 'POST') {
        return jsonResponse({ success: true, data: { ok: true } }, 200);
      }
      if (url.endsWith('/api/v1/admin/art/sets/draft-2/activate')) {
        return jsonResponse({ success: true, data: { activated: true } }, 200);
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const generateImageMock = vi.fn(async (req) => ({
      providerId: 'flow-router' as const,
      providerLabel: 'flow-router',
      model: req.model ?? 'gpt-image-1',
      prompt: req.prompt,
      images: [`data:image/png;base64,${TINY_PNG.toString('base64')}`],
      removeBackground: false,
    }));

    const env = {
      TAMI_API_KEY: 'tami_sk_cli_secret_value',
      FLOW_ROUTER_API_KEY: 'fr_secret_cli_key',
      FLOW_ROUTER_BASE_URL: 'https://flow.example.com/v1',
    };
    const deps = {
      env,
      fetchFn: fetchMock as unknown as typeof fetch,
      generateImageFn: generateImageMock,
    };

    expect(await runTami('games', [], { json: true }, deps)).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!)).toEqual([
      { slug: 'hero-clash', name: 'Hero Clash' },
    ]);

    expect(await runTami('sets', ['hero-clash'], { json: true }, deps)).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!)).toMatchObject({
      activeSetId: 'set-1',
    });

    expect(
      await runTami('pull', ['hero-clash'], { json: true, out: dir }, deps),
    ).toBe(0);
    const pulled = JSON.parse(stdoutChunks.pop()!);
    expect(pulled.pulledSlots).toHaveLength(2);
    expect(existsSync(join(dir, '.tami-reskin', 'manifest.json'))).toBe(true);

    expect(
      await runTami(
        'pilot',
        ['hero-clash'],
        { json: true, out: dir, slot: 'icon', prompt: 'Sci-fi icon' },
        deps,
      ),
    ).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!).slotKey).toBe('icon');

    // Batch without --yes must fail Cost Guard
    await expect(
      runTami(
        'batch',
        ['hero-clash'],
        { json: true, out: dir, prompt: 'Sci-fi batch' },
        deps,
      ),
    ).rejects.toThrow(/xác nhận|confirm/i);

    // Batch with --yes succeeds
    expect(
      await runTami(
        'batch',
        ['hero-clash'],
        { json: true, out: dir, prompt: 'Sci-fi batch', yes: true },
        deps,
      ),
    ).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!).items).toHaveLength(2);

    // Publish creates Draft via CoW clone
    expect(
      await runTami(
        'publish',
        ['hero-clash'],
        { json: true, out: dir, name: 'Sci-Fi Draft' },
        deps,
      ),
    ).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!)).toMatchObject({
      draftSetId: 'draft-2',
      status: 'draft',
      activated: false,
    });

    expect(
      await runTami('preview', ['draft-2', 'hero-clash'], { json: true }, deps),
    ).toBe(0);
    expect(JSON.parse(stdoutChunks.pop()!)).toMatchObject({
      setId: 'draft-2',
      diffCount: 2,
    });

    // item-upload requires & creates >0 byte backup
    const itemFile = join(dir, 'new-sword.png');
    writeFileSync(itemFile, TINY_PNG);
    expect(
      await runTami(
        'item-upload',
        ['sword-1', 'hero-clash', itemFile],
        { json: true, out: dir, slot: 'icon' },
        deps,
      ),
    ).toBe(0);
    const itemOut = JSON.parse(stdoutChunks.pop()!);
    expect(itemOut.backupBytes).toBeGreaterThan(0);
    expect(readFileSync(itemOut.backupPath).byteLength).toBeGreaterThan(0);

    // activate blocked without --confirm-live-activate
    await expect(
      runTami('activate', ['draft-2', 'hero-clash'], { json: true }, deps),
    ).rejects.toThrow(/confirm-live-activate|confirmLiveActivate/i);

    // activate allowed with --confirm-live-activate
    expect(
      await runTami(
        'activate',
        ['draft-2', 'hero-clash'],
        { json: true, confirmLiveActivate: true, reason: 'Owner approved' },
        deps,
      ),
    ).toBe(0);

    const allOutput = stdoutChunks.join('\n');
    expect(allOutput).not.toContain('tami_sk_cli_secret_value');
    expect(allOutput).not.toContain('fr_secret_cli_key');
  });

  it('redacts leaked secrets in errors', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          success: false,
          error: 'Bad key tami_sk_leak_123 and fr_leak_456',
        },
        401,
      ),
    );
    await expect(
      runTami(
        'games',
        [],
        { json: true },
        {
          env: {
            TAMI_API_KEY: 'tami_sk_leak_123',
            FLOW_ROUTER_API_KEY: 'fr_leak_456',
          },
          fetchFn: fetchMock as unknown as typeof fetch,
        },
      ),
    ).rejects.toSatisfy(
      (err: Error) =>
        !err.message.includes('tami_sk_leak_123') &&
        !err.message.includes('fr_leak_456'),
    );
  });
});
