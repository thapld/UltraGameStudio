import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck, UploadCloud, X } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type {
  PublishReskinResult,
  TamiManifestSlot,
} from '@/lib/tamiReskinOrchestrator';
import { buildDiffEntries, suggestDraftSetName } from './tamiReskinHelpers';
import { tr } from './tamiReskinI18n';

export interface TamiPublishModalProps {
  locale: Locale;
  open: boolean;
  gameSlug: string;
  slots: TamiManifestSlot[];
  publishing: boolean;
  publishResult: PublishReskinResult | null;
  publishError: string | null;
  onClose: () => void;
  onPublish: (draftName: string) => void;
}

export default function TamiPublishModal({
  locale,
  open,
  gameSlug,
  slots,
  publishing,
  publishResult,
  publishError,
  onClose,
  onPublish,
}: TamiPublishModalProps) {
  const [draftName, setDraftName] = useState(() => suggestDraftSetName(gameSlug));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && !publishResult) {
      setDraftName(suggestDraftSetName(gameSlug));
      setCopied(false);
    }
  }, [open, gameSlug, publishResult]);

  if (!open) return null;

  const reskinnedCount = slots.filter((s) => Boolean(s.reskinnedPath)).length;
  const preservedCount = Math.max(0, slots.length - reskinnedCount);
  const diffEntries = publishResult
    ? buildDiffEntries(slots, publishResult.uploadedSlots)
    : [];

  const handleCopyId = async () => {
    if (!publishResult?.draftSetId) return;
    try {
      await navigator.clipboard.writeText(publishResult.draftSetId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard may be unavailable in headless test environments */
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tami-publish-title"
      data-testid="tami-publish-modal"
    >
      <div className="w-full max-w-lg rounded-xl border border-border bg-panel shadow-xl">
        <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
          <div className="flex items-center gap-2">
            <UploadCloud size={18} className="text-accent" />
            <h3
              id="tami-publish-title"
              className="text-sm font-semibold text-fg"
            >
              {publishResult
                ? tr(locale, 'publishSuccessTitle')
                : tr(locale, 'publishTitle')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={publishing}
            aria-label={tr(locale, 'close')}
            className="rounded p-1 text-fg-faint hover:bg-panel-2 hover:text-fg disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 px-4 py-4 text-xs">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-status-success/40 bg-status-success/10 px-2.5 py-1 text-[11px] font-medium text-status-success">
            <ShieldCheck size={13} />
            <span>{tr(locale, 'draftOnlyBadge')}</span>
          </div>

          {!publishResult ? (
            <>
              <p className="text-fg-dim">{tr(locale, 'publishSubtitle')}</p>

              <label className="block space-y-1">
                <span className="text-fg-dim">
                  {tr(locale, 'draftNameLabel')}
                </span>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  disabled={publishing}
                  placeholder={tr(locale, 'draftNamePlaceholder')}
                  className="w-full rounded-md border border-border bg-bg px-3 py-2 font-mono text-xs text-fg outline-none focus:border-accent placeholder:text-fg-faint"
                />
              </label>

              <div className="space-y-1 rounded-lg border border-border bg-panel-2 px-3 py-2.5 text-fg-dim">
                <div className="font-medium text-fg">
                  {tr(locale, 'publishSummaryUpload', { count: reskinnedCount })}
                </div>
                <div>
                  {tr(locale, 'publishSummaryPreserve', { count: preservedCount })}
                </div>
              </div>

              {publishError && (
                <div className="rounded-md border border-status-error/40 bg-status-error/10 px-3 py-2 text-status-error">
                  {publishError}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-panel-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-fg-faint">
                    {tr(locale, 'draftSetIdLabel')}
                  </div>
                  <div className="truncate font-mono text-xs font-medium text-fg">
                    {publishResult.draftSetId}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-bg px-2 py-1 text-[11px] text-fg-dim hover:border-accent hover:text-fg"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{tr(locale, copied ? 'copiedId' : 'copyId')}</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-dim">
                  {tr(locale, 'diffPreviewHeader')}
                </div>
                <div className="max-h-56 divide-y divide-border-soft overflow-y-auto rounded-lg border border-border bg-panel-2">
                  {diffEntries.map((entry) => (
                    <div
                      key={entry.key}
                      className="flex items-center justify-between px-3 py-1.5"
                    >
                      <span className="font-mono text-fg">{entry.key}</span>
                      <span
                        className={
                          entry.changed
                            ? 'rounded bg-status-success/15 px-1.5 py-0.5 text-[10px] font-medium text-status-success'
                            : 'rounded bg-panel px-1.5 py-0.5 text-[10px] text-fg-faint'
                        }
                      >
                        {tr(
                          locale,
                          entry.changed ? 'diffUploaded' : 'diffPreserved',
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border-soft px-4 py-3">
          {!publishResult ? (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={publishing}
                className="rounded-md border border-border bg-panel-2 px-3 py-1.5 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:opacity-50"
              >
                {tr(locale, 'publishCancel')}
              </button>
              <button
                type="button"
                onClick={() => onPublish(draftName.trim())}
                disabled={publishing || reskinnedCount === 0}
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tr(locale, publishing ? 'publishing' : 'publishConfirm')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90"
            >
              {tr(locale, 'close')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
