import { useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, Image as ImageIcon, Play, RefreshCw, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Locale } from '@/lib/i18n';
import { TAMI_REQUIRED_SLOTS } from '@/lib/tamiClient';
import type { TamiManifestSlot } from '@/lib/tamiReskinOrchestrator';
import {
  formatBytes,
  formatDimensions,
  getSlotDisplayStatus,
  type SlotDisplayStatus,
  type SlotRunState,
} from './tamiReskinHelpers';
import { tr, type TamiReskinI18nKey } from './tamiReskinI18n';

export const SLOT_PAGE_SIZE = 48;

export type SlotFilterKind = 'all' | 'core' | 'custom' | 'reskinned';

function isCoreSlot(slot: TamiManifestSlot): boolean {
  return (
    !slot.custom ||
    Object.prototype.hasOwnProperty.call(TAMI_REQUIRED_SLOTS, slot.key)
  );
}

export interface TamiSlotGridProps {
  locale: Locale;
  gameSlug?: string;
  slots: TamiManifestSlot[];
  selectedKeys: Set<string>;
  onToggleSelect: (key: string) => void;
  onSelectAll: (targetSlots: TamiManifestSlot[]) => void;
  onSelectUnfinished: (targetSlots: TamiManifestSlot[]) => void;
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
  gameSlug,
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
  const [filterState, setFilterState] = useState<{
    gameSlug: string | undefined;
    query: string;
    filter: SlotFilterKind;
  }>({
    gameSlug,
    query: '',
    filter: 'all',
  });
  const slotQuery = filterState.gameSlug === gameSlug ? filterState.query : '';
  const slotFilter: SlotFilterKind =
    filterState.gameSlug === gameSlug ? filterState.filter : 'all';

  const setSlotQuery = (query: string) =>
    setFilterState((prev) => ({
      gameSlug,
      query,
      filter: prev.gameSlug === gameSlug ? prev.filter : 'all',
    }));

  const setSlotFilter = (filter: SlotFilterKind) =>
    setFilterState((prev) => ({
      gameSlug,
      query: prev.gameSlug === gameSlug ? prev.query : '',
      filter,
    }));

  const paginationScope = `${gameSlug ?? ''}::${slotFilter}::${slotQuery}::${thumbGeneration ?? 0}`;
  const [pageState, setPageState] = useState<{ scope: string; count: number }>(() => ({
    scope: paginationScope,
    count: SLOT_PAGE_SIZE,
  }));
  const effectiveVisibleCount =
    pageState.scope === paginationScope ? pageState.count : SLOT_PAGE_SIZE;

  const filterCounts = useMemo(() => {
    let core = 0;
    let custom = 0;
    let reskinned = 0;
    for (const slot of slots) {
      if (isCoreSlot(slot)) core += 1;
      if (slot.custom) custom += 1;
      if (slot.reskinnedPath) reskinned += 1;
    }
    return { all: slots.length, core, custom, reskinned };
  }, [slots]);

  const filteredSlots = useMemo(() => {
    const q = slotQuery.trim().toLowerCase();
    return slots.filter((slot) => {
      if (slotFilter === 'core' && !isCoreSlot(slot)) return false;
      if (slotFilter === 'custom' && !slot.custom) return false;
      if (slotFilter === 'reskinned' && !slot.reskinnedPath) return false;
      if (q && !slot.key.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [slots, slotFilter, slotQuery]);

  const visibleSlots = useMemo(
    () => filteredSlots.slice(0, effectiveVisibleCount),
    [filteredSlots, effectiveVisibleCount],
  );
  const remainingCount = Math.max(0, filteredSlots.length - visibleSlots.length);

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
    for (const slot of visibleSlots) {
      const entry = thumbnails[slot.key];
      const needsBefore = Boolean(slot.compareBeforePath) && !entry?.before;
      const needsAfter = Boolean(slot.reskinnedPath) && !entry?.after;
      const attemptKey = `${slot.key}:${slot.compareBeforePath ?? ''}:${slot.reskinnedPath ?? ''}`;
      if ((needsBefore || needsAfter) && !attemptedThumbKeysRef.current.has(attemptKey)) {
        attemptedThumbKeysRef.current.add(attemptKey);
        onRequestThumbnail(slot);
      }
    }
  }, [visibleSlots, thumbnails, thumbGeneration, onRequestThumbnail]);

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
              onClick={() => onSelectAll(filteredSlots)}
              disabled={busy || filteredSlots.length === 0}
              className="rounded border border-border bg-panel-2 px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {tr(locale, 'selectAll')}
            </button>
            <button
              type="button"
              onClick={() => onSelectUnfinished(filteredSlots)}
              disabled={busy || filteredSlots.length === 0}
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

      {slots.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-faint"
            />
            <input
              type="text"
              value={slotQuery}
              onChange={(e) => setSlotQuery(e.target.value)}
              placeholder={tr(locale, 'searchSlotsPlaceholder')}
              aria-label={tr(locale, 'searchSlotsPlaceholder')}
              className="w-full rounded-md border border-border bg-bg py-1 pl-8 pr-2.5 text-xs text-fg outline-none focus:border-accent placeholder:text-fg-faint"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['all', 'filterAll', filterCounts.all],
                ['core', 'filterCore', filterCounts.core],
                ['custom', 'filterCustom', filterCounts.custom],
                ['reskinned', 'filterReskinned', filterCounts.reskinned],
              ] as const
            ).map(([kind, labelKey, count]) => (
              <button
                key={kind}
                type="button"
                onClick={() => setSlotFilter(kind)}
                aria-pressed={slotFilter === kind}
                className={cn(
                  'rounded border px-2 py-1 text-[11px] transition-colors',
                  slotFilter === kind
                    ? 'border-accent bg-accent/10 font-medium text-accent'
                    : 'border-border bg-panel-2 text-fg-dim hover:border-accent hover:text-fg',
                )}
              >
                {tr(locale, labelKey, { count })}
              </button>
            ))}
          </div>
        </div>
      )}

      {slots.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-panel px-4 py-10 text-center">
          <ImageIcon size={24} className="mb-2 text-fg-faint" />
          <p className="text-xs text-fg-dim">{tr(locale, 'noSlotsPulled')}</p>
        </div>
      ) : filteredSlots.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-panel px-4 py-8 text-center">
          <p className="text-xs text-fg-dim">{tr(locale, 'noMatchingSlots')}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleSlots.map((slot) => {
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
          {remainingCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-panel px-3 py-2">
              <span className="text-xs text-fg-dim">
                {tr(locale, 'showingSlotsCount', {
                  visible: visibleSlots.length,
                  total: filteredSlots.length,
                })}
              </span>
              <button
                type="button"
                onClick={() =>
                  setPageState((prev) => ({
                    scope: paginationScope,
                    count:
                      (prev.scope === paginationScope ? prev.count : SLOT_PAGE_SIZE) +
                      SLOT_PAGE_SIZE,
                  }))
                }
                className="rounded border border-border bg-panel-2 px-3 py-1 text-xs font-medium text-fg hover:border-accent"
              >
                {tr(locale, 'showMoreSlots', {
                  count: Math.min(SLOT_PAGE_SIZE, remainingCount),
                })}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
