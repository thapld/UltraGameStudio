import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { PDF_DOCUMENT_OPTIONS } from '@/lib/pdfAssets'; // Moon Add
import { loadLocale } from '@/lib/composerStorage';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n';
import { displayFileRefPath, type FileRef } from '@/components/ai/lib/filePath';
import { previewLocalFile, previewOfficeDocument, readImageThumbnail } from '@/lib/tauri';
import { extractSessionFiles } from '@/lib/sessionFiles';
import { useFilePreviewTabs, normalizePreviewPath } from '@/store/filePreviewTabs';
import { useStore } from '@/store/useStore';

function resolveContextLocale(explicit?: Locale, stateLocale?: unknown): Locale {
  if (explicit && isLocale(explicit)) return explicit;
  if (typeof stateLocale === 'string' && isLocale(stateLocale)) return stateLocale;
  try {
    const storeObj = useStore as unknown as { getState?: () => { locale?: unknown } | undefined } | undefined;
    const fromStore = typeof storeObj?.getState === 'function' ? storeObj.getState()?.locale : undefined;
    if (typeof fromStore === 'string' && isLocale(fromStore)) return fromStore;
  } catch {
    // Fall through to persisted/default locale.
  }
  return loadLocale() ?? DEFAULT_LOCALE;
}

export type ChatContext = { label: string; text: string; image?: { mime: string; base64: string }; note?: string };
// live: reload before every send so the reference tracks content that keeps changing (e.g. a running session).
export type ContextSource = { label: string; key?: string; cwd?: string; live?: boolean; load: () => Promise<ChatContext | undefined> };
export const SOURCE_CHANGED_EVENT = 'ugs:temporary-chat-source-changed';
const visibleSources = new Map<symbol, ContextSource>();
export function registerVisibleSource(source: ContextSource): () => void {
  const id = Symbol();
  visibleSources.set(id, source);
  window.dispatchEvent(new Event(SOURCE_CHANGED_EVENT));
  return () => { visibleSources.delete(id); window.dispatchEvent(new Event(SOURCE_CHANGED_EVENT)); };
}
const LIMIT = 60000;
function limited(text: string, isZh: boolean): { text: string; note?: string } {
  return text.length > LIMIT
    ? {
        text: text.slice(0, LIMIT),
        note: isZh
          ? '内容过长，仅引用前 6 万字'
          : 'Content too long; only the first 60,000 characters are included',
      }
    : { text };
}

export function fileSource(ref: FileRef, cwd?: string, locale?: Locale): ContextSource {
  const path = normalizePreviewPath(displayFileRefPath(ref, cwd));
  return { label: ref.basename, key: JSON.stringify(['file', path]), cwd, load: async () => {
    const isZh = resolveContextLocale(locale) === 'zh-CN';
    const file = await previewLocalFile(ref.path, { cwd });
    const prefix = isZh ? `文件：${file.path}\n` : `File: ${file.path}\n`;
    if (file.kind === 'image') {
      const image = await readImageThumbnail(file.path, { maxEdge: 1600 });
      return { label: ref.basename, text: prefix, image: { mime: image.mime, base64: image.base64 } };
    }
    if (file.kind === 'text') {
      const capped = limited(prefix + (file.text ?? ''), isZh);
      return {
        label: ref.basename,
        ...capped,
        note: file.truncated ? (isZh ? '文件预览已截断' : 'File preview truncated') : capped.note,
      };
    }
    if (file.kind === 'document' && file.mime === 'application/pdf' && file.streamPath) {
      const pdfjs = await import('pdfjs-dist');
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdfjs.getDocument({ url: convertFileSrc(file.streamPath), ...PDF_DOCUMENT_OPTIONS });
      try {
        const doc = await task.promise;
        let text = prefix;
        let extracted = '';
        for (let i = 1; i <= doc.numPages && text.length <= LIMIT; i++) {
          const page = await doc.getPage(i);
          const content = await page.getTextContent();
          const pageText = content.items.map(item => 'str' in item ? item.str : '').join(' ');
          extracted += pageText;
          text += (isZh ? `\n第 ${i} 页\n` : `\nPage ${i}\n`) + pageText;
        }
        if (!extracted.trim()) {
          throw new Error(
            isZh
              ? 'PDF 没有可提取的文字；扫描件暂不支持'
              : 'No extractable text found in PDF; scanned PDFs are not yet supported',
          );
        }
        return { label: ref.basename, ...limited(text, isZh) };
      } finally { await task.destroy(); }
    }
    if (file.kind === 'office' && file.streamPath) {
      if (/\.docx$/i.test(file.path)) {
        const response = await fetch(convertFileSrc(file.streamPath));
        if (!response.ok) {
          throw new Error(isZh ? '无法读取 Word 文件' : 'Unable to read Word file');
        }
        const mammoth = await import('mammoth/mammoth.browser');
        const result = await mammoth.extractRawText({ arrayBuffer: await response.arrayBuffer() });
        return { label: ref.basename, ...limited(prefix + result.value, isZh) };
      }
      const office = await previewOfficeDocument(file.path, { maxPages: 100 });
      const text = office.pages.map(page => new DOMParser().parseFromString(page.html, 'text/html').body.textContent ?? '').join('\n');
      const capped = limited(prefix + text, isZh);
      return {
        label: ref.basename,
        ...capped,
        note: office.truncated
          ? (isZh ? '文件页数过多，仅引用部分页面' : 'Too many pages; only part of the document is included')
          : capped.note,
      };
    }
    throw new Error(
      isZh
        ? '此文件类型暂不支持引用内容'
        : 'This file type is not supported for context references',
    );
  } };
}

