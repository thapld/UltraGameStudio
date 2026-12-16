import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  COMPARE_MAX_ZOOM,
  COMPARE_MIN_ZOOM,
  ONION_OPACITY_PRESETS,
  clampCompareZoom,
  clampOnionOpacity,
  clampSliderPosition,
  compareDimensions,
  shouldShowPixelGrid,
  zoomPercentage,
  type CompareMode,
  type ImageDimensions,
} from '@/lib/reskinCompare';
import { cn } from '@/lib/cn';

const INITIAL_VIEW = { scale: 1, x: 0, y: 0 };

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundColor: '#1f2329',
  backgroundImage:
    'linear-gradient(45deg, rgba(255,255,255,0.08) 25%, transparent 25%), ' +
    'linear-gradient(-45deg, rgba(255,255,255,0.08) 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.08) 75%), ' +
    'linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.08) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
};

export interface ImageCompareLabels {
  sliderTab: string;
  onionTab: string;
  sideBySideTab: string;
  beforeLabel: string;
  afterLabel: string;
  sliderAriaLabel: string;
  opacityAriaLabel: string;
  zoomAriaLabel: string;
  resetLabel: string;
  pixelGridLabel: string;
  clearCompareLabel: string;
}

const DEFAULT_LABELS: ImageCompareLabels = {
  sliderTab: 'Before / After',
  onionTab: 'Onion-Skin',
  sideBySideTab: 'Side by Side',
  beforeLabel: 'Original',
  afterLabel: 'Reskinned',
  sliderAriaLabel: 'Before/After split',
  opacityAriaLabel: 'Onion-Skin opacity',
  zoomAriaLabel: 'Zoom level',
  resetLabel: 'Reset',
  pixelGridLabel: 'Pixel grid',
  clearCompareLabel: 'Close compare',
};

export interface ImageComparePaneProps {
  beforeSrc: string;
  afterSrc: string;
  beforeAlt?: string;
  afterAlt?: string;
  beforeDimensions?: ImageDimensions | null;
  afterDimensions?: ImageDimensions | null;
  initialMode?: CompareMode;
  initialSlider?: number;
  initialOpacity?: number;
  initialScale?: number;
  labels?: Partial<ImageCompareLabels>;
  onDismiss?: () => void;
  onClearCompare?: () => void;
  className?: string;
}

interface ViewTransform {
  scale: number;
  x: number;
  y: number;
}

interface DragPanState {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  outside: boolean;
  moved: boolean;
}

function PixelGridOverlay({ scale, label }: { scale: number; label: string }) {
  if (!shouldShowPixelGrid(scale)) return null;
  const cell = Math.max(4, Math.round(scale * 4));
  return (
    <div
      data-pixel-grid="true"
      aria-label={label}
      className="pointer-events-none absolute inset-0 z-10"
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(255, 255, 255, 0.22) 1px, transparent 1px), ' +
          'linear-gradient(to bottom, rgba(255, 255, 255, 0.22) 1px, transparent 1px)',
        backgroundSize: `${cell}px ${cell}px`,
      }}
    />
  );
}

