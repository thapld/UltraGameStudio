import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useLocale } from '@/lib/useLocale';
import { type Locale } from '@/lib/i18n';
import { MAX_PREVIEW_ZOOM, MIN_PREVIEW_ZOOM, PREVIEW_ZOOM_STEP } from '@/lib/wheelZoom';

export default function PreviewZoomControls({ zoom, onZoom, locale: localeProp }: { zoom: number; onZoom: (value: number) => void; locale?: Locale }) {
  const isZh = useLocale(localeProp) === 'zh-CN';
  const button = 'flex h-6 w-6 items-center justify-center rounded text-fg-dim hover:bg-panel-2 hover:text-fg disabled:opacity-40';
  return <div className="flex shrink-0 items-center gap-1 text-xs text-fg-dim" title={isZh ? '按住 Ctrl 并滚动鼠标滚轮缩放' : 'Hold Ctrl and scroll to zoom'}>
    <button type="button" className={button} aria-label={isZh ? '缩小预览' : 'Zoom out preview'} disabled={zoom <= MIN_PREVIEW_ZOOM} onClick={() => onZoom(zoom / PREVIEW_ZOOM_STEP)}><Minus size={13} /></button>
    <output aria-label={isZh ? '预览缩放比例' : 'Preview zoom level'} className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</output>
    <button type="button" className={button} aria-label={isZh ? '放大预览' : 'Zoom in preview'} disabled={zoom >= MAX_PREVIEW_ZOOM} onClick={() => onZoom(zoom * PREVIEW_ZOOM_STEP)}><Plus size={13} /></button>
    <button type="button" className={button} aria-label={isZh ? '重置预览缩放' : 'Reset preview zoom'} onClick={() => onZoom(1)}><RotateCcw size={12} /></button>
  </div>;
}
