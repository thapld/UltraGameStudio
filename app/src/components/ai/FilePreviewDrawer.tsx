import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Code2,
  Columns2,
  ExternalLink,
  FileText,
  FileWarning,
  FolderOpen,
  Globe2,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Video,
  X,
} from 'lucide-react';
import { convertFileSrc } from '@tauri-apps/api/core';
import PreviewFloatingTools from '@/components/floatingTools/PreviewFloatingTools';
import { useMainSurface } from '@/components/MainSurface';
import { fileSource, registerVisibleSource } from '@/components/temporaryChat/context';
import {
  openLocalPath,
  previewLocalFile,
  tauriAvailable,
  type LocalFilePreview,
  type WorkspaceChangeFile,
  type WorkspaceChangeLine,
  type WorkspaceChangeLineKind,
} from '@/lib/tauri';
import { findAssetByPath } from '@/lib/downloadRegistry';
import { getDetachedPreviewState } from '@/lib/previewWindow';
import {
  extractCompareMetadataFromMeta,
  isDirectImageSource,
  type ImageDimensions,
} from '@/lib/reskinCompare';
import { useLocale } from '@/lib/useLocale';
import { type Locale } from '@/lib/i18n';
import { useFilePreviewTabs } from '@/store/filePreviewTabs';
import { cn } from '@/lib/cn';
import { createObjectUrlFromBase64, revokeObjectUrl } from '@/lib/objectUrl';
import { readWorkspaceFileDiffOnDemand } from '@/lib/scanHost';
import { useResizableWidth } from '@/lib/useResizableWidth';
import {
  displayFileRefPath,
  parentDirectoryPath,
  type FileRef,
} from './lib/filePath';
import { highlightCode } from './lib/highlight';
import Markdown from './Markdown';
import type { OpenFileFn } from './FileChip';
import OfficePreviewPane from './OfficePreviewPane';
import HtmlPreviewPane from './HtmlPreviewPane';
import PdfPreview from './PdfPreview';
import CopyButton from './CopyButton';
import { directImagePreviewSource } from './lib/imagePreview';
import ImagePreviewPane from './ImagePreviewPane';
import ImageComparePane from './ImageComparePane';
import PreviewZoomControls from './PreviewZoomControls';
import { useCtrlWheelZoom, usePreviewZoom } from './lib/previewZoom';

type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; file: LocalFilePreview }
  | { status: 'error'; message: string };

type DiffState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; diff: WorkspaceChangeFile | null }
  | { status: 'error'; message: string };

const HTML_PREVIEW_EXT = new Set(['html', 'htm', 'xhtml', 'xht', 'shtml', 'hta']);
const MARKDOWN_PREVIEW_EXT = new Set([
  'md',
  'mdx',
  'markdown',
  'mkd',
  'mkdn',
  'mdown',
  'mdwn',
  'mdtxt',
  'mdtext',
  'rmd',
  'qmd',
]);

type TextPreviewMode = 'code' | 'html' | 'markdown';
type FilePreviewDrawerVariant = 'overlay' | 'embedded' | 'main' | 'browser';

export interface FilePreviewCustomContent {
  label: string;
  path?: string;
  meta?: string;
  children: ReactNode;
}

export const FILE_PREVIEW_DRAWER_LAYOUT_EVENT =
  'ugs:file-preview-drawer-layout';

export interface FilePreviewDrawerLayoutDetail {
  id: string;
  open: boolean;
  width: number;
  expanded: boolean;
}

const FILE_PREVIEW_DEFAULT_WIDTH = 760;
const FILE_PREVIEW_MIN_WIDTH = 360;
const FILE_PREVIEW_MAX_WIDTH = 1280;
// Keep preview entries in place until their click switches the file; closing
// on pointerdown would reflow the chat before pointerup reaches the entry.
const FILE_PREVIEW_OUTSIDE_POINTER_IGNORE_SELECTOR =
  '[data-file-preview-ignore-outside-pointer="true"], ' +
  '[data-file-preview-trigger="true"]:not(:disabled)';

function publishFilePreviewDrawerLayout(
  detail: FilePreviewDrawerLayoutDetail,
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<FilePreviewDrawerLayoutDetail>(
      FILE_PREVIEW_DRAWER_LAYOUT_EVENT,
      { detail },
    ),
  );
}

function filePreviewMaxWidth(): number {
  if (typeof window === 'undefined') return FILE_PREVIEW_MAX_WIDTH;
  return Math.max(
    FILE_PREVIEW_MIN_WIDTH,
    Math.min(FILE_PREVIEW_MAX_WIDTH, window.innerWidth - 48),
  );
}

function filePreviewDefaultWidth(): number {
  return Math.min(FILE_PREVIEW_DEFAULT_WIDTH, filePreviewMaxWidth());
}

function shouldIgnoreOutsidePointer(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(FILE_PREVIEW_OUTSIDE_POINTER_IGNORE_SELECTOR) !== null
  );
}

