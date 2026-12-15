// Payload guard for custom OpenAI-compatible Vision LLM gateways.
//
// Custom proxies and CDN gateways (e.g. api-cdn.*) often enforce strict request
// limits and strict OpenAI schema validation:
//   - Per-image JPEG budget <= 160 KB
//   - Total UTF-8 JSON body <= 700 KB (evicting older-turn image_url parts first)
//   - No unpaired UTF-16 surrogates (\uD800-\uDFFF)
//   - No `name` field on `role: "tool"` messages
//   - `content: ""` (never `null`) on assistant messages with `tool_calls`
//   - No `image_url.detail` property
//   - Automatic retry without `response_format` on HTTP 400/422

export const OPENAI_IMAGE_MAX_BYTES = 160_000;
export const OPENAI_BODY_MAX_BYTES = 700_000;
export const OPENAI_IMAGE_MAX_EDGE = 1568;

const JPEG_QUALITIES = [0.85, 0.72, 0.6, 0.5, 0.4] as const;
const IMAGE_SCALES = [1, 0.75, 0.5, 0.35, 0.25, 0.15] as const;

export interface OpenAIImageEncodeAttempt {
  dataUrl: string;
  maxBytes: number;
  maxEdge: number;
  quality: number;
  scale: number;
}

export type OpenAIImageEncoder = (
  attempt: OpenAIImageEncodeAttempt,
) =>
  | Promise<string | Blob | Uint8Array | null>
  | string
  | Blob
  | Uint8Array
  | null;

export interface CompressImageOptions {
  maxBytes?: number;
  maxEdge?: number;
  encodeImage?: OpenAIImageEncoder;
}

export interface ContactSheetOptions extends CompressImageOptions {
  columns?: number;
  cellSize?: number;
  background?: string;
}

export interface GuardOpenAIPayloadOptions {
  maxImageBytes?: number;
  maxBodyBytes?: number;
  maxEdge?: number;
  encodeImage?: OpenAIImageEncoder;
}

export interface GuardedOpenAIPayload<
  T extends Record<string, unknown> = Record<string, unknown>,
> {
  body: T;
  json: string;
  byteLength: number;
  compressedImages: number;
  evictedImages: number;
}

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length;
}

/**
 * Remove unpaired UTF-16 surrogates (`\uD800-\uDFFF` not forming a valid
 * high+low surrogate pair) while preserving valid supplementary characters
 * such as emoji.
 */
export function stripUnpairedSurrogates(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i += 1;
      }
    } else if (code < 0xdc00 || code > 0xdfff) {
      out += input[i];
    }
  }
  return out;
}

export function sanitizeJsonValue<T>(value: T): T {
  if (typeof value === 'string') {
    return stripUnpairedSurrogates(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [rawKey, rawVal] of Object.entries(value)) {
      if (rawVal === undefined) continue;
      const cleanKey = stripUnpairedSurrogates(rawKey);
      out[cleanKey] = sanitizeJsonValue(rawVal);
    }
    return out as T;
  }
  return value;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return utf8ByteLength(dataUrl);
  const meta = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  if (/;base64/i.test(meta)) {
    const trimmed = payload.replace(/\s+/g, '');
    let padding = 0;
    if (trimmed.endsWith('==')) padding = 2;
    else if (trimmed.endsWith('=')) padding = 1;
    return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
  }
  try {
    return utf8ByteLength(decodeURIComponent(payload));
  } catch {
    return utf8ByteLength(payload);
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1 || !dataUrl.startsWith('data:')) return null;
  const meta = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const mimeType = meta.split(';')[0] || 'application/octet-stream';
  if (/;base64/i.test(meta)) {
    try {
      const binary = atob(payload.replace(/\s+/g, ''));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType });
    } catch {
      return null;
    }
  }
  try {
    return new Blob([decodeURIComponent(payload)], { type: mimeType });
  } catch {
    return new Blob([payload], { type: mimeType });
  }
}

