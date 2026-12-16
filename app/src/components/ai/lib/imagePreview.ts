import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import type { FileRef } from './filePath';

const HTTP_IMAGE_URL_RE =
  /^https?:\/\/.+\.(?:png|apng|jpe?g|jpe|jfif|pjpeg|pjp|gif|webp|bmp|svg|avif|ico)(?:[?#].*)?$/i;

export function isHttpImageUrl(value: string): boolean {
  return HTTP_IMAGE_URL_RE.test(value.trim());
}

export function createImagePreviewRef(source: string, label?: string, locale: Locale = DEFAULT_LOCALE): FileRef {
  return {
    path: source,
    basename: imagePreviewLabel(source, label, locale),
    previewKind: 'image',
  };
}

export function directImagePreviewSource(ref: FileRef | null): string | null {
  if (ref?.previewKind !== 'image') return null;
  const source = ref.path.trim();
  return /^(?:https?:\/\/|data:image\/)/i.test(source) ? source : null;
}

function imagePreviewLabel(source: string, label?: string, locale: Locale = DEFAULT_LOCALE): string {
  const isZh = locale === 'zh-CN';
  const explicit = label?.trim();
  if (explicit) return explicit;
  if (/^data:image\//i.test(source)) return isZh ? '嵌入图片' : 'Embedded image';

  try {
    const segment = new URL(source).pathname.split('/').filter(Boolean).pop();
    if (segment) return decodeURIComponent(segment);
  } catch {
    // Fall through to the stable generic label.
  }
  return isZh ? '图片预览' : 'Image preview';
}