export default function ImageComparePane({
  beforeSrc,
  afterSrc,
  beforeAlt,
  afterAlt,
  beforeDimensions = null,
  afterDimensions = null,
  initialMode = 'slider',
  initialSlider = 50,
  initialOpacity = 50,
  initialScale = 1,
  labels: customLabels,
  onDismiss,
  onClearCompare,
  className,
}: ImageComparePaneProps) {
  const labels = useMemo(() => ({ ...DEFAULT_LABELS, ...customLabels }), [customLabels]);

  const primaryViewportRef = useRef<HTMLDivElement>(null);
  const beforeViewportRef = useRef<HTMLDivElement>(null);
  const afterViewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragPanState | null>(null);
  const sliderDragRef = useRef<{ pointerId: number } | null>(null);

  const [mode, setMode] = useState<CompareMode>(initialMode);
  const [slider, setSlider] = useState(() => clampSliderPosition(initialSlider));
  const [opacity, setOpacity] = useState(() => clampOnionOpacity(initialOpacity));
  const [view, setView] = useState<ViewTransform>(() => ({
    ...INITIAL_VIEW,
    scale: clampCompareZoom(initialScale),
  }));
  const [dragging, setDragging] = useState(false);
  const [naturalBefore, setNaturalBefore] = useState<ImageDimensions | null>(null);
  const [naturalAfter, setNaturalAfter] = useState<ImageDimensions | null>(null);

  useEffect(() => {
    setView({ ...INITIAL_VIEW, scale: clampCompareZoom(initialScale) });
    dragRef.current = null;
    sliderDragRef.current = null;
    setDragging(false);
  }, [beforeSrc, afterSrc, initialScale]);

  useEffect(() => {
    setNaturalBefore(null);
  }, [beforeSrc]);

  useEffect(() => {
    setNaturalAfter(null);
  }, [afterSrc]);

  const attachWheelZoom = useCallback((element: HTMLDivElement | null) => {
    if (!element) return () => {};
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
      setView((previous) => {
        const scale = Math.min(COMPARE_MAX_ZOOM, Math.max(COMPARE_MIN_ZOOM, previous.scale * Math.exp(-delta * 0.002)));
        const ratio = scale / previous.scale;
        return {
          scale,
          x: x - (x - previous.x) * ratio,
          y: y - (y - previous.y) * ratio,
        };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (mode === 'side-by-side') {
      const cleanBefore = attachWheelZoom(beforeViewportRef.current);
      const cleanAfter = attachWheelZoom(afterViewportRef.current);
      return () => {
        cleanBefore();
        cleanAfter();
      };
    }
    return attachWheelZoom(primaryViewportRef.current);
  }, [attachWheelZoom, mode]);

  const onPanPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      outside: event.target === event.currentTarget,
      moved: false,
    };
    setDragging(true);
  };

  const onPanPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    dragRef.current = {
      ...drag,
      x: event.clientX,
      y: event.clientY,
      moved: drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4,
    };
    setView((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy }));
  };

  const onPanPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.outside && !drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <= 4) {
      onDismiss?.();
    }
  };

  const stopPan = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const updateSliderFromPointer = (clientX: number) => {
    const viewport = primaryViewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSlider(clampSliderPosition(pct));
  };

  const comparison = useMemo(
    () => compareDimensions(naturalBefore ?? beforeDimensions, naturalAfter ?? afterDimensions),
    [afterDimensions, beforeDimensions, naturalAfter, naturalBefore],
  );

  const pixelGridActive = shouldShowPixelGrid(view.scale);
  const imageTransformStyle: CSSProperties = {
    maxWidth: 'calc(100% - 32px)',
    maxHeight: 'calc(100% - 32px)',
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
    transformOrigin: 'center',
    imageRendering: pixelGridActive ? 'pixelated' : 'auto',
  };

  const modeTabs: Array<{ id: CompareMode; label: string }> = [
    { id: 'slider', label: labels.sliderTab },
    { id: 'onion', label: labels.onionTab },
    { id: 'side-by-side', label: labels.sideBySideTab },
  ];

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col bg-bg text-fg', className)} data-image-compare-pane="true">
      {/* Top toolbar: mode tabs + zoom + dimension badge */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-soft px-3 py-1.5 text-[11px]">
        <div role="tablist" aria-label="Image comparison mode" className="inline-flex rounded border border-border-soft bg-panel-2 p-0.5">
          {modeTabs.map((tab) => {
            const selected = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-compare-mode={tab.id}
                onClick={() => setMode(tab.id)}
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] transition-colors',
                  selected ? 'bg-accent text-white' : 'text-fg-dim hover:text-fg',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <span
          data-dimension-status={comparison.status}
          className={cn(
            'rounded border px-2 py-0.5 font-mono text-[10px]',
            comparison.status === 'mismatch'
              ? 'border-status-error/40 bg-status-error/10 text-status-error'
              : comparison.status === 'match'
                ? 'border-status-success/35 bg-status-success/10 text-status-success'
                : 'border-border-soft bg-panel-2 text-fg-faint',
          )}
        >
          {comparison.badgeText}
        </span>

        {pixelGridActive && (
          <span
            data-pixel-grid-badge="true"
            className="rounded border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent"
          >
            {labels.pixelGridLabel}
          </span>
        )}

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setView((prev) => ({ ...prev, scale: clampCompareZoom(prev.scale / 1.25) }))}
            className="rounded border border-border-soft px-1.5 py-0.5 text-fg-dim hover:border-accent hover:text-fg"
          >
            -
          </button>
          <output aria-label={labels.zoomAriaLabel} className="min-w-[3.2rem] text-center font-mono tabular-nums text-fg-dim">
            {zoomPercentage(view.scale)}%
          </output>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setView((prev) => ({ ...prev, scale: clampCompareZoom(prev.scale * 1.25) }))}
            className="rounded border border-border-soft px-1.5 py-0.5 text-fg-dim hover:border-accent hover:text-fg"
          >
            +
          </button>
          <button
            type="button"
            data-zoom-preset="400"
            aria-pressed={pixelGridActive}
            onClick={() => setView((prev) => ({ ...prev, scale: prev.scale >= 4 ? 1 : 4 }))}
            className={cn(
              'rounded border px-1.5 py-0.5 text-[10px]',
              pixelGridActive
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-border-soft text-fg-dim hover:border-accent hover:text-fg',
            )}
            title="Zoom to 400% to toggle pixel grid"
          >
            400%
          </button>
          <button
            type="button"
            onClick={() => setView(INITIAL_VIEW)}
            className="rounded px-2 py-0.5 text-fg-faint hover:bg-border-soft hover:text-fg"
          >
            {labels.resetLabel}
          </button>
          {onClearCompare && (
            <button
              type="button"
              onClick={onClearCompare}
              className="rounded border border-border-soft px-2 py-0.5 text-fg-dim hover:border-accent hover:text-fg"
            >
              {labels.clearCompareLabel}
            </button>
          )}
        </div>
      </div>

      {/* Mode-specific controls bar */}
      {mode === 'slider' && (
        <div className="flex shrink-0 items-center gap-3 border-b border-border-soft bg-panel/60 px-3 py-1 text-[11px] text-fg-dim">
          <span>{labels.beforeLabel}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={slider}
            aria-label={labels.sliderAriaLabel}
            onChange={(event) => setSlider(clampSliderPosition(Number(event.target.value)))}
            className="flex-1 accent-accent"
          />
          <span>{labels.afterLabel}</span>
          <output className="w-10 text-right font-mono tabular-nums">{Math.round(slider)}%</output>
        </div>
      )}

      {mode === 'onion' && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-soft bg-panel/60 px-3 py-1 text-[11px] text-fg-dim">
          <span>{labels.opacityAriaLabel}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            aria-label={labels.opacityAriaLabel}
            onChange={(event) => setOpacity(clampOnionOpacity(Number(event.target.value)))}
            className="min-w-[120px] flex-1 accent-accent"
          />
          <output className="w-10 text-right font-mono tabular-nums">{Math.round(opacity)}%</output>
          <div className="flex items-center gap-1">
            {ONION_OPACITY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                data-onion-preset={preset}
                aria-pressed={opacity === preset}
                onClick={() => setOpacity(preset)}
                className={cn(
                  'rounded border px-1.5 py-0.5 text-[10px] tabular-nums',
                  opacity === preset
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border-soft text-fg-dim hover:border-accent hover:text-fg',
                )}
              >
                {preset}%
              </button>
            ))}
          </div>
        </div>
      )}

      {comparison.warningText && (
        <div
          role="status"
          data-dimension-warning="true"
          className="shrink-0 border-b border-status-error/30 bg-status-error/10 px-3 py-1 text-[11px] text-status-error"
        >
          {comparison.warningText}
        </div>
      )}

      {/* Viewport area */}
      {mode === 'side-by-side' ? (
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-border-soft">
          {[
            { key: 'before', label: labels.beforeLabel, src: beforeSrc, alt: beforeAlt ?? labels.beforeLabel, ref: beforeViewportRef, isBefore: true },
            { key: 'after', label: labels.afterLabel, src: afterSrc, alt: afterAlt ?? labels.afterLabel, ref: afterViewportRef, isBefore: false },
          ].map((pane) => (
            <div key={pane.key} data-compare-side={pane.key} className="relative flex min-h-0 flex-col overflow-hidden" style={CHECKERBOARD_STYLE} data-checkerboard="true">
              <span className="pointer-events-none absolute left-2 top-2 z-20 rounded bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
                {pane.label}
              </span>
              <div
                ref={pane.ref}
                className="ai-image-compare-viewport relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
                style={{ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' }}
                onContextMenu={(event) => event.preventDefault()}
                onPointerDown={onPanPointerDown}
                onPointerMove={onPanPointerMove}
                onPointerUp={onPanPointerUp}
                onPointerCancel={stopPan}
                onLostPointerCapture={stopPan}
              >
                <img
                  src={pane.src}
                  alt={pane.alt}
                  draggable={false}
                  style={imageTransformStyle}
                  className="block shrink-0 object-contain"
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth > 0 && naturalHeight > 0) {
                      if (pane.isBefore) setNaturalBefore({ width: naturalWidth, height: naturalHeight });
                      else setNaturalAfter({ width: naturalWidth, height: naturalHeight });
                    }
                  }}
                />
                <PixelGridOverlay scale={view.scale} label={labels.pixelGridLabel} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          ref={primaryViewportRef}
          data-checkerboard="true"
          className="ai-image-compare-viewport relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
          style={{
            ...CHECKERBOARD_STYLE,
            cursor: dragging ? 'grabbing' : 'grab',
            touchAction: 'none',
            userSelect: 'none',
          }}
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={onPanPointerDown}
          onPointerMove={onPanPointerMove}
          onPointerUp={onPanPointerUp}
          onPointerCancel={stopPan}
          onLostPointerCapture={stopPan}
        >
          {mode === 'slider' ? (
            <>
              <img
                data-compare-layer="after-base"
                src={afterSrc}
                alt={afterAlt ?? labels.afterLabel}
                draggable={false}
                style={imageTransformStyle}
                className="block shrink-0 object-contain"
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (naturalWidth > 0 && naturalHeight > 0) {
                    setNaturalAfter({ width: naturalWidth, height: naturalHeight });
                  }
                }}
              />
              <div
                data-compare-layer="before-clip"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                style={{ clipPath: `inset(0 ${100 - slider}% 0 0)` }}
              >
                <img
                  src={beforeSrc}
                  alt={beforeAlt ?? labels.beforeLabel}
                  draggable={false}
                  style={imageTransformStyle}
                  className="block shrink-0 object-contain"
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth > 0 && naturalHeight > 0) {
                      setNaturalBefore({ width: naturalWidth, height: naturalHeight });
                    }
                  }}
                />
              </div>
              <div
                data-compare-divider="true"
                role="separator"
                aria-orientation="vertical"
                aria-valuenow={Math.round(slider)}
                aria-valuemin={0}
                aria-valuemax={100}
                style={{ left: `${slider}%` }}
                className="absolute bottom-0 top-0 z-20 w-0.5 -translate-x-1/2 cursor-ew-resize bg-white shadow-[0_0_6px_rgba(0,0,0,0.85)]"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.stopPropagation();
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  sliderDragRef.current = { pointerId: event.pointerId };
                  updateSliderFromPointer(event.clientX);
                }}
                onPointerMove={(event) => {
                  if (!sliderDragRef.current || sliderDragRef.current.pointerId !== event.pointerId) return;
                  event.stopPropagation();
                  updateSliderFromPointer(event.clientX);
                }}
                onPointerUp={(event) => {
                  if (!sliderDragRef.current || sliderDragRef.current.pointerId !== event.pointerId) return;
                  event.stopPropagation();
                  sliderDragRef.current = null;
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                }}
                onPointerCancel={() => { sliderDragRef.current = null; }}
              >
                <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/80 bg-black/75 px-1.5 py-0.5 text-[10px] text-white">
                  ↔
                </span>
              </div>
              <span className="pointer-events-none absolute left-2 top-2 z-20 rounded bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
                {labels.beforeLabel}
              </span>
              <span className="pointer-events-none absolute right-2 top-2 z-20 rounded bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
                {labels.afterLabel}
              </span>
            </>
          ) : (
            <>
              <img
                data-compare-layer="onion-before"
                src={beforeSrc}
                alt={beforeAlt ?? labels.beforeLabel}
                draggable={false}
                style={imageTransformStyle}
                className="block shrink-0 object-contain"
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (naturalWidth > 0 && naturalHeight > 0) {
                    setNaturalBefore({ width: naturalWidth, height: naturalHeight });
                  }
                }}
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <img
                  data-compare-layer="onion-after"
                  src={afterSrc}
                  alt={afterAlt ?? labels.afterLabel}
                  draggable={false}
                  style={{ ...imageTransformStyle, opacity: opacity / 100 }}
                  className="block shrink-0 object-contain"
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth > 0 && naturalHeight > 0) {
                      setNaturalAfter({ width: naturalWidth, height: naturalHeight });
                    }
                  }}
                />
              </div>
              <PixelGridOverlay scale={view.scale} label={labels.pixelGridLabel} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