async function blobToDataUrl(blob: Blob, fallbackMime = 'image/jpeg'): Promise<string> {
  const mime = blob.type && blob.type.startsWith('image/') ? blob.type : fallbackMime;
  if (typeof blob.arrayBuffer === 'function') {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  }
  if (typeof FileReader !== 'undefined') {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error('Failed to read blob as ArrayBuffer'));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
      reader.readAsArrayBuffer(blob);
    });
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  }
  const bytes = new Uint8Array(await new Response(blob).arrayBuffer());
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

async function encodedResultToJpegDataUrl(
  result: string | Blob | Uint8Array | null,
): Promise<string | null> {
  if (!result) return null;
  if (typeof result === 'string') {
    const trimmed = result.trim();
    if (!trimmed) return null;
    if (/^data:image\//i.test(trimmed)) return trimmed;
    return `data:image/jpeg;base64,${trimmed}`;
  }
  if (result instanceof Uint8Array) {
    return `data:image/jpeg;base64,${bytesToBase64(result)}`;
  }
  return blobToDataUrl(result, 'image/jpeg');
}

function canRasterizeInBrowser(): boolean {
  if (
    typeof document === 'undefined' ||
    (typeof createImageBitmap !== 'function' && typeof Image !== 'function')
  ) {
    return false;
  }
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('2d'));
  } catch {
    return false;
  }
}

function assertImageWithinMaxBytes(dataUrl: string, maxBytes: number): string {
  const bytes = estimateDataUrlBytes(dataUrl);
  if (bytes > maxBytes) {
    throw new Error(
      `IMAGE_EXCEEDS_MAX_BYTES: compressed JPEG (${bytes} bytes) exceeds ${maxBytes} bytes`,
    );
  }
  return dataUrl;
}

async function decodeImageDimensionsAndDraw(
  dataUrl: string,
): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
} | null> {
  if (!canRasterizeInBrowser()) return null;
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return null;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          cleanup: () => bitmap.close?.(),
        };
      }
      bitmap.close?.();
    } catch {
      // Fall through to HTMLImageElement decoding.
    }
  }

  if (typeof Image === 'function') {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      const timer = setTimeout(() => resolve(null), 2000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      el.src = dataUrl;
    });
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return {
        width: img.naturalWidth,
        height: img.naturalHeight,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => {},
      };
    }
  }

  return null;
}

async function canvasToJpegDataUrlUnderBudget(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, targetW: number, targetH: number) => void,
  maxBytes: number,
  maxEdge: number,
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const longest = Math.max(width, height);
  const edgeScale = longest > maxEdge ? maxEdge / longest : 1;

  let smallest: { dataUrl: string; bytes: number } | null = null;
  for (const scale of IMAGE_SCALES) {
    const effectiveScale = edgeScale * scale;
    const targetW = Math.max(1, Math.round(width * effectiveScale));
    const targetH = Math.max(1, Math.round(height * effectiveScale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    draw(ctx, targetW, targetH);

    for (const quality of JPEG_QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', quality);
      });
      if (!blob) continue;
      const dataUrl = await blobToDataUrl(blob, 'image/jpeg');
      const bytes = blob.size;
      if (!smallest || bytes < smallest.bytes) {
        smallest = { dataUrl, bytes };
      }
      if (bytes <= maxBytes) {
        return dataUrl;
      }
    }
  }
  if (smallest) {
    if (smallest.bytes <= maxBytes) return smallest.dataUrl;
    throw new Error(
      `IMAGE_EXCEEDS_MAX_BYTES: compressed JPEG (${smallest.bytes} bytes) exceeds ${maxBytes} bytes`,
    );
  }
  return null;
}

function isJpegDataUrl(dataUrl: string): boolean {
  return /^data:image\/jpe?g(?:;|,)/i.test(dataUrl);
}

/**
 * Compress a single image or canvas into a JPEG `data:image/jpeg;base64,...`
 * URL strictly bounded to `maxBytes` (default 160 KB). Supports an injectable
 * `encodeImage` callback for deterministic jsdom unit testing.
 */