function extensionFromPath(path: string): string {
  const clean = path.split(/[?#]/, 1)[0] ?? path;
  const base = clean.replace(/[\\/]+$/, '');
  const dot = base.lastIndexOf('.');
  if (dot === -1 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

function languageFromPath(path: string): string {
  const ext = extensionFromPath(path);
  if (ext === 'ts' || ext === 'tsx' || ext === 'mts' || ext === 'cts') return 'typescript';
  if (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'json' || ext === 'jsonc' || ext === 'json5') return 'json';
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return 'css';
  if (ext === 'html' || ext === 'htm' || ext === 'xml' || ext === 'svg' || ext === 'vue') {
    return 'xml';
  }
  if (MARKDOWN_PREVIEW_EXT.has(ext)) return 'markdown';
  if (ext === 'yml' || ext === 'yaml') return 'yaml';
  if (ext === 'py' || ext === 'pyw' || ext === 'pyi') return 'python';
  if (ext === 'rs') return 'rust';
  if (ext === 'sh' || ext === 'bash' || ext === 'zsh') return 'bash';
  if (ext === 'ps1' || ext === 'psm1' || ext === 'psd1') return 'powershell';
  if (ext === 'bat' || ext === 'cmd') return 'dos';
  if (ext === 'c' || ext === 'h') return 'c';
  if (ext === 'cc' || ext === 'cpp' || ext === 'cxx' || ext === 'hpp' || ext === 'hh') {
    return 'cpp';
  }
  if (ext === 'cs') return 'csharp';
  if (ext === 'glsl' || ext === 'vert' || ext === 'frag') return 'glsl';
  if (ext === 'hlsl' || ext === 'fx' || ext === 'fxh' || ext === 'usf' || ext === 'ush') {
    return 'hlsl';
  }
  if (ext === 'diff' || ext === 'patch' || ext === 'rej') return 'diff';
  return 'plaintext';
}

function textPreviewModeFromPath(path: string, mime?: string | null): TextPreviewMode {
  const normalizedMime = (mime ?? '').toLowerCase();
  const ext = extensionFromPath(path);
  if (normalizedMime.includes('html') || HTML_PREVIEW_EXT.has(ext)) return 'html';
  if (normalizedMime.includes('markdown') || MARKDOWN_PREVIEW_EXT.has(ext)) {
    return 'markdown';
  }
  return 'code';
}

export { rewriteLocalAssetsInHtml } from './lib/localHtmlAssets';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

function errorMessage(err: unknown, isZh = false): string {
  if (err instanceof Error && err.message === 'NO_BACKEND') {
    return isZh
      ? '当前浏览器模式不能读取本机文件。请使用桌面端预览。'
      : 'Local files cannot be read in browser mode. Use the desktop app to preview.';
  }
  return err instanceof Error ? err.message : String(err);
}

function useBase64ObjectUrl(
  base64: string | null | undefined,
  mime: string | null | undefined,
): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!base64 || !mime) return;

    let disposed = false;
    let createdUrl: string | null = null;
    let timer: number | null = null;

    const createUrl = async () => {
      try {
        const nextUrl = await createObjectUrlFromBase64(base64, mime);
        if (disposed) {
          revokeObjectUrl(nextUrl);
          return;
        }
        createdUrl = nextUrl;
        setUrl(createdUrl);
      } catch {
        if (!disposed) setUrl(`data:${mime};base64,${base64}`);
      }
    };

    timer = window.setTimeout(() => {
      void createUrl();
    }, 0);

    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      revokeObjectUrl(createdUrl);
    };
  }, [base64, mime]);

  return url;
}

type DiffLineTone = 'added' | 'deleted' | 'replacedAdded' | 'replacedDeleted';

interface DiffPreviewRow {
  key: string;
  text: string;
  newLine: number | null;
  oldLine: number | null;
  anchorLine: number;
  tone: DiffLineTone | null;
  marker: string;
  virtual: boolean;
}

function splitPreviewLines(text: string): string[] {
  if (text.length === 0) return [''];
  const lines = text.split(/\r\n|\r|\n/);
  if (/[ \t]*\r?\n$/.test(text) && lines.length > 1) lines.pop();
  return lines.length > 0 ? lines : [''];
}

function isAddedDiffKind(kind: WorkspaceChangeLineKind): boolean {
  return kind === 'added' || kind === 'replacedAdded';
}

function isDeletedDiffKind(kind: WorkspaceChangeLineKind): boolean {
  return kind === 'deleted' || kind === 'replacedDeleted';
}

function clampLine(line: number, totalLines: number): number {
  return Math.max(1, Math.min(Math.max(1, totalLines + 1), line));
}

function deletedAnchorLine(
  diffLines: WorkspaceChangeLine[],
  index: number,
  totalLines: number,
): number {
  for (let next = index + 1; next < diffLines.length; next += 1) {
    const newLine = diffLines[next]?.newLine;
    if (typeof newLine === 'number' && newLine > 0) {
      return clampLine(newLine, totalLines);
    }
  }
  for (let previous = index - 1; previous >= 0; previous -= 1) {
    const newLine = diffLines[previous]?.newLine;
    if (typeof newLine === 'number' && newLine > 0) {
      return clampLine(newLine + 1, totalLines);
    }
  }
  const oldLine = diffLines[index]?.oldLine;
  return clampLine(typeof oldLine === 'number' && oldLine > 0 ? oldLine : 1, totalLines);
}

function buildDiffPreviewRows(text: string, diff: WorkspaceChangeFile | null): DiffPreviewRow[] {
  const lines = splitPreviewLines(text);
  const totalLines = lines.length;
  const currentLineKinds = new Map<number, DiffLineTone>();
  const deletedBefore = new Map<number, WorkspaceChangeLine[]>();

  for (let index = 0; index < (diff?.lines.length ?? 0); index += 1) {
    const line = diff?.lines[index];
    if (!line) continue;
    if (isAddedDiffKind(line.kind) && typeof line.newLine === 'number') {
      currentLineKinds.set(line.newLine, line.kind);
    } else if (isDeletedDiffKind(line.kind)) {
      const anchor = deletedAnchorLine(diff?.lines ?? [], index, totalLines);
      const bucket = deletedBefore.get(anchor) ?? [];
      bucket.push(line);
      deletedBefore.set(anchor, bucket);
    }
  }

  const rows: DiffPreviewRow[] = [];
  for (let lineNo = 1; lineNo <= totalLines + 1; lineNo += 1) {
    const deleted = deletedBefore.get(lineNo) ?? [];
    for (let index = 0; index < deleted.length; index += 1) {
      const line = deleted[index];
      rows.push({
        key: `deleted:${line.oldLine ?? lineNo}:${index}:${line.content}`,
        text: line.content,
        newLine: null,
        oldLine: line.oldLine ?? null,
        anchorLine: lineNo,
        tone: line.kind,
        marker: '-',
        virtual: true,
      });
    }

    if (lineNo > totalLines) continue;
    const tone = currentLineKinds.get(lineNo) ?? null;
    rows.push({
      key: `line:${lineNo}`,
      text: lines[lineNo - 1] ?? '',
      newLine: lineNo,
      oldLine: null,
      anchorLine: lineNo,
      tone,
      marker: tone ? '+' : '',
      virtual: false,
    });
  }

  return rows;
}

function minimapTop(line: number, totalLines: number): string {
  if (totalLines <= 1) return '0%';
  const top = ((Math.max(1, Math.min(totalLines, line)) - 1) / (totalLines - 1)) * 100;
  return `${top.toFixed(3)}%`;
}

