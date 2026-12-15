import { describe, expect, it, vi } from 'vitest';
import {
  OPENAI_BODY_MAX_BYTES,
  OPENAI_IMAGE_MAX_BYTES,
  compressImageToJpegDataUrl,
  createContactSheetJpeg,
  estimateDataUrlBytes,
  guardOpenAIPayload,
  normalizeOpenAIMessages,
  postWithResponseFormatFallback,
  stripUnpairedSurrogates,
  utf8ByteLength,
} from './openaiPayloadGuard';

function makeFakeDataUrl(mime: string, byteLength: number, fillChar = 'A'): string {
  // Base64 encodes 3 bytes per 4 chars.
  const b64Len = Math.ceil(byteLength / 3) * 4;
  return `data:${mime};base64,${fillChar.repeat(b64Len)}`;
}

describe('openaiPayloadGuard', () => {
  describe('compressImageToJpegDataUrl', () => {
    it('steps down quality/scale via injectable encoder until JPEG is <= 160 KB', async () => {
      const oversizedPng = makeFakeDataUrl('image/png', 420_000);
      const calls: Array<{ quality: number; scale: number }> = [];

      const result = await compressImageToJpegDataUrl(oversizedPng, {
        encodeImage: ({ quality, scale }) => {
          calls.push({ quality, scale });
          if (quality >= 0.7) {
            return new Uint8Array(210_000);
          }
          return new Uint8Array(120_000);
        },
      });

      expect(result.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(estimateDataUrlBytes(result)).toBeLessThanOrEqual(OPENAI_IMAGE_MAX_BYTES);
      expect(estimateDataUrlBytes(result)).toBe(120_000);
      expect(calls.length).toBe(3);
      expect(calls[2]?.quality).toBe(0.6);
    });

    it('keeps an already-small JPEG untouched without re-encoding', async () => {
      const smallJpeg = makeFakeDataUrl('image/jpeg', 40_000);
      const encodeImage = vi.fn();

      const result = await compressImageToJpegDataUrl(smallJpeg, { encodeImage });

      expect(result).toBe(smallJpeg);
      expect(encodeImage).not.toHaveBeenCalled();
    });

    it('throws when the encoder cannot shrink below maxBytes', async () => {
      const oversizedPng = makeFakeDataUrl('image/png', 300_000);

      await expect(
        compressImageToJpegDataUrl(oversizedPng, {
          encodeImage: () => new Uint8Array(OPENAI_IMAGE_MAX_BYTES + 1024),
        }),
      ).rejects.toThrow('IMAGE_EXCEEDS_MAX_BYTES');
    });

    it('falls back to HTMLImageElement when createImageBitmap is unavailable', async () => {
      const oversizedPng = makeFakeDataUrl('image/png', 240_000);
      const drawImage = vi.fn();
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      const origToBlob = HTMLCanvasElement.prototype.toBlob;
      const origCreateImageBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
      const origImage = globalThis.Image;

      (globalThis as { createImageBitmap?: unknown }).createImageBitmap = undefined;
      class MockImage {
        naturalWidth = 64;
        naturalHeight = 64;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      globalThis.Image = MockImage as unknown as typeof Image;
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        drawImage,
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.toBlob = function (cb) {
        cb(new Blob([new Uint8Array(1024)], { type: 'image/jpeg' }));
      };

      try {
        const result = await compressImageToJpegDataUrl(oversizedPng);
        expect(drawImage).toHaveBeenCalled();
        expect(result.startsWith('data:image/jpeg;base64,')).toBe(true);
        expect(estimateDataUrlBytes(result)).toBeLessThanOrEqual(OPENAI_IMAGE_MAX_BYTES);
      } finally {
        HTMLCanvasElement.prototype.getContext = origGetContext;
        HTMLCanvasElement.prototype.toBlob = origToBlob;
        (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origCreateImageBitmap;
        globalThis.Image = origImage;
      }
    });

    it('throws IMAGE_EXCEEDS_MAX_BYTES when browser canvas or headless fallback still exceeds maxBytes', async () => {
      const oversizedPng = makeFakeDataUrl('image/png', OPENAI_IMAGE_MAX_BYTES + 4096);

      // Headless path (no canvas 2d context in jsdom) must reject oversized data URLs.
      await expect(compressImageToJpegDataUrl(oversizedPng)).rejects.toThrow(
        'IMAGE_EXCEEDS_MAX_BYTES',
      );

      // Browser canvas path whose smallest blob still exceeds maxBytes must reject too.
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      const origToBlob = HTMLCanvasElement.prototype.toBlob;
      const origImage = globalThis.Image;
      class MockImage {
        naturalWidth = 64;
        naturalHeight = 64;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      globalThis.Image = MockImage as unknown as typeof Image;
      HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
        drawImage: vi.fn(),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.toBlob = function (cb) {
        cb(new Blob([new Uint8Array(OPENAI_IMAGE_MAX_BYTES + 2048)], { type: 'image/jpeg' }));
      };

      try {
        await expect(compressImageToJpegDataUrl(oversizedPng)).rejects.toThrow(
          'IMAGE_EXCEEDS_MAX_BYTES',
        );
      } finally {
        HTMLCanvasElement.prototype.getContext = origGetContext;
        HTMLCanvasElement.prototype.toBlob = origToBlob;
        globalThis.Image = origImage;
      }
    });

    it('compresses contact sheets to JPEG <= 160 KB', async () => {
      const imgA = makeFakeDataUrl('image/png', 200_000);
      const imgB = makeFakeDataUrl('image/png', 200_000);

      const sheet = await createContactSheetJpeg([imgA, imgB], {
        encodeImage: ({ scale }) =>
          scale <= 0.75 ? new Uint8Array(110_000) : new Uint8Array(240_000),
      });

      expect(sheet.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(estimateDataUrlBytes(sheet)).toBeLessThanOrEqual(OPENAI_IMAGE_MAX_BYTES);
    });
  });

  describe('schema normalization', () => {
    it('strips unpaired UTF-16 surrogates while preserving valid emoji pairs', () => {
      const validEmoji = '🎨';
      const dirty = `ok-${String.fromCharCode(0xd83c)}-mid-${String.fromCharCode(0xdfa8)}-${validEmoji}`;
      expect(stripUnpairedSurrogates(dirty)).toBe(`ok--mid--${validEmoji}`);
    });

    it('normalizes tool.name, assistant tool_calls content:"", image_url.detail, and surrogates', () => {
      const loneHigh = String.fromCharCode(0xd800);
      const loneLow = String.fromCharCode(0xdc00);

      const normalized = normalizeOpenAIMessages([
        {
          role: 'user',
          name: 'keep-user-name',
          content: [
            { type: 'text', text: `hello${loneHigh}world` },
            {
              type: 'image_url',
              image_url: {
                url: 'https://cdn.example.com/a.png',
                detail: 'high',
              },
            },
          ],
        },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'read_slot', arguments: `{"k":"v${loneLow}"}` },
            },
          ],
        },
        {
          role: 'tool',
          name: 'read_slot',
          tool_call_id: 'call_1',
          content: `ok${loneLow}`,
        },
      ]);

      expect(normalized[0]).toEqual({
        role: 'user',
        name: 'keep-user-name',
        content: [
          { type: 'text', text: 'helloworld' },
          {
            type: 'image_url',
            image_url: { url: 'https://cdn.example.com/a.png' },
          },
        ],
      });
      expect(normalized[1]).toEqual({
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'read_slot', arguments: '{"k":"v"}' },
          },
        ],
      });
      expect(normalized[2]).toEqual({
        role: 'tool',
        tool_call_id: 'call_1',
        content: 'ok',
      });
      expect('name' in normalized[2]).toBe(false);
    });
  });

  describe('guardOpenAIPayload', () => {
    it('compresses images <= 160 KB and evicts older-turn image_url parts to stay <= 700 KB', async () => {
      // Each JPEG is ~140 KB decoded (~186.7 KB base64). 4 turns * ~187 KB > 700 KB,
      // while 2-3 images fit comfortably under 700 KB.
      const encodeImage = vi.fn(async () => new Uint8Array(140_000));
      const png = makeFakeDataUrl('image/png', 220_000);

      const guarded = await guardOpenAIPayload(
        {
          model: 'vision-pro',
          messages: [
            { role: 'system', content: 'QA system' },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'turn 1' },
                { type: 'image_url', image_url: { url: png, detail: 'high' } },
              ],
            },
            {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'inspect', arguments: '{}' },
                },
              ],
            },
            {
              role: 'tool',
              name: 'inspect',
              tool_call_id: 'call_1',
              content: 'ok',
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'turn 2' },
                { type: 'image_url', image_url: { url: png, detail: 'low' } },
              ],
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'turn 3' },
                { type: 'image_url', image_url: { url: png } },
              ],
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: 'latest turn' },
                { type: 'image_url', image_url: { url: png } },
              ],
            },
          ],
        },
        { encodeImage },
      );

      expect(guarded.byteLength).toBeLessThanOrEqual(OPENAI_BODY_MAX_BYTES);
      expect(utf8ByteLength(guarded.json)).toBe(guarded.byteLength);
      expect(guarded.evictedImages).toBeGreaterThanOrEqual(1);

      const msgs = guarded.body.messages as Array<Record<string, unknown>>;
      // Turn 1 image must be evicted first.
      const turn1Parts = msgs[1].content as Array<Record<string, unknown>>;
      expect(turn1Parts.some((p) => p.type === 'image_url')).toBe(false);

      // Assistant tool_calls content must be "" and tool name must be removed.
      expect(msgs[2].content).toBe('');
      expect('name' in msgs[3]).toBe(false);

      // Latest turn image must be preserved and <= 160 KB JPEG without detail.
      const latestParts = msgs[6].content as Array<Record<string, unknown>>;
      const latestImage = latestParts.find((p) => p.type === 'image_url') as
        | { type: 'image_url'; image_url: { url: string; detail?: string } }
        | undefined;
      expect(latestImage).toBeDefined();
      expect(latestImage?.image_url.detail).toBeUndefined();
      expect(latestImage?.image_url.url.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(estimateDataUrlBytes(latestImage!.image_url.url)).toBeLessThanOrEqual(
        OPENAI_IMAGE_MAX_BYTES,
      );
    });

    it('accounts for multibyte UTF-8 characters in the 700 KB body limit', async () => {
      // '中' is 3 UTF-8 bytes in JSON.
      const payload = {
        model: 'vision-pro',
        messages: [
          { role: 'user', content: '中'.repeat(100) },
        ],
      };
      const guarded = await guardOpenAIPayload(payload);
      expect(guarded.byteLength).toBe(utf8ByteLength(guarded.json));
      expect(guarded.byteLength).toBeGreaterThan(guarded.json.length);
    });
  });

  describe('postWithResponseFormatFallback', () => {
    it.each([400, 422])(
      'retries without response_format when gateway returns HTTP %i',
      async (status) => {
        const send = vi
          .fn<(body: Record<string, unknown>) => Promise<Response>>()
          .mockResolvedValueOnce(new Response('malformed response_format', { status }))
          .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));

        const result = await postWithResponseFormatFallback(send, {
          model: 'vision-pro',
          messages: [{ role: 'user', content: 'hi' }],
          response_format: { type: 'json_object' },
        });

        expect(result.retriedWithoutResponseFormat).toBe(true);
        expect(result.response.status).toBe(200);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[0][0].response_format).toEqual({ type: 'json_object' });
        expect('response_format' in send.mock.calls[1][0]).toBe(false);
      },
    );

    it('does not retry on 401 or when response_format is absent', async () => {
      const send = vi
        .fn<(body: Record<string, unknown>) => Promise<Response>>()
        .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

      const result = await postWithResponseFormatFallback(send, {
        model: 'vision-pro',
        messages: [{ role: 'user', content: 'hi' }],
        response_format: { type: 'json_object' },
      });

      expect(result.retriedWithoutResponseFormat).toBe(false);
      expect(result.response.status).toBe(401);
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
});