export async function compressImageToJpegDataUrl(
  source: string | Blob | HTMLCanvasElement,
  options: CompressImageOptions = {},
): Promise<string> {
  const maxBytes = options.maxBytes ?? OPENAI_IMAGE_MAX_BYTES;
  const maxEdge = options.maxEdge ?? OPENAI_IMAGE_MAX_EDGE;

  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (!trimmed || !/^data:image\//i.test(trimmed)) {
      return trimmed;
    }
    if (isJpegDataUrl(trimmed) && estimateDataUrlBytes(trimmed) <= maxBytes) {
      return trimmed;
    }
  }

  if (options.encodeImage) {
    const sourceDataUrl =
      typeof source === 'string'
        ? source.trim()
        : source instanceof Blob
          ? await blobToDataUrl(source, 'image/png')
          : source.toDataURL('image/png');

    let smallest: { dataUrl: string; bytes: number } | null = null;
    for (const scale of IMAGE_SCALES) {
      for (const quality of JPEG_QUALITIES) {
        const raw = await options.encodeImage({
          dataUrl: sourceDataUrl,
          maxBytes,
          maxEdge,
          quality,
          scale,
        });
        const encoded = await encodedResultToJpegDataUrl(raw);
        if (!encoded) continue;
        const bytes = estimateDataUrlBytes(encoded);
        if (!smallest || bytes < smallest.bytes) {
          smallest = { dataUrl: encoded, bytes };
        }
        if (bytes <= maxBytes) {
          return encoded;
        }
      }
    }
    if (smallest) {
      if (smallest.bytes <= maxBytes) return smallest.dataUrl;
      throw new Error(
        `IMAGE_EXCEEDS_MAX_BYTES: compressed JPEG (${smallest.bytes} bytes) exceeds ${maxBytes} bytes`,
      );
    }
  }

  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    const encoded = await canvasToJpegDataUrlUnderBudget(
      source.width || 1,
      source.height || 1,
      (ctx, w, h) => ctx.drawImage(source, 0, 0, w, h),
      maxBytes,
      maxEdge,
    );
    if (encoded) return encoded;
    return assertImageWithinMaxBytes(
      source.toDataURL('image/jpeg', 0.72),
      maxBytes,
    );
  }

  const dataUrl =
    typeof source === 'string'
      ? source.trim()
      : await blobToDataUrl(source as Blob, 'image/png');

  const decoded = await decodeImageDimensionsAndDraw(dataUrl);
  if (!decoded) {
    // Headless jsdom without canvas/ImageBitmap support: preserve small inputs,
    // but reject payloads that exceed maxBytes rather than leaking oversized data.
    return assertImageWithinMaxBytes(dataUrl, maxBytes);
  }
  try {
    const encoded = await canvasToJpegDataUrlUnderBudget(
      decoded.width,
      decoded.height,
      decoded.draw,
      maxBytes,
      maxEdge,
    );
    return encoded ?? assertImageWithinMaxBytes(dataUrl, maxBytes);
  } finally {
    decoded.cleanup();
  }
}

/**
 * Pack multiple images into a single JPEG contact sheet <= 160 KB.
 */
