import { useEffect, useRef } from 'react';
import { Columns2, Image as ImageIcon, Play, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Locale } from '@/lib/i18n';
import type { TamiManifestSlot } from '@/lib/tamiReskinOrchestrator';
import {
  formatBytes,
  formatDimensions,
  getSlotDisplayStatus,
  type SlotDisplayStatus,
  type SlotRunState,
} from './tamiReskinHelpers';
import { tr, type TamiReskinI18nKey } from './tamiReskinI18n';

export interface TamiSlotGridProps {
  locale: Locale;
  slots: TamiManifestSlot[];
  selectedKeys: Set<string>;
  onToggleSelect: (key: string) => void;
  onSelectAll: () => void;
  onSelectUnfinished: () => void;
  onClearSelection: () => void;
  slotRunStates: Record<string, SlotRunState>;
  thumbnails: Record<string, { before?: string; after?: string }>;
  thumbGeneration?: number;
  onRequestThumbnail?: (slot: TamiManifestSlot) => void;
  onPilotSlot: (slotKey: string) => void;
  onCompareSlot: (slotKey: string) => void;
  onRegenerateSlot: (slotKey: string) => void;
  busy: boolean;
  canGenerate: boolean;
  skippedCount: number;
}

const STATUS_BADGE_MAP: Record<
  SlotDisplayStatus,
  { labelKey: TamiReskinI18nKey; className: string }
> = {
  original: {
    labelKey: 'slotStatusOriginal',
    className: 'border-border bg-panel-2 text-fg-dim',
  },
  queued: {
    labelKey: 'slotStatusQueued',
    className: 'border-border bg-panel-2 text-fg-dim',
  },
  generating: {
    labelKey: 'slotStatusGenerating',
    className: 'border-accent/40 bg-accent/10 text-accent',
  },
  verifying: {
    labelKey: 'slotStatusVerifying',
    className: 'border-accent/40 bg-accent/10 text-accent',
  },
  retrying: {
    labelKey: 'slotStatusRetrying',
    className: 'border-accent/40 bg-accent/10 text-accent',
  },
  'qa-pass': {
    labelKey: 'slotStatusQaPass',
    className: 'border-status-success/40 bg-status-success/10 text-status-success',
  },
  'qa-warn': {
    labelKey: 'slotStatusQaWarn',
    className: 'border-status-error/40 bg-status-error/10 text-status-error',
  },
  failed: {
    labelKey: 'slotStatusFailed',
    className: 'border-status-error/40 bg-status-error/10 text-status-error',
  },
  cancelled: {
    labelKey: 'slotStatusCancelled',
    className: 'border-border bg-panel-2 text-fg-faint',
  },
};