function DiffCodePreview({
  filePath,
  text,
  diff,
  language,
  zoom,
  onZoom,
  targetStartLine,
  targetEndLine,
  jumpKey,
  isZh = false,
}: {
  filePath: string;
  text: string;
  diff: WorkspaceChangeFile | null;
  language: string;
  zoom: number;
  onZoom: (value: number) => void;
  targetStartLine?: number;
  targetEndLine?: number;
  jumpKey?: number;
  isZh?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useCtrlWheelZoom(scrollRef, zoom, onZoom);
  const rows = useMemo(() => buildDiffPreviewRows(text, diff), [diff, text]);
  const highlightedRows = useMemo(
    () =>
      rows.map((row) => {
        const highlighted = highlightCode(row.text, language);
        return { ...row, html: highlighted.html || ' ', highlightClass: highlighted.className };
      }),
    [language, rows],
  );
  const totalLines = useMemo(() => splitPreviewLines(text).length, [text]);
  const lineNumberWidth = Math.max(3, String(totalLines).length + 1);
  const markers = highlightedRows.filter((row) => row.tone);
  const targetRange = useMemo(() => {
    if (!targetStartLine || targetStartLine < 1 || totalLines < 1) return null;
    const start = Math.min(targetStartLine, totalLines);
    const rawEnd =
      targetEndLine && targetEndLine >= targetStartLine ? targetEndLine : targetStartLine;
    const end = Math.min(rawEnd, totalLines);
    return { start, end };
  }, [targetEndLine, targetStartLine, totalLines]);

  const scrollToLine = useCallback((line: number) => {
    const root = scrollRef.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>(
      `[data-vcs-line="${line}"], [data-vcs-anchor="${line}"]`,
    );
    target?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, []);

  useEffect(() => {
    if (!targetRange) return;
    scrollToLine(targetRange.start);
  }, [filePath, jumpKey, scrollToLine, targetRange?.end, targetRange?.start]);

  return (
    <div className="ai-file-preview-diff">
      <div ref={scrollRef} className="ai-file-preview-diff__scroll" tabIndex={0}>
        <div
          className="ai-file-preview-diff__code"
          style={{ '--line-number-width': `${lineNumberWidth}ch`, zoom } as CSSProperties}
        >
          {highlightedRows.map((row) => {
            const isTargetLine =
              !row.virtual &&
              row.newLine !== null &&
              targetRange !== null &&
              row.newLine >= targetRange.start &&
              row.newLine <= targetRange.end;
            return (
              <div
                key={row.key}
                data-vcs-line={row.newLine ?? undefined}
                data-vcs-anchor={row.anchorLine}
                data-vcs-kind={row.tone ?? undefined}
                data-target-line={isTargetLine ? 'true' : undefined}
                className={
                  'ai-file-preview-diff__line' +
                  (row.tone ? ` ai-file-preview-diff__line--${row.tone}` : '') +
                  (row.virtual ? ' ai-file-preview-diff__line--virtual' : '') +
                  (isTargetLine ? ' ai-file-preview-diff__line--target' : '')
                }
              >
                <span className="ai-file-preview-diff__line-no">
                  {row.virtual ? row.oldLine ?? '' : row.newLine}
                </span>
                <span className="ai-file-preview-diff__marker">{row.marker}</span>
                <code
                  className={`ai-file-preview-diff__text ${row.highlightClass}`}
                  dangerouslySetInnerHTML={{ __html: row.html }}
                />
              </div>
            );
          })}
        </div>
      </div>
      {markers.length > 0 && (
        <div className="ai-file-preview-diff__minimap" aria-label={isZh ? '差异缩略条' : 'Diff minimap'}>
          {markers.map((row, index) => (
            <button
              key={`${row.key}:marker:${index}`}
              type="button"
              className={
                'ai-file-preview-diff__minimap-mark ' +
                (row.tone ? `ai-file-preview-diff__minimap-mark--${row.tone}` : '')
              }
              style={{ top: minimapTop(row.anchorLine, totalLines) }}
              title={isZh ? `跳转到第 ${row.anchorLine} 行` : `Jump to line ${row.anchorLine}`}
              aria-label={isZh ? `跳转到第 ${row.anchorLine} 行` : `Jump to line ${row.anchorLine}`}
              onClick={() => scrollToLine(row.anchorLine)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MarkdownFilePreview({
  file,
  cwd,
  onOpenFile,
  locale,
}: {
  file: LocalFilePreview;
  cwd?: string;
  onOpenFile: OpenFileFn;
  locale: Locale;
}) {
  const isZh = locale === 'zh-CN';
  const { zoom, setZoom } = usePreviewZoom(file.path);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<{ src: string; alt: string } | null>(null);
  useCtrlWheelZoom(scrollRef, zoom, setZoom);
  useEffect(() => { setImage(null); }, [file.path]);
  useEffect(() => {
    if (!image) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); setImage(null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [image]);
  const docDir = file.path ? parentDirectoryPath(file.path) : cwd;
  return <div className="relative flex min-h-0 flex-1 flex-col bg-bg">
    <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
      <FileText size={12} />{file.mime ?? 'text/markdown'} · {formatBytes(file.sizeBytes)}
      <div className="ml-auto"><PreviewZoomControls zoom={zoom} onZoom={setZoom} locale={locale} /></div>
    </div>
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto p-4">
      <div style={{ zoom }} onClickCapture={(event) => {
        const target = event.target;
        if (!(target instanceof HTMLImageElement) || !(target.currentSrc || target.src)) return;
        event.preventDefault(); event.stopPropagation();
        setImage({ src: target.currentSrc || target.src, alt: target.alt || (isZh ? '图片预览' : 'Image preview') });
      }}>
        <Markdown text={file.text ?? ''} cwd={docDir} onOpenFile={onOpenFile} />
      </div>
    </div>
    {image && <div role="dialog" aria-label={isZh ? '图片查看' : 'Image viewer'} className="absolute inset-0 z-10 flex flex-col bg-bg">
      <div className="flex justify-end border-b border-border-soft px-3 py-1.5" onClick={(event) => { if (event.target === event.currentTarget) setImage(null); }}><button type="button" onClick={() => setImage(null)} className="rounded px-2 py-1 text-xs text-fg-dim hover:bg-panel-2">{isZh ? '关闭' : 'Close'}</button></div>
      <ImagePreviewPane src={image.src} alt={image.alt} locale={locale} onDismiss={() => setImage(null)} />
    </div>}
  </div>;
}

function ImageCompareToolbar({
  beforeStatus,
  beforeError,
  hasBeforeImage,
  hasCompareSource,
  compareViewActive,
  hasManualCompare,
  onToggleCompare,
  onPickCompare,
  onClearCompare,
  isZh = false,
}: {
  beforeStatus: PreviewState['status'];
  beforeError?: string;
  hasBeforeImage: boolean;
  hasCompareSource: boolean;
  compareViewActive: boolean;
  hasManualCompare: boolean;
  onToggleCompare: () => void;
  onPickCompare: () => void;
  onClearCompare: () => void;
  isZh?: boolean;
}) {
  return (
    <>
      {beforeStatus === 'loading' && (
        <span className="ml-2 inline-flex items-center gap-1 text-accent">
          <Loader2 size={10} className="animate-spin" />{isZh ? '加载对比原图中…' : 'Loading Before image…'}
        </span>
      )}
      {beforeStatus === 'error' && beforeError && (
        <span role="status" className="ml-2 text-status-error">
          {isZh ? `对比原图读取失败：${beforeError}` : `Failed to load Before image: ${beforeError}`}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {hasBeforeImage && (
          <button
            type="button"
            data-preview-compare-toggle="true"
            onClick={onToggleCompare}
            className="inline-flex items-center gap-1 rounded border border-border-soft px-1.5 py-0.5 text-[10px] text-fg-dim hover:border-accent hover:text-fg"
          >
            <Columns2 size={11} />
            {compareViewActive ? (isZh ? '单图视图' : 'Single View') : (isZh ? 'Before/After 对比' : 'Before/After Compare')}
          </button>
        )}
        {tauriAvailable() && (
          <button
            type="button"
            onClick={onPickCompare}
            className="rounded border border-border-soft px-1.5 py-0.5 text-[10px] text-fg-dim hover:border-accent hover:text-fg"
          >
            {hasCompareSource ? (isZh ? '更换原图…' : 'Change Before…') : (isZh ? '对比原图…' : 'Compare Before…')}
          </button>
        )}
        {hasManualCompare && (
          <button
            type="button"
            onClick={onClearCompare}
            className="rounded border border-border-soft px-1.5 py-0.5 text-[10px] text-fg-dim hover:border-accent hover:text-fg"
          >
            {isZh ? '清除对比' : 'Clear Compare'}
          </button>
        )}
      </div>
    </>
  );
}

interface NestedPreviewState {
  ref: FileRef;
  cwd?: string;
  jumpKey: number;
}

export default function FilePreviewDrawer({
  refData,
  customContent = null,
  cwd,
  previewFile = previewLocalFile,
  diffEnabled = false,
  canOpenExternally = true,
  compareBeforePath,
  compareBeforeUrl,
  compareBeforeDimensions,
  compareAfterDimensions,
  variant = 'overlay',
  overlayContainerRef,
  expandToMain = false,
  active = true,
  jumpKey,
  onNavigateFile,
  onOpenChat,
  onClose,
  locale: localeProp,
}: {
  refData: FileRef | null;
  customContent?: FilePreviewCustomContent | null;
  cwd?: string;
  previewFile?: typeof previewLocalFile;
  diffEnabled?: boolean;
  canOpenExternally?: boolean;
  compareBeforePath?: string | null;
  compareBeforeUrl?: string | null;
  compareBeforeDimensions?: ImageDimensions | null;
  compareAfterDimensions?: ImageDimensions | null;
  variant?: FilePreviewDrawerVariant;
  overlayContainerRef?: RefObject<HTMLElement>;
  expandToMain?: boolean;
  active?: boolean;
  jumpKey?: number;
  onNavigateFile?: (ref: FileRef, cwd?: string) => void;
  onOpenChat?: () => void;
  onClose: () => void;
  locale?: Locale;
}) {
  const locale = useLocale(localeProp);
  const isZh = locale === 'zh-CN';
  const drawerId = useId();
  const embedded = variant !== 'overlay';
  const main = variant === 'main';
  const browser = variant === 'browser';
  const openMainPreview = useFilePreviewTabs((state) => state.open);
  const { setSurface } = useMainSurface();
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const [diffState, setDiffState] = useState<DiffState>({ status: 'idle' });
  const [isExpanded, setIsExpanded] = useState(false);
  const [nestedPreview, setNestedPreview] = useState<NestedPreviewState | null>(null);
  const [manualJumpCount, setManualJumpCount] = useState(0);
  const [manualComparePath, setManualComparePath] = useState<string | null>(null);
  const [detachedComparePath, setDetachedComparePath] = useState<string | null>(null);
  const [beforeFileState, setBeforeFileState] = useState<PreviewState>({ status: 'idle' });
  const [compareViewActive, setCompareViewActive] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);
  const embeddedPanelRef = useRef<HTMLDivElement | null>(null);
  const { width, onResizeStart } = useResizableWidth({
    storageKey: 'ultragamestudio.filePreviewWidth.v1',
    defaultWidth: filePreviewDefaultWidth(),
    min: FILE_PREVIEW_MIN_WIDTH,
    max: filePreviewMaxWidth(),
    edge: 'left',
  });
  const open = Boolean(refData || customContent);
  const directImageSource = directImagePreviewSource(refData);
  const refPath = refData?.path ?? null;

  useEffect(() => {
    setNestedPreview(null);
    setManualComparePath(null);
    setDetachedComparePath(null);
    setBeforeFileState({ status: 'idle' });
  }, [refPath, customContent]);

  useEffect(() => {
    if (!refData || customContent || directImageSource || !active || browser) return;
    return registerVisibleSource(fileSource(refData, cwd));
  }, [refData, cwd, customContent, directImageSource, active, browser]);

  useEffect(() => {
    if (embedded || overlayContainerRef) return;
    publishFilePreviewDrawerLayout({
      id: drawerId,
      open,
      width: open
        ? Math.round(isExpanded ? window.innerWidth : width)
        : 0,
      expanded: open && isExpanded,
    });
  }, [drawerId, embedded, isExpanded, open, overlayContainerRef, width]);

  useEffect(
    () => () => {
      if (embedded || overlayContainerRef) return;
      publishFilePreviewDrawerLayout({
        id: drawerId,
        open: false,
        width: 0,
        expanded: false,
      });
    },
    [drawerId, embedded, overlayContainerRef],
  );

  useEffect(() => {
    if (embedded && isExpanded) setIsExpanded(false);
  }, [embedded, isExpanded]);

  useEffect(() => {
    if (!refPath || customContent || directImageSource) {
      setState({ status: 'idle' });
      setIsExpanded(false);
      return;
    }

    let disposed = false;
    // A main preview is keyed by the resolved file. Keep its reader mounted during a re-read.
    setState((previous) => main && previous.status === 'ready' ? previous : { status: 'loading' });
    void previewFile(refPath, { cwd })
      .then((file) => {
        if (!disposed) setState({ status: 'ready', file });
      })
      .catch((err) => {
        if (!disposed) setState({ status: 'error', message: errorMessage(err, isZh) });
      });
    return () => {
      disposed = true;
    };
  }, [customContent, cwd, directImageSource, isZh, main, previewFile, refPath]);

  useEffect(() => {
    if (!refPath || !cwd || customContent || directImageSource || !diffEnabled) {
      setDiffState({ status: 'idle' });
      return;
    }

    let disposed = false;
    setDiffState({ status: 'loading' });
    void readWorkspaceFileDiffOnDemand({ rootPath: cwd, path: refPath })
      .then((diff) => {
        if (!disposed) setDiffState({ status: 'ready', diff });
      })
      .catch((err) => {
        if (!disposed) setDiffState({ status: 'error', message: errorMessage(err, isZh) });
      });
    return () => {
      disposed = true;
    };
  }, [customContent, cwd, diffEnabled, directImageSource, isZh, refPath]);

  useEffect(() => {
    if (!open || !active || nestedPreview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (!embedded && isExpanded) {
        setIsExpanded(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, embedded, isExpanded, nestedPreview, onClose, open]);

  useEffect(() => {
    if (!open || !active || main || browser) return;
    const onPointerDown = (event: PointerEvent) => {
      if (shouldIgnoreOutsidePointer(event.target)) return;
      const target = event.target as Node | null;
      if (!target) return;
      const panel = embedded ? embeddedPanelRef.current : asideRef.current;
      if (panel && panel.contains(target)) return;
      onClose();
    };
    // Defer registration so the click that opened the preview doesn't immediately close it.
    const timer = window.setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown, true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [active, browser, embedded, main, onClose, open]);

  const file = state.status === 'ready' ? state.file : null;
  const { zoom: textZoom, setZoom: setTextZoom } = usePreviewZoom(file?.path ?? '');
  const imageUrl = useBase64ObjectUrl(
    file?.kind === 'image' ? file.base64 : null,
    file?.kind === 'image' ? file.mime : null,
  );
  const resolvedTargetPath =
    file?.path ?? directImageSource ?? (refData ? displayFileRefPath(refData, cwd) : '');
  const assetCompareMeta = useMemo(() => {
    const entry = findAssetByPath(resolvedTargetPath);
    return extractCompareMetadataFromMeta(entry?.meta);
  }, [resolvedTargetPath]);
  useEffect(() => {
    if (
      variant !== 'main' ||
      customContent ||
      compareBeforePath ||
      compareBeforeUrl ||
      assetCompareMeta.compareBeforePath ||
      assetCompareMeta.compareBeforeUrl ||
      !refPath ||
      typeof window === 'undefined' ||
      !tauriAvailable()
    ) {
      return;
    }
    const previewWindowId = new URLSearchParams(window.location.search).get('previewWindow');
    if (!previewWindowId) return;
    let disposed = false;
    void getDetachedPreviewState(previewWindowId)
      .then((winState) => {
        if (disposed) return;
        const matchingTab = winState.tabs.find(
          (tab) => tab.payload.kind === 'file' && tab.payload.ref.path === refPath,
        );
        if (matchingTab?.payload.kind === 'file' && matchingTab.payload.compareBeforePath) {
          setDetachedComparePath(matchingTab.payload.compareBeforePath);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [
    assetCompareMeta.compareBeforePath,
    assetCompareMeta.compareBeforeUrl,
    compareBeforePath,
    compareBeforeUrl,
    customContent,
    refPath,
    variant,
  ]);
  const effectiveBeforePath =
    manualComparePath ??
    (compareBeforePath?.trim() || null) ??
    detachedComparePath ??
    assetCompareMeta.compareBeforePath;
  const effectiveBeforeUrl = manualComparePath
    ? null
    : (compareBeforeUrl?.trim() || null) ?? assetCompareMeta.compareBeforeUrl;
  const resolvedBeforeDimensions = compareBeforeDimensions ?? assetCompareMeta.originalDimensions;
  const resolvedAfterDimensions = compareAfterDimensions ?? assetCompareMeta.afterDimensions;
  const hasCompareSource = Boolean(effectiveBeforeUrl || effectiveBeforePath);
  useEffect(() => {
    setCompareViewActive(hasCompareSource);
  }, [hasCompareSource, refPath]);
  const isImagePreview = Boolean(!customContent && (directImageSource || file?.kind === 'image'));
  useEffect(() => {
    if (!isImagePreview || !effectiveBeforePath || effectiveBeforeUrl || isDirectImageSource(effectiveBeforePath)) {
      setBeforeFileState({ status: 'idle' });
      return;
    }
    let disposed = false;
    setBeforeFileState({ status: 'loading' });
    void previewFile(effectiveBeforePath, { cwd })
      .then((loaded) => {
        if (!disposed) setBeforeFileState({ status: 'ready', file: loaded });
      })
      .catch((err) => {
        if (!disposed) setBeforeFileState({ status: 'error', message: errorMessage(err, isZh) });
      });
    return () => {
      disposed = true;
    };
  }, [cwd, effectiveBeforePath, effectiveBeforeUrl, isImagePreview, isZh, previewFile]);
  const beforeFile = beforeFileState.status === 'ready' ? beforeFileState.file : null;
  const beforeObjectUrl = useBase64ObjectUrl(
    beforeFile?.kind === 'image' ? beforeFile.base64 : null,
    beforeFile?.kind === 'image' ? beforeFile.mime : null,
  );
  const beforeImageSrc = useMemo(() => {
    if (effectiveBeforeUrl) return effectiveBeforeUrl;
    if (effectiveBeforePath && isDirectImageSource(effectiveBeforePath)) {
      return effectiveBeforePath.trim();
    }
    if (beforeFile?.kind === 'image') {
      return beforeFile.streamPath ? convertFileSrc(beforeFile.streamPath) : beforeObjectUrl;
    }
    return null;
  }, [beforeFile, beforeObjectUrl, effectiveBeforePath, effectiveBeforeUrl]);
  const handlePickCompareBefore = useCallback(async () => {
    if (!tauriAvailable()) return;
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({
      multiple: false,
      title: isZh ? '选择对比原图 (Before)' : 'Select Original Image (Before)',
      filters: [{ name: isZh ? '图片' : 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
    });
    const selected = typeof picked === 'string' ? picked.trim() : '';
    if (!selected) return;
    setManualComparePath(selected);
    setCompareViewActive(true);
  }, [isZh]);
  const handleClearCompareBefore = useCallback(() => {
    setManualComparePath(null);
    setDetachedComparePath(null);
    setCompareViewActive(false);
  }, []);
  const docDir = file?.path ? parentDirectoryPath(file.path) : cwd;
  const linkedPreviewFile = useMemo<typeof previewLocalFile>(() => {
    if (!docDir || !cwd || docDir === cwd) return previewFile;
    return async (targetPath, opts) => {
      try {
        return await previewFile(targetPath, opts);
      } catch (firstError) {
        if (opts?.cwd && opts.cwd !== cwd) {
          return await previewFile(targetPath, { ...opts, cwd });
        }
        throw firstError;
      }
    };
  }, [cwd, docDir, previewFile]);
  const handleNestedNavigate = useCallback((nextRef: FileRef, nextCwd?: string) => {
    setNestedPreview((prev) => ({
      ref: nextRef,
      cwd: nextCwd,
      jumpKey: (prev?.jumpKey ?? 0) + 1,
    }));
  }, []);
  const handleCloseNested = useCallback(() => setNestedPreview(null), []);
  const handleOpenMarkdownFile = useCallback<OpenFileFn>(
    (targetRef, intent) => {
      const linkCwd = docDir || cwd;
      if (intent?.reveal) {
        void openLocalPath(targetRef.path, { cwd: linkCwd, reveal: true });
        return;
      }
      if (intent?.openContainingFolder) {
        const parent = parentDirectoryPath(targetRef.path) || linkCwd;
        if (!parent) return;
        void openLocalPath(parent, { cwd: linkCwd });
        return;
      }
      if (onNavigateFile) {
        onNavigateFile(targetRef, linkCwd);
        return;
      }
      handleNestedNavigate(targetRef, linkCwd);
    },
    [cwd, docDir, handleNestedNavigate, onNavigateFile],
  );
  const label = customContent?.label ?? file?.fileName ?? refData?.basename ?? (isZh ? '文件预览' : 'File Preview');
  const path =
    customContent?.path ??
    file?.path ??
    directImageSource ??
    (refData ? displayFileRefPath(refData, cwd) : '');
  // System actions belong to the file reference, not the preview decoder.
  const externalPath = !customContent && !directImageSource && refData
    ? file?.path ?? displayFileRefPath(refData, cwd)
    : null;
  const lineSuffix = refData?.startLine
    ? `:${refData.startLine}${refData.endLine ? `-${refData.endLine}` : ''}`
    : '';
  const textPreviewMode =
    file?.kind === 'text' ? textPreviewModeFromPath(file.path, file.mime) : 'code';
  const vcsDiff = diffState.status === 'ready' ? diffState.diff : null;

  if (!open) return null;

  const panelContent = (
    <>
        {!embedded && !isExpanded && (
          <div
            onMouseDown={onResizeStart}
            title={isZh ? '拖动调整预览宽度' : 'Drag to resize preview width'}
            aria-label={isZh ? '拖动调整预览宽度' : 'Drag to resize preview width'}
            className="group absolute -left-1 bottom-0 top-0 z-20 flex w-2 cursor-col-resize items-center justify-center"
          >
            <div className="h-full w-0.5 bg-transparent transition-colors group-hover:bg-accent/50" />
          </div>
        )}
        {!browser && <header className="flex min-h-0 shrink-0 items-start gap-2 border-b border-border-soft px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-medium text-fg" title={path}>
                {label}
                {lineSuffix && <span className="text-fg-faint">{lineSuffix}</span>}
              </span>
            </div>
            <div
              className="mt-0.5 truncate font-mono text-[10px] text-fg-faint"
              title={path || customContent?.meta}
            >
              {path || customContent?.meta}
            </div>
          </div>
          {!main && (!overlayContainerRef || expandToMain) && refData && !customContent && (
            <button
              type="button"
              onClick={() => {
                openMainPreview({
                  ref: refData, cwd, previewFile, diffEnabled, canOpenExternally,
                });
                setSurface('chat');
                onClose();
              }}
              title={isZh ? '在主区域预览' : 'Preview in main area'}
              aria-label={isZh ? '在主区域预览' : 'Preview in main area'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel-2 text-fg-dim transition-colors hover:border-accent hover:text-fg"
            >
              <Maximize2 size={14} />
            </button>
          )}
          {!embedded && !expandToMain && (
            <button
              type="button"
              onClick={() => setIsExpanded((value) => !value)}
              title={isExpanded ? (isZh ? '还原预览宽度' : 'Restore preview width') : overlayContainerRef ? (isZh ? '占满区域' : 'Fill pane') : (isZh ? '占满窗口' : 'Fill window')}
              aria-label={isExpanded ? (isZh ? '还原预览宽度' : 'Restore preview width') : overlayContainerRef ? (isZh ? '占满区域' : 'Fill pane') : (isZh ? '占满窗口' : 'Fill window')}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel-2 text-fg-dim transition-colors hover:border-accent hover:text-fg"
            >
              {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          {externalPath && canOpenExternally && (
            <button
              type="button"
              onClick={() => {
                // Jump straight to the folder that holds this file. The header
                // path is otherwise only copyable text, so a deep asset or a
                // generated artifact buried under .ultragamestudio/ could not be
                // located on disk from inside the preview.
                void openLocalPath(externalPath, { reveal: true }).then((opened) => {
                  if (!opened && typeof window !== 'undefined') {
                    window.alert(isZh ? `无法在文件管理器中定位该文件：\n${externalPath}` : `Unable to reveal file in folder:\n${externalPath}`);
                  }
                });
              }}
              title={isZh ? '在文件夹中显示' : 'Reveal in folder'}
              aria-label={isZh ? '在文件夹中显示' : 'Reveal in folder'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel-2 text-fg-dim transition-colors hover:border-accent hover:text-fg"
            >
              <FolderOpen size={14} />
            </button>
          )}
          {externalPath && canOpenExternally && (
            <button
              type="button"
              onClick={() => {
                void openLocalPath(externalPath).then((opened) => {
                  if (!opened && typeof window !== 'undefined') {
                    window.alert(isZh ? `无法用系统默认程序打开该文件：\n${externalPath}` : `Unable to open file with system default app:\n${externalPath}`);
                  }
                });
              }}
              title={isZh ? '用系统默认程序打开' : 'Open with default app'}
              aria-label={isZh ? '用系统默认程序打开' : 'Open with default app'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel-2 text-fg-dim transition-colors hover:border-accent hover:text-fg"
            >
              <ExternalLink size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={isZh ? '关闭' : 'Close'}
            aria-label={isZh ? '关闭' : 'Close'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-border-soft hover:text-fg"
          >
            <X size={15} />
          </button>
        </header>}
        {!browser && refData && !customContent && !directImageSource && active && (
          <PreviewFloatingTools label={isZh ? '针对当前文件随手聊' : 'Quick Chat about this file'} source={() => fileSource(refData, cwd)} onOpen={main ? onOpenChat : undefined}
            className="ugs-file-preview-floating-tools" />
        )}

        {customContent && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
            {customContent.meta && (
              <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
                <FileText size={12} />
                {customContent.meta}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-hidden">{customContent.children}</div>
          </div>
        )}

        {!customContent && state.status === 'loading' && (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-fg-dim">
            <Loader2 size={16} className="animate-spin text-accent" />
            {isZh ? '读取中' : 'Loading'}
          </div>
        )}

        {!customContent && directImageSource && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <ImageIcon size={12} />
              {directImageSource.startsWith('data:') ? (isZh ? '嵌入图片' : 'Embedded image') : (isZh ? '远程图片' : 'Remote image')}
              <ImageCompareToolbar
                beforeStatus={beforeFileState.status}
                beforeError={beforeFileState.status === 'error' ? beforeFileState.message : undefined}
                hasBeforeImage={Boolean(beforeImageSrc)}
                hasCompareSource={hasCompareSource}
                compareViewActive={compareViewActive}
                hasManualCompare={Boolean(manualComparePath)}
                onToggleCompare={() => setCompareViewActive((prev) => !prev)}
                onPickCompare={() => void handlePickCompareBefore()}
                onClearCompare={handleClearCompareBefore}
                isZh={isZh}
              />
            </div>
            {compareViewActive && beforeImageSrc ? (
              <ImageComparePane
                beforeSrc={beforeImageSrc}
                afterSrc={directImageSource}
                beforeAlt={assetCompareMeta.compareBeforeLabel ?? (isZh ? '原图 (Before)' : 'Original (Before)')}
                afterAlt={refData?.basename ?? (isZh ? '图片预览' : 'Image preview')}
                beforeDimensions={resolvedBeforeDimensions}
                afterDimensions={resolvedAfterDimensions}
                onClearCompare={() => setCompareViewActive(false)}
              />
            ) : (
              <ImagePreviewPane src={directImageSource} alt={refData?.basename ?? (isZh ? '图片预览' : 'Image preview')} locale={locale} />
            )}
          </div>
        )}

        {!customContent && state.status === 'error' && (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-md border border-status-error/40 bg-status-error/10 p-4 text-sm leading-relaxed text-fg-dim">
              <div className="mb-2 flex items-center gap-2 font-medium text-status-error">
                <FileWarning size={16} />
                {isZh ? '无法预览' : 'Unable to preview'}
              </div>
              <div className="mb-3">{state.message}</div>
              {refData && (
                <CopyButton
                  value={displayFileRefPath(refData, cwd)}
                  title={isZh ? '复制路径' : 'Copy path'}
                  label={isZh ? '复制路径' : 'Copy path'}
                  className="text-xs"
                />
              )}
            </div>
          </div>
        )}

        {!customContent && file?.truncated && (
          <div className="shrink-0 border-b border-accent-3/30 bg-accent-3/10 px-3 py-1.5 text-xs text-accent-3">
            {isZh ? `文件较大，已截断显示。原始大小 ${formatBytes(file.sizeBytes)}。` : `File is large and has been truncated. Original size ${formatBytes(file.sizeBytes)}.`}
          </div>
        )}

        {file?.kind === 'image' && file.mime && (file.streamPath || imageUrl) && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <ImageIcon size={12} />
              {file.mime} · {formatBytes(file.sizeBytes)}
              <ImageCompareToolbar
                beforeStatus={beforeFileState.status}
                beforeError={beforeFileState.status === 'error' ? beforeFileState.message : undefined}
                hasBeforeImage={Boolean(beforeImageSrc)}
                hasCompareSource={hasCompareSource}
                compareViewActive={compareViewActive}
                hasManualCompare={Boolean(manualComparePath)}
                onToggleCompare={() => setCompareViewActive((prev) => !prev)}
                onPickCompare={() => void handlePickCompareBefore()}
                onClearCompare={handleClearCompareBefore}
                isZh={isZh}
              />
            </div>
            {compareViewActive && beforeImageSrc ? (
              <ImageComparePane
                beforeSrc={beforeImageSrc}
                afterSrc={file.streamPath ? convertFileSrc(file.streamPath) : (imageUrl ?? '')}
                beforeAlt={assetCompareMeta.compareBeforeLabel ?? (isZh ? '原图 (Before)' : 'Original (Before)')}
                afterAlt={file.fileName}
                beforeDimensions={resolvedBeforeDimensions}
                afterDimensions={resolvedAfterDimensions}
                onClearCompare={() => setCompareViewActive(false)}
              />
            ) : (
              <ImagePreviewPane
                src={file.streamPath ? convertFileSrc(file.streamPath) : (imageUrl ?? '')}
                alt={file.fileName}
                locale={locale}
              />
            )}
          </div>
        )}

        {file?.kind === 'video' && file.mime && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <Video size={12} />
              {file.mime} · {formatBytes(file.sizeBytes)}
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center bg-black p-4">
              <video
                src={convertFileSrc(file.streamPath ?? file.path)}
                controls
                preload="metadata"
                className="max-h-full max-w-full rounded border border-border bg-black"
              />
            </div>
          </div>
        )}

        {file?.kind === 'text' && textPreviewMode === 'html' && (
          <div className="flex min-h-0 flex-1 flex-col bg-bg">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft bg-panel px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <Globe2 size={12} />
              {file.mime ?? 'text/html'} · {formatBytes(file.sizeBytes)}
            </div>
            <HtmlPreviewPane file={file} openLinksExternally={main} locale={locale} />
          </div>
        )}

        {file?.kind === 'text' && textPreviewMode === 'markdown' && (
          <MarkdownFilePreview file={file} cwd={cwd} onOpenFile={handleOpenMarkdownFile} locale={locale} />
        )}

        {file?.kind === 'text' && textPreviewMode === 'code' && (
          <div className="ai-file-preview-code min-h-0 flex-1 overflow-hidden bg-bg">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <Code2 size={12} />
              {file.mime ?? 'text/plain'} · {formatBytes(file.sizeBytes)}
              {refData?.startLine && (
                <button
                  type="button"
                  onClick={() => setManualJumpCount((count) => count + 1)}
                  title={isZh ? `定位到第 ${refData.startLine}${refData.endLine ? `-${refData.endLine}` : ''} 行` : `Jump to line ${refData.startLine}${refData.endLine ? `-${refData.endLine}` : ''}`}
                  className="rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent transition-colors hover:bg-accent/20"
                >
                  {isZh ? `第 ${refData.startLine}${refData.endLine ? `-${refData.endLine}` : ''} 行` : `Line ${refData.startLine}${refData.endLine ? `-${refData.endLine}` : ''}`}
                </button>
              )}
              {diffEnabled && diffState.status === 'loading' && (
                <span className="flex items-center gap-1"><Loader2 size={10} className="animate-spin" />{isZh ? '读取差异中' : 'Loading diff'}</span>
              )}
              {diffEnabled && diffState.status === 'ready' && vcsDiff && (
                <span className="text-fg-dim">{isZh ? '相对版本库' : 'vs VCS'} · +{vcsDiff.lines.filter((line) => isAddedDiffKind(line.kind)).length} / -{vcsDiff.lines.filter((line) => isDeletedDiffKind(line.kind)).length}</span>
              )}
              <div className="ml-auto"><PreviewZoomControls zoom={textZoom} onZoom={setTextZoom} locale={locale} /></div>
            </div>
            {diffEnabled && diffState.status === 'error' && (
              <div role="status" className="shrink-0 border-b border-status-error/30 bg-status-error/10 px-3 py-1.5 text-xs text-status-error">
                {isZh ? `差异读取失败：${diffState.message}` : `Failed to load diff: ${diffState.message}`}
              </div>
            )}
            <DiffCodePreview
              filePath={file.path}
              text={file.text ?? ''}
              diff={vcsDiff}
              language={languageFromPath(file.path)}
              zoom={textZoom}
              onZoom={setTextZoom}
              targetStartLine={refData?.startLine}
              targetEndLine={refData?.endLine}
              jumpKey={(jumpKey ?? 0) + manualJumpCount}
              isZh={isZh}
            />
          </div>
        )}

        {file?.kind === 'document' && file.mime && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <FileText size={12} />
              {file.mime} · {formatBytes(file.sizeBytes)}
              {file.pageCount ? (isZh ? ` · ${file.pageCount} 页` : ` · ${file.pageCount} pages`) : ''}
            </div>
            {file.streamPath ? (
              <PdfPreview url={convertFileSrc(file.streamPath)} />
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-sm text-fg-dim">
                {isZh ? '无法获取 PDF 的流式路径。' : 'Unable to obtain PDF stream path.'}
              </div>
            )}
          </div>
        )}

        {file?.kind === 'office' && file.mime && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-soft px-3 py-1.5 font-mono text-[10px] text-fg-faint">
              <FileText size={12} />
              {file.mime} · {formatBytes(file.sizeBytes)}
              {file.pageCount ? (isZh ? ` · ${file.pageCount} 页` : ` · ${file.pageCount} pages`) : ''}
            </div>
            <OfficePreviewPane
              path={file.path}
              streamPath={file.streamPath}
              mime={file.mime}
              fileName={file.fileName}
            />
          </div>
        )}

        {file?.kind === 'binary' && (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-md border border-border bg-panel-2 p-4 text-sm leading-relaxed text-fg-dim">
              <div className="mb-2 flex items-center gap-2 font-medium text-fg">
                <FileWarning size={16} />
                {isZh ? '二进制文件' : 'Binary File'}
              </div>
              {isZh
                ? `系统未提供此文件的缩略图。可用右上角按钮打开默认程序。大小 ${formatBytes(file.sizeBytes)}。`
                : `No thumbnail is available for this file. Use the top-right button to open it with the default app. Size ${formatBytes(file.sizeBytes)}.`}
            </div>
          </div>
        )}
    </>
  );

  const nestedDrawer = nestedPreview && (
    <FilePreviewDrawer
      refData={nestedPreview.ref}
      cwd={nestedPreview.cwd}
      previewFile={linkedPreviewFile}
      canOpenExternally={canOpenExternally}
      variant="overlay"
      overlayContainerRef={(embedded ? embeddedPanelRef : asideRef) as RefObject<HTMLElement>}
      active={active}
      jumpKey={nestedPreview.jumpKey}
      onNavigateFile={handleNestedNavigate}
      onClose={handleCloseNested}
      locale={locale}
    />
  );

  if (embedded) {
    return (
      <div ref={embeddedPanelRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
        {panelContent}
        {nestedDrawer}
      </div>
    );
  }

  const overlay = (
    <div className={cn(overlayContainerRef ? 'absolute' : 'fixed', 'inset-0 z-50 pointer-events-none')}>
      <aside
        ref={asideRef}
        className={cn(
          'pointer-events-auto absolute bottom-0 right-0 top-0 flex flex-col bg-panel shadow-2xl',
          isExpanded ? 'left-0' : 'border-l border-border',
        )}
        style={isExpanded ? undefined : { width, maxWidth: overlayContainerRef ? '100%' : undefined }}
      >
        {panelContent}
        {nestedDrawer}
      </aside>
    </div>
  );
  if (overlayContainerRef) {
    return overlayContainerRef.current ? createPortal(overlay, overlayContainerRef.current) : null;
  }
  return overlay;
}