export async function createContactSheetJpeg(
  images: Array<string | Blob | HTMLCanvasElement>,
  options: ContactSheetOptions = {},
): Promise<string> {
  const maxBytes = options.maxBytes ?? OPENAI_IMAGE_MAX_BYTES;
  const maxEdge = options.maxEdge ?? OPENAI_IMAGE_MAX_EDGE;
  const cellSize = Math.max(64, options.cellSize ?? 320);
  const columns = Math.max(1, options.columns ?? Math.ceil(Math.sqrt(Math.max(1, images.length))));

  if (images.length === 0) {
    throw new Error('CONTACT_SHEET_EMPTY: at least one image is required');
  }

  if (options.encodeImage) {
    const first = images[0];
    const seed =
      typeof first === 'string'
        ? first
        : first instanceof Blob
          ? await blobToDataUrl(first, 'image/png')
          : first.toDataURL('image/png');
    return compressImageToJpegDataUrl(seed, {
      maxBytes,
      maxEdge,
      encodeImage: options.encodeImage,
    });
  }

  if (typeof document === 'undefined') {
    const first = images[0];
    return compressImageToJpegDataUrl(first, { maxBytes, maxEdge });
  }

  const rows = Math.ceil(images.length / columns);
  const sheet = document.createElement('canvas');
  sheet.width = columns * cellSize;
  sheet.height = rows * cellSize;
  const ctx = sheet.getContext('2d');
  if (!ctx) {
    return compressImageToJpegDataUrl(images[0], { maxBytes, maxEdge });
  }
  ctx.fillStyle = options.background ?? '#111111';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  for (let idx = 0; idx < images.length; idx += 1) {
    const item = images[idx];
    const col = idx % columns;
    const row = Math.floor(idx / columns);
    const x = col * cellSize;
    const y = row * cellSize;

    if (typeof HTMLCanvasElement !== 'undefined' && item instanceof HTMLCanvasElement) {
      ctx.drawImage(item, x, y, cellSize, cellSize);
      continue;
    }
    const url =
      typeof item === 'string'
        ? item.trim()
        : item instanceof Blob
          ? await blobToDataUrl(item, 'image/png')
          : item.toDataURL('image/png');
    const decoded = await decodeImageDimensionsAndDraw(url);
    if (!decoded) continue;
    try {
      const scale = Math.min(cellSize / decoded.width, cellSize / decoded.height);
      const drawW = Math.max(1, Math.round(decoded.width * scale));
      const drawH = Math.max(1, Math.round(decoded.height * scale));
      const offsetX = x + Math.floor((cellSize - drawW) / 2);
      const offsetY = y + Math.floor((cellSize - drawH) / 2);
      ctx.save();
      ctx.translate(offsetX, offsetY);
      decoded.draw(ctx, drawW, drawH);
      ctx.restore();
    } finally {
      decoded.cleanup();
    }
  }

  return compressImageToJpegDataUrl(sheet, { maxBytes, maxEdge });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeImageUrlPart(part: Record<string, unknown>): Record<string, unknown> {
  const imageUrlRaw = part.image_url;
  if (!isRecord(imageUrlRaw)) return { ...part };
  const nextImageUrl: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(imageUrlRaw)) {
    if (k === 'detail') continue;
    nextImageUrl[k] = v;
  }
  return {
    ...part,
    image_url: nextImageUrl,
  };
}

/**
 * Normalize an array of OpenAI Chat Completions messages:
 * - Strips unpaired UTF-16 surrogates across all fields
 * - Removes `name` on `role: "tool"` messages
 * - Forces `content: ""` when an `assistant` message has `tool_calls` and `null`/missing `content`
 * - Strips `image_url.detail` from multimodal content parts
 */
export function normalizeOpenAIMessages(
  messages: unknown[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of messages) {
    if (!isRecord(raw)) continue;
    const msg = sanitizeJsonValue(raw);

    if (msg.role === 'tool') {
      delete msg.name;
    }

    if (
      msg.role === 'assistant' &&
      Array.isArray(msg.tool_calls) &&
      msg.tool_calls.length > 0 &&
      (msg.content === null || msg.content === undefined)
    ) {
      msg.content = '';
    }

    if (Array.isArray(msg.content)) {
      msg.content = msg.content.map((part) => {
        if (isRecord(part) && part.type === 'image_url') {
          return normalizeImageUrlPart(part);
        }
        return part;
      });
    }

    out.push(msg);
  }
  return out;
}

interface ImageSlotRef {
  msgIdx: number;
  partIdx: number;
}

function findImageSlots(messages: Array<Record<string, unknown>>): ImageSlotRef[] {
  const slots: ImageSlotRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx += 1) {
    const content = messages[msgIdx]?.content;
    if (!Array.isArray(content)) continue;
    for (let partIdx = 0; partIdx < content.length; partIdx += 1) {
      const part = content[partIdx];
      if (isRecord(part) && part.type === 'image_url' && isRecord(part.image_url)) {
        slots.push({ msgIdx, partIdx });
      }
    }
  }
  return slots;
}