export default function TamiSlotGrid({
  locale,
  slots,
  selectedKeys,
  onToggleSelect,
  onSelectAll,
  onSelectUnfinished,
  onClearSelection,
  slotRunStates,
  thumbnails,
  thumbGeneration,
  onRequestThumbnail,
  onPilotSlot,
  onCompareSlot,
  onRegenerateSlot,
  busy,
  canGenerate,
  skippedCount,
}: TamiSlotGridProps) {
  const attemptedThumbKeysRef = useRef<Set<string>>(new Set());
  const prevThumbGenerationRef = useRef<number | undefined>(thumbGeneration);
  const prevThumbnailsRef = useRef(thumbnails);

  useEffect(() => {
    const generationChanged = prevThumbGenerationRef.current !== thumbGeneration;
    const thumbnailsReset =
      prevThumbnailsRef.current !== thumbnails &&
      Object.keys(thumbnails).length === 0;
    prevThumbGenerationRef.current = thumbGeneration;
    prevThumbnailsRef.current = thumbnails;
    if (generationChanged || thumbnailsReset) {
      attemptedThumbKeysRef.current.clear();
    }
    if (!onRequestThumbnail) return;
    for (const slot of slots) {
      const entry = thumbnails[slot.key];
      const needsBefore = Boolean(slot.compareBeforePath) && !entry?.before;
      const needsAfter = Boolean(slot.reskinnedPath) && !entry?.after;
      const attemptKey = `${slot.key}:${slot.compareBeforePath ?? ''}:${slot.reskinnedPath ?? ''}`;
      if ((needsBefore || needsAfter) && !attemptedThumbKeysRef.current.has(attemptKey)) {
        attemptedThumbKeysRef.current.add(attemptKey);
        onRequestThumbnail(slot);
      }
    }
  }, [slots, thumbnails, thumbGeneration, onRequestThumbnail]);

  return (
    <section className="flex flex-col gap-3" data-testid="tami-slot-grid">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-dim">
            {tr(locale, 'slotsHeader')}
          </h3>
          {slots.length > 0 && (
            <span className="rounded bg-panel-2 px-2 py-0.5 text-[11px] text-fg-faint">
              {tr(locale, 'slotsSummary', {
                present: slots.length,
                skipped: skippedCount,
              })}
            </span>
          )}
        </div>

        {slots.length > 0 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onSelectAll}
              disabled={busy}
              className="rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {tr(locale, 'selectAll')}
            </button>
            <button
              type="button"
              onClick={onSelectUnfinished}
              disabled={busy}
              className="rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {tr(locale, 'selectUnfinished')}
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              disabled={busy || selectedKeys.size === 0}
              className="rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {tr(locale, 'clearSelection')}
            </button>
          </div>
        )}
      </div>

      {slots.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-panel px-4 py-10 text-center">
          <ImageIcon size={24} className="mb-2 text-fg-faint" />
          <p className="text-xs text-fg-dim">{tr(locale, 'noSlotsPulled')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {slots.map((slot) => {
            const selected = selectedKeys.has(slot.key);
            const runState = slotRunStates[slot.key];
            const displayStatus = getSlotDisplayStatus(slot, runState);
            const badge = STATUS_BADGE_MAP[displayStatus];
            const thumb = thumbnails[slot.key];
            const imgSrc =
              (slot.reskinnedPath ? thumb?.after : undefined) ??
              thumb?.before ??
              slot.compareBeforeUrl;

            return (
              <div
                key={slot.key}
                data-slot-key={slot.key}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border bg-panel p-2.5 transition-colors',
                  selected ? 'border-accent' : 'border-border',
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <label className="flex min-w-0 cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={busy}
                      onChange={() => onToggleSelect(slot.key)}
                      aria-label={slot.key}
                      className="h-3.5 w-3.5 shrink-0 accent-accent"
                    />
                    <span
                      className="truncate font-mono text-xs font-medium text-fg"
                      title={slot.key}
                    >
                      {slot.key}
                    </span>
                  </label>

                  <span
                    className={cn(
                      'shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium',
                      badge.className,
                    )}
                  >
                    {tr(locale, badge.labelKey)}
                  </span>
                </div>

                <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded border border-border-soft bg-panel-2">
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={slot.key}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <ImageIcon size={20} className="text-fg-faint" />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-fg-faint">
                  <span className="font-mono">{formatDimensions(slot)}</span>
                  <span>{formatBytes(slot.bytes)}</span>
                </div>

                {runState?.error && (
                  <p
                    className="truncate text-[11px] text-status-error"
                    title={runState.error}
                  >
                    {runState.error}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onPilotSlot(slot.key)}
                    disabled={busy || !canGenerate}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play size={11} />
                    <span>{tr(locale, 'pilotBtn')}</span>
                  </button>

                  {slot.reskinnedPath && (
                    <>
                      <button
                        type="button"
                        onClick={() => onCompareSlot(slot.key)}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg"
                      >
                        <Columns2 size={11} />
                        <span>{tr(locale, 'compareBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRegenerateSlot(slot.key)}
                        disabled={busy || !canGenerate}
                        title={tr(locale, 'regenerateBtn')}
                        aria-label={`${tr(locale, 'regenerateBtn')} ${slot.key}`}
                        className="inline-flex items-center justify-center rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RefreshCw size={11} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
