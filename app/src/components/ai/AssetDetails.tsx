import { useEffect, useMemo, useState } from 'react';
import { X, Star, ExternalLink, Columns2 } from 'lucide-react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { AssetEntry } from '@/lib/downloadRegistry';
import { updateAssetDetails } from '@/lib/downloadRegistry';
import { getAssetSourceLabels, buildCompareMetaPatch, hasAssetCompareSource, readAssetCompareMeta } from '@/lib/assetHubModel';
import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import { isDirectImageSource } from '@/lib/reskinCompare';
import { regenerateAsset } from '@/lib/assetReuse';
import { saveAssetCopy } from '@/lib/assetCopy';
import { fileExists, openExternal, openLocalPath, previewLocalFile, readLocalFileForUpload, tauriAvailable } from '@/lib/tauri';
import { useStore } from '@/store/useStore';
import { parseFileRef } from './lib/filePath';
import FilePreviewDrawer from './FilePreviewDrawer';
import ImageComparePane from './ImageComparePane';
import CopyButton from './CopyButton';
import { assetThumbnail } from '@/lib/assetPreviewCache';

async function resolveAssetImageSource(path: string, modifiedAt?: number): Promise<string | null> {
  if (isDirectImageSource(path)) return path.trim();
  if (!tauriAvailable()) return null;
  try {
    const file = await previewLocalFile(path);
    if (file.kind === 'image') {
      if (file.streamPath) return convertFileSrc(file.streamPath);
      if (file.base64 && file.mime) return `data:${file.mime};base64,${file.base64}`;
    }
  } catch {
    // Fall back to thumbnail/asset URL below.
  }
  try {
    return await assetThumbnail(path, modifiedAt);
  } catch {
    return convertFileSrc(path);
  }
}