function evictImageSlot(
  messages: Array<Record<string, unknown>>,
  msgIdx: number,
  targetPart: unknown,
): boolean {
  const msg = messages[msgIdx];
  if (!msg || !Array.isArray(msg.content)) return false;
  const idx = msg.content.indexOf(targetPart);
  if (idx === -1) return false;
  msg.content.splice(idx, 1);
  if (msg.content.length === 0) {
    msg.content = [{ type: 'text', text: '[earlier image omitted]' }];
  }
  return true;
}

/**
 * Guard a full OpenAI Chat Completions JSON request body:
 * 1. Sanitize unpaired surrogates & normalize schema (`tool.name`, `tool_calls`
 *    `content: ""`, strip `image_url.detail`).
 * 2. Compress every `data:image/...` URL in `messages` to JPEG <= 160 KB.
 * 3. Enforce total UTF-8 JSON body <= 700 KB; on multi-turn tool/vision
 *    conversations exceeding the limit, evict `image_url` parts from older
 *    turns while preserving the newest turn's images.
 */
export async function guardOpenAIPayload<T extends Record<string, unknown>>(
  payload: T,
  options: GuardOpenAIPayloadOptions = {},
): Promise<GuardedOpenAIPayload<T>> {
  const maxImageBytes = options.maxImageBytes ?? OPENAI_IMAGE_MAX_BYTES;
  const maxBodyBytes = options.maxBodyBytes ?? OPENAI_BODY_MAX_BYTES;
  const maxEdge = options.maxEdge ?? OPENAI_IMAGE_MAX_EDGE;

  const body = sanitizeJsonValue(payload) as Record<string, unknown>;
  let compressedImages = 0;
  let evictedImages = 0;

  if (Array.isArray(body.messages)) {
    const messages = normalizeOpenAIMessages(body.messages);
    body.messages = messages;

    const slots = findImageSlots(messages);
    for (const slot of slots) {
      const content = messages[slot.msgIdx]?.content;
      if (!Array.isArray(content)) continue;
      const part = content[slot.partIdx];
      if (!isRecord(part) || !isRecord(part.image_url)) continue;
      const rawUrl = part.image_url.url;
      if (typeof rawUrl !== 'string' || !/^data:image\//i.test(rawUrl.trim())) {
        continue;
      }
      const compressed = await compressImageToJpegDataUrl(rawUrl, {
        maxBytes: maxImageBytes,
        maxEdge,
        encodeImage: options.encodeImage,
      });
      if (compressed !== rawUrl) {
        part.image_url.url = compressed;
        compressedImages += 1;
      }
    }

    let json = JSON.stringify(body);
    let byteLength = utf8ByteLength(json);

    if (byteLength > maxBodyBytes) {
      const allSlots = findImageSlots(messages);
      const latestImageMsgIdx =
        allSlots.length > 0
          ? Math.max(...allSlots.map((slot) => slot.msgIdx))
          : -1;

      const olderTargets = allSlots
        .filter((slot) => slot.msgIdx < latestImageMsgIdx)
        .map((slot) => ({
          msgIdx: slot.msgIdx,
          part: (messages[slot.msgIdx].content as unknown[])[slot.partIdx],
        }));

      for (const target of olderTargets) {
        if (byteLength <= maxBodyBytes) break;
        if (evictImageSlot(messages, target.msgIdx, target.part)) {
          evictedImages += 1;
          json = JSON.stringify(body);
          byteLength = utf8ByteLength(json);
        }
      }

      // If still over budget even with only the newest turn's images, try tighter
      // JPEG compression on remaining images before evicting within the newest turn.
      if (byteLength > maxBodyBytes) {
        const remainingSlots = findImageSlots(messages);
        if (remainingSlots.length > 0) {
          const overhead = byteLength - remainingSlots.reduce((acc, slot) => {
            const part = (messages[slot.msgIdx].content as Array<Record<string, unknown>>)[slot.partIdx];
            const url = isRecord(part?.image_url) && typeof part.image_url.url === 'string'
              ? part.image_url.url
              : '';
            return acc + utf8ByteLength(url);
          }, 0);
          const availableForImages = Math.max(0, maxBodyBytes - overhead - 1024);
          const perImageMax = Math.floor((availableForImages / remainingSlots.length) * 0.72);
          if (perImageMax >= 8_000 && perImageMax < maxImageBytes) {
            for (const slot of remainingSlots) {
              const part = (messages[slot.msgIdx].content as Array<Record<string, unknown>>)[slot.partIdx];
              if (!isRecord(part?.image_url) || typeof part.image_url.url !== 'string') continue;
              const rawUrl = part.image_url.url;
              if (!/^data:image\//i.test(rawUrl)) continue;
              try {
                const tighter = await compressImageToJpegDataUrl(rawUrl, {
                  maxBytes: perImageMax,
                  maxEdge,
                  encodeImage: options.encodeImage,
                });
                if (tighter !== rawUrl) {
                  part.image_url.url = tighter;
                  compressedImages += 1;
                }
              } catch {
                // Keep current image if tighter compression cannot hit perImageMax; eviction handles it below.
              }
            }
            json = JSON.stringify(body);
            byteLength = utf8ByteLength(json);
          }
        }
      }

      // If still over budget, evict oldest remaining images in the newest turn (preserving the very last image if possible).
      if (byteLength > maxBodyBytes) {
        const newestTargets = findImageSlots(messages).map((slot) => ({
          msgIdx: slot.msgIdx,
          part: (messages[slot.msgIdx].content as unknown[])[slot.partIdx],
        }));
        for (let i = 0; i < newestTargets.length - 1; i += 1) {
          if (byteLength <= maxBodyBytes) break;
          const target = newestTargets[i];
          if (evictImageSlot(messages, target.msgIdx, target.part)) {
            evictedImages += 1;
            json = JSON.stringify(body);
            byteLength = utf8ByteLength(json);
          }
        }
      }

      // Truncate oversized older tool outputs if text alone still exceeds maxBodyBytes.
      if (byteLength > maxBodyBytes) {
        for (let i = 0; i < messages.length && byteLength > maxBodyBytes; i += 1) {
          const msg = messages[i];
          if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > 2000) {
            msg.content = `${msg.content.slice(0, 1500)}...[truncated]`;
            json = JSON.stringify(body);
            byteLength = utf8ByteLength(json);
          }
        }
      }

      // Last resort: evict the final image if body still exceeds maxBodyBytes.
      if (byteLength > maxBodyBytes) {
        const finalSlots = findImageSlots(messages);
        for (const slot of finalSlots) {
          if (byteLength <= maxBodyBytes) break;
          const part = (messages[slot.msgIdx].content as unknown[])[slot.partIdx];
          if (evictImageSlot(messages, slot.msgIdx, part)) {
            evictedImages += 1;
            json = JSON.stringify(body);
            byteLength = utf8ByteLength(json);
          }
        }
      }
    }

    return {
      body: body as T,
      json,
      byteLength,
      compressedImages,
      evictedImages,
    };
  }

  const json = JSON.stringify(body);
  return {
    body: body as T,
    json,
    byteLength: utf8ByteLength(json),
    compressedImages,
    evictedImages,
  };
}

export function stripResponseFormat<T extends Record<string, unknown>>(
  body: T,
): Omit<T, 'response_format'> {
  const clone = { ...body };
  delete (clone as Record<string, unknown>).response_format;
  return clone;
}

export function shouldRetryWithoutResponseFormat(
  status: number,
  body: Record<string, unknown>,
): boolean {
  return (status === 400 || status === 422) && body.response_format !== undefined;
}

export async function postWithResponseFormatFallback(
  send: (body: Record<string, unknown>) => Promise<Response>,
  body: Record<string, unknown>,
): Promise<{
  response: Response;
  retriedWithoutResponseFormat: boolean;
  body: Record<string, unknown>;
}> {
  const first = await send(body);
  if (!first.ok && shouldRetryWithoutResponseFormat(first.status, body)) {
    await first.body?.cancel().catch(() => undefined);
    const fallbackBody = stripResponseFormat(body);
    const second = await send(fallbackBody);
    return {
      response: second,
      retriedWithoutResponseFormat: true,
      body: fallbackBody,
    };
  }
  return {
    response: first,
    retriedWithoutResponseFormat: false,
    body,
  };
}