export function browserSource(url?: string, browserId?: string, locale?: Locale): ContextSource {
  const initialIsZh = resolveContextLocale(locale) === 'zh-CN';
  return { label: initialIsZh ? '当前网页' : 'Current webpage', key: url ? JSON.stringify(['browser', browserId, url]) : undefined, load: async () => {
    const isZh = resolveContextLocale(locale) === 'zh-CN';
    const page = await invoke<{ url: string; title: string; text: string }>('floating_browser_page_context', browserId ? { browserId } : undefined);
    if (!page.text.trim()) {
      throw new Error(isZh ? '网页没有可读取的正文' : 'No readable content found on this webpage');
    }
    const body = isZh
      ? `网页：${page.title}\n地址：${page.url}\n\n${page.text}`
      : `Webpage: ${page.title}\nURL: ${page.url}\n\n${page.text}`;
    return { label: page.title || page.url, ...limited(body, isZh) };
  } };
}

export async function currentSource(locale?: Locale): Promise<ContextSource | undefined> {
  const visible = Array.from(visibleSources.values()).at(-1);
  if (visible) return visible;
  const { useStore: dynamicStore } = await import('@/store/useStore');
  const latestVisible = Array.from(visibleSources.values()).at(-1);
  if (latestVisible) return latestVisible;
  const state = dynamicStore.getState();
  const resolvedLocale = resolveContextLocale(locale, state.locale);
  const isZh = resolvedLocale === 'zh-CN';
  const previews = useFilePreviewTabs.getState();
  const tab = previews.tabs.find(item => item.id === previews.activeId);
  if (tab) return fileSource(tab.ref, tab.cwd, resolvedLocale);
  if (!state.activeSessionId) return { label: isZh ? '随手聊' : 'Quick Chat', key: JSON.stringify(['unscoped']), load: async () => undefined };
  return sessionSource(state.activeSessionId, state.composer.workspace, resolvedLocale);
}

// Reads the store at load time so each send sees the latest transcript; long sessions keep the newest part.
export function sessionSource(sessionId: string, workspace: string, locale?: Locale): ContextSource {
  const initialIsZh = resolveContextLocale(locale) === 'zh-CN';
  return { label: initialIsZh ? '当前会话' : 'Current session', live: true, key: JSON.stringify(['session', normalizePreviewPath(workspace), sessionId]), cwd: workspace, load: async () => {
    const { useStore: dynamicStore } = await import('@/store/useStore');
    const state = dynamicStore.getState();
    const isZh = resolveContextLocale(locale, state.locale) === 'zh-CN';
    if (state.activeSessionId !== sessionId) {
      throw new Error(isZh ? '会话已切换，请重新打开随手聊' : 'Session changed; please reopen Quick Chat');
    }
    const title = state.sessions.find(item => item.id === sessionId)?.title || (isZh ? '当前会话' : 'Current session');
    const messages = state.messages.filter(item => (item.role === 'user' || item.role === 'assistant') && item.text.trim());
    if (!messages.length) return undefined;
    const header = isZh ? `会话：${title}\n\n` : `Session: ${title}\n\n`;
    let transcript = messages
      .map(item => `${item.role === 'user' ? (isZh ? '用户' : 'User') : (isZh ? '助手' : 'Assistant')}${isZh ? '：' : ': '}${item.text}`)
      .join('\n\n');
    const notes: string[] = [];
    if (header.length + transcript.length > LIMIT) {
      const marker = isZh ? '……（更早的记录已省略）\n\n' : '... (earlier messages omitted)\n\n';
      transcript = marker + transcript.slice(-(LIMIT - header.length - marker.length));
      notes.push(isZh ? '会话过长，仅引用最近 6 万字' : 'Session too long; only the latest 60,000 characters are included');
    }
    let text = header + transcript;
    const omitted: string[] = [];
    for (const entry of extractSessionFiles(messages)) {
      if (text.length >= LIMIT) { omitted.push(entry.basename); continue; }
      try {
        const file = await previewLocalFile(entry.path, { cwd: state.composer.workspace });
        if (file.kind !== 'text' || file.text == null) { omitted.push(entry.basename); continue; }
        text += isZh
          ? `\n\n会话文件：${file.path}\n${file.text}${file.truncated ? '\n（文件已截断）' : ''}`
          : `\n\nSession file: ${file.path}\n${file.text}${file.truncated ? '\n(file truncated)' : ''}`;
      } catch { omitted.push(entry.basename); }
    }
    const result = limited(text, isZh);
    if (result.note) notes.push(isZh ? '会话文件内容过长，已截断' : 'Session file content too long; truncated');
    if (omitted.length) {
      notes.push(
        isZh
          ? `${omitted.length} 个会话文件未能作为文本读取`
          : `${omitted.length} session file${omitted.length === 1 ? '' : 's'} could not be read as text`,
      );
    }
    return { label: title, text: result.text, note: notes.join(isZh ? '；' : '; ') || undefined };
  } };
}

export function observeCurrentSource(changed: (source: ContextSource | undefined) => void, locale?: Locale): () => void {
  let lastKey: string | undefined;
  let stopped = false;
  let revision = 0;
  let stopStore: (() => void) | undefined;
  const check = () => {
    const current = ++revision;
    void currentSource(locale).then(source => {
      if (stopped || current !== revision || source?.key === lastKey) return;
      lastKey = source?.key;
      changed(source);
    });
  };
  window.addEventListener(SOURCE_CHANGED_EVENT, check);
  const stopPreviews = useFilePreviewTabs.subscribe(check);
  void import('@/store/useStore').then(({ useStore: dynamicStore }) => {
    if (stopped) return;
    stopStore = dynamicStore.subscribe(check);
    check();
  });
  return () => { stopped = true; window.removeEventListener(SOURCE_CHANGED_EVENT, check); stopStore?.(); stopPreviews(); };
}