export default function AssetDetails({ entry, onClose, onJump, onReuse, inline = false, locale: localeProp }: {
  inline?: boolean;
  locale?: Locale;
  entry: AssetEntry; onClose: () => void; onJump: (entry: AssetEntry) => void; onReuse: () => void;
}) {
  const storeLocale = useStore(s => s.locale) ?? DEFAULT_LOCALE;
  const locale = localeProp ?? storeLocale;
  const isZh = locale === 'zh-CN';
  const sourceLabels = getAssetSourceLabels(locale);
  const appendDraft = useStore(s => s.appendComposerDraft);
  const generation = useStore(s => ({
    generateImagePrompt: s.generateImagePrompt, generateSpritePrompt: s.generateSpritePrompt,
    generateVideoPrompt: s.generateVideoPrompt, generateMusicPrompt: s.generateMusicPrompt,
    generateSpeechPrompt: s.generateSpeechPrompt, generateThreeDPrompt: s.generateThreeDPrompt,
  }));
  const [tags, setTags] = useState((entry.tags ?? []).join(isZh ? '，' : ', '));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [available, setAvailable] = useState(entry.availability ?? 'unknown');
  const [thumbnail, setThumbnail] = useState(entry.previewUrl);
  const [fullAfterSrc, setFullAfterSrc] = useState<string | undefined>(entry.previewUrl);
  const [beforeSrc, setBeforeSrc] = useState<string | undefined>(undefined);
  const isImageAsset = ['image', 'sprite'].includes(entry.kind);
  const compareMeta = useMemo(() => readAssetCompareMeta(entry), [entry]);
  const hasCompare = hasAssetCompareSource(entry);
  const [compareActive, setCompareActive] = useState(hasCompare);
  useEffect(() => {
    setCompareActive(hasCompare);
  }, [entry.id, hasCompare]);
  useEffect(() => {
    setThumbnail(entry.previewUrl);
    setFullAfterSrc(entry.previewUrl);
    if (!isImageAsset) return;
    if (entry.previewUrl) return;
    if (!entry.localPath) {
      if (entry.remoteUrl && isDirectImageSource(entry.remoteUrl)) {
        setThumbnail(entry.remoteUrl);
        setFullAfterSrc(entry.remoteUrl);
      }
      return;
    }
    if (!tauriAvailable()) return;
    let cancelled = false;
    void assetThumbnail(entry.localPath, entry.finishedAt).then(src => { if (!cancelled) setThumbnail(src ?? undefined); }).catch(() => {});
    void resolveAssetImageSource(entry.localPath, entry.finishedAt).then(src => { if (!cancelled && src) setFullAfterSrc(src); }).catch(() => {});
    return () => { cancelled = true; };
  }, [entry.previewUrl, entry.localPath, entry.remoteUrl, entry.finishedAt, isImageAsset]);
  useEffect(() => {
    if (!isImageAsset) {
      setBeforeSrc(undefined);
      return;
    }
    if (compareMeta.compareBeforeUrl) {
      setBeforeSrc(compareMeta.compareBeforeUrl);
      return;
    }
    if (!compareMeta.compareBeforePath) {
      setBeforeSrc(undefined);
      return;
    }
    if (isDirectImageSource(compareMeta.compareBeforePath)) {
      setBeforeSrc(compareMeta.compareBeforePath);
      return;
    }
    if (!tauriAvailable()) {
      setBeforeSrc(undefined);
      return;
    }
    let cancelled = false;
    setBeforeSrc(undefined);
    void resolveAssetImageSource(compareMeta.compareBeforePath).then(src => {
      if (!cancelled) setBeforeSrc(src ?? undefined);
    }).catch(() => {
      if (!cancelled) setBeforeSrc(undefined);
    });
    return () => { cancelled = true; };
  }, [compareMeta.compareBeforePath, compareMeta.compareBeforeUrl, isImageAsset]);
  useEffect(() => {
    if (!entry.localPath || !tauriAvailable()) return;
    let cancelled = false;
    void fileExists(entry.localPath).then(exists => {
      if (cancelled) return;
      const next = exists ? 'available' : 'missing';
      setAvailable(next);
      if (entry.availability !== next) updateAssetDetails(entry.id, { availability: next });
    }).catch(e => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [entry.id, entry.localPath, entry.availability]);
  const verify = async () => {
    if (!entry.localPath) return;
    if (!tauriAvailable()) throw new Error(isZh ? '本地文件操作需要桌面端' : 'Local file operations require the desktop app');
    if (!await fileExists(entry.localPath)) {
      setAvailable('missing');
      updateAssetDetails(entry.id, { availability: 'missing' });
      throw new Error(isZh ? '文件已缺失，请恢复原文件后重试' : 'File is missing. Restore the original file and try again.');
    }
    setAvailable('available');
    if (entry.availability !== 'available') updateAssetDetails(entry.id, { availability: 'available' });
  };
  const run = async (action: () => Promise<void>) => {
    setError(''); setBusy(true);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const saveCopy = async () => {
    await verify();
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    await saveAssetCopy(
      entry.localPath!,
      {
        choose: source => save({ title: isZh ? '另存产物' : 'Save Asset As', defaultPath: source }),
        read: readLocalFileForUpload,
        write: writeFile,
      },
      locale,
    );
  };
  const pickCompareOriginal = async () => {
    if (!tauriAvailable()) throw new Error(isZh ? '选择本地对比原图需要桌面端' : 'Selecting a local comparison image requires the desktop app');
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({
      multiple: false,
      title: isZh ? '选择对比原图 (Before)' : 'Select Original Image (Before)',
      filters: [{ name: isZh ? '图片' : 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
    });
    const selected = typeof picked === 'string' ? picked.trim() : '';
    if (!selected) return;
    updateAssetDetails(entry.id, { meta: buildCompareMetaPatch({ compareBeforePath: selected }) });
    setCompareActive(true);
  };
  const clearCompareOriginal = () => {
    updateAssetDetails(entry.id, {
      meta: buildCompareMetaPatch({ compareBeforePath: null, compareBeforeUrl: null, compareBeforeLabel: null }),
    });
    setCompareActive(false);
  };
  const resolvedAfterSrc = fullAfterSrc ?? thumbnail;
  const canRenderCompare = isImageAsset && Boolean(beforeSrc && resolvedAfterSrc);
  const buttonClass = 'rounded-md border border-border bg-panel-2 px-3 py-2 text-xs text-fg hover:border-accent disabled:opacity-40';
  const ref = entry.localPath ? parseFileRef(entry.localPath, { allowSpaces: true }) : null;
  return <div className={inline ? "artifact-detail-container" : "fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6"} onClick={inline ? undefined : onClose}>
    <section role={inline ? "region" : "dialog"} aria-modal={inline ? undefined : true} aria-label={isZh ? '产物详情' : 'Asset details'} className={inline ? "artifact-detail-pane" : "max-h-[90vh] w-full max-w-2xl overflow-auto rounded-xl border border-border bg-panel p-5 text-fg shadow-2xl"} onClick={event => event.stopPropagation()}>
      <div className="flex items-center gap-3"><h3 className="min-w-0 flex-1 break-words text-base font-semibold">{entry.title}</h3>
        <button aria-label={entry.favorite ? (isZh ? '取消收藏' : 'Unfavorite') : (isZh ? '收藏产物' : 'Favorite asset')} onClick={() => updateAssetDetails(entry.id, { favorite: !entry.favorite })} className={buttonClass}><Star size={16} fill={entry.favorite ? 'currentColor' : 'none'} /></button>
        <button aria-label={isZh ? '关闭详情' : 'Close details'} className={buttonClass} onClick={onClose}><X size={16} /></button></div>
      {canRenderCompare && compareActive ? (
        <div className="mt-4 flex h-[320px] min-h-[260px] flex-col overflow-hidden rounded-lg border border-border" data-asset-compare-container="true">
          <ImageComparePane
            beforeSrc={beforeSrc!}
            afterSrc={resolvedAfterSrc!}
            beforeAlt={compareMeta.compareBeforeLabel ?? (isZh ? '原图 (Before)' : 'Original (Before)')}
            afterAlt={entry.title}
            beforeDimensions={compareMeta.originalDimensions}
            afterDimensions={compareMeta.afterDimensions}
            onClearCompare={() => setCompareActive(false)}
          />
        </div>
      ) : (
        thumbnail && isImageAsset && <img src={thumbnail} alt={entry.title} className="artifact-detail-image" />
      )}
      {isImageAsset && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {canRenderCompare && (
            <button
              type="button"
              className={buttonClass}
              data-asset-compare-toggle="true"
              onClick={() => setCompareActive((prev) => !prev)}
            >
              <span className="inline-flex items-center gap-1">
                <Columns2 size={12} />
                {compareActive ? (isZh ? '切换单图视图' : 'Single Image View') : (isZh ? 'Before/After 对比' : 'Before/After Compare')}
              </span>
            </button>
          )}
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => void run(pickCompareOriginal)}
          >
            {hasCompare ? (isZh ? '更换对比原图…' : 'Change Before Image…') : (isZh ? '选择对比原图…' : 'Select Before Image…')}
          </button>
          {hasCompare && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={clearCompareOriginal}
            >
              {isZh ? '清除对比原图' : 'Clear Before Image'}
            </button>
          )}
        </div>
      )}
      <dl className="mt-4 grid grid-cols-[5rem_1fr] gap-2 break-words text-xs leading-6">
        <dt className="text-fg-faint">{isZh ? '来源' : 'Source'}</dt><dd>{entry.meta?.artifactType === 'link' ? (isZh ? '链接引用' : 'Link reference') : sourceLabels[entry.source]} · {entry.provenance === 'inferred' ? (isZh ? '时间推断，尚未核实' : 'Time-inferred, unverified') : entry.provenance === 'answer' ? (isZh ? '回答引用' : 'Answer reference') : (isZh ? '产出记录' : 'Output record')}</dd>
        <dt className="text-fg-faint">{isZh ? '文件路径' : 'File Path'}</dt><dd className="break-all">{entry.localPath ?? entry.remoteUrl ?? (isZh ? '无本地文件' : 'No local file')}</dd>
        <dt className="text-fg-faint">{isZh ? '文件状态' : 'File Status'}</dt><dd>{!entry.localPath ? (isZh ? '远程链接' : 'Remote link') : available === 'missing' ? (isZh ? '文件缺失，请恢复原文件' : 'File missing; please restore') : available === 'available' ? (isZh ? '文件存在' : 'Available') : (isZh ? '尚未检查' : 'Not checked')}</dd>
        <dt className="text-fg-faint">{isZh ? '来源会话' : 'Session'}</dt><dd>{entry.sessionTitle ?? entry.sessionId ?? (isZh ? '来源未知' : 'Unknown source')}</dd>
        <dt className="text-fg-faint">{isZh ? '项目' : 'Project'}</dt><dd>{entry.workspaceId ?? (isZh ? '归属未知' : 'Unknown project')}</dd>
        <dt className="text-fg-faint">{isZh ? '时间' : 'Time'}</dt><dd>{new Date(entry.finishedAt ?? entry.startedAt).toLocaleString(locale)}</dd>
        {entry.provider && <><dt className="text-fg-faint">{isZh ? '渠道 / 模型' : 'Provider / Model'}</dt><dd>{entry.provider} / {entry.model ?? (isZh ? '未记录' : 'Not recorded')}</dd></>}
        {compareMeta.compareBeforePath && <><dt className="text-fg-faint">{isZh ? '对比原图' : 'Before Image'}</dt><dd className="break-all">{compareMeta.compareBeforePath}</dd></>}
        {entry.prompt && <><dt className="text-fg-faint">{isZh ? '提示词' : 'Prompt'}</dt><dd className="whitespace-pre-wrap">{entry.prompt}</dd></>}
      </dl>
      <label className="mt-4 block text-xs text-fg-dim">{isZh ? '标签（逗号分隔）' : 'Tags (comma-separated)'}<input aria-label={isZh ? '产物标签' : 'Asset tags'} value={tags} onChange={e => setTags(e.target.value)} onBlur={() => updateAssetDetails(entry.id, { tags: tags.split(/[,，]/) })} className="mt-2 w-full rounded border border-border bg-panel-2 p-2 text-fg" /></label>
      <div className="mt-4 flex flex-wrap gap-2">
        {entry.remoteUrl && <button className={buttonClass} disabled={busy} onClick={() => void run(async () => { await openExternal(entry.remoteUrl!); })}><span className="inline-flex items-center gap-1"><ExternalLink size={12} />{isZh ? '打开链接' : 'Open Link'}</span></button>}
        {ref && <button className={buttonClass} disabled={busy} data-file-preview-trigger="true" onClick={() => void run(async () => { await verify(); setPreview(true); })}>{isZh ? '预览文件' : 'Preview File'}</button>}
        {entry.localPath && <><button className={buttonClass} disabled={busy} onClick={() => void run(async () => { await verify(); if (!await openLocalPath(entry.localPath!, { reveal: true })) throw new Error(isZh ? '无法在文件夹中定位该文件' : 'Unable to locate file in folder'); })}>{isZh ? '定位文件' : 'Reveal File'}</button>
          {available === 'missing' && <button className={buttonClass} disabled={busy} onClick={() => void run(verify)}>{isZh ? '重新检查' : 'Recheck'}</button>}
          <button className={buttonClass} disabled={busy} onClick={() => void run(saveCopy)}>{isZh ? '另存到…' : 'Save As…'}</button></>}
        <CopyButton value={entry.localPath ?? entry.remoteUrl ?? ''} label={isZh ? '复制路径' : 'Copy Path'} className={buttonClass} />
        <button className={buttonClass} disabled={busy || !entry.localPath} onClick={() => void run(async () => { await verify(); appendDraft(`\n${entry.localPath}\n`); onReuse(); })}>{isZh ? '添加到当前会话' : 'Add to Current Chat'}</button>
        {entry.prompt && <button className={buttonClass} disabled={busy} onClick={() => void run(async () => { await regenerateAsset(entry, generation, locale); onReuse(); })}>{busy ? (isZh ? '处理中…' : 'Working…') : (isZh ? '再次生成' : 'Regenerate')}</button>}
        {entry.prompt && <CopyButton value={entry.prompt} label={isZh ? '复制提示词' : 'Copy Prompt'} className={buttonClass} />}
        {entry.sessionId && <button className={buttonClass} onClick={() => onJump(entry)}>{isZh ? '查看来源会话' : 'View Source Session'}</button>}
      </div>
      {error && <p role="alert" className="mt-3 text-xs text-status-error">{error}</p>}
      <h4 className="mt-5 text-xs font-semibold text-fg-dim">{isZh ? '产出与修改记录' : 'Output & Edit History'} · {entry.events?.length ?? 0}</h4>
      <p className="mt-1 text-[11px] text-fg-faint">{isZh ? '记录操作和来源；文件覆盖后不保留旧内容。' : 'Tracks operations and sources; previous file contents are not kept after overwrite.'}</p>
      <ul className="mt-2 space-y-2 text-xs">{entry.events?.map(event => <li key={event.id} className="rounded border border-border-soft p-2">{event.operation === 'referenced' ? (isZh ? '引用' : 'Referenced') : sourceLabels[event.operation]} · {new Date(event.at).toLocaleString(locale)} · {event.sessionId ?? (isZh ? '来源未知' : 'Unknown source')}
        {event.sessionId && <button className="ml-2 text-accent" onClick={() => onJump({ ...entry, sessionId: event.sessionId, workspaceId: event.workspaceId, messageId: event.messageId, provenance: event.provenance })}>{isZh ? '查看消息' : 'View message'}</button>}</li>)}</ul>
    </section>
    {preview && ref && (
      <FilePreviewDrawer
        refData={ref}
        compareBeforePath={compareMeta.compareBeforePath}
        compareBeforeUrl={compareMeta.compareBeforeUrl}
        compareBeforeDimensions={compareMeta.originalDimensions}
        compareAfterDimensions={compareMeta.afterDimensions}
        onClose={() => setPreview(false)}
      />
    )}
  </div>;
}
