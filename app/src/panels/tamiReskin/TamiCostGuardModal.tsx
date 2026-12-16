import { ShieldAlert, X } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { ReskinCostEstimate } from '@/lib/reskinCostGuard';
import { tr } from './tamiReskinI18n';

export interface TamiCostGuardModalProps {
  locale: Locale;
  open: boolean;
  estimate: ReskinCostEstimate | null;
  onCancel: () => void;
  onConfirm: () => void;
  confirming?: boolean;
}

export default function TamiCostGuardModal({
  locale,
  open,
  estimate,
  onCancel,
  onConfirm,
  confirming = false,
}: TamiCostGuardModalProps) {
  if (!open || !estimate) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tami-cost-guard-title"
      data-testid="tami-cost-guard-modal"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-panel shadow-xl">
        <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldAlert size={18} className="text-accent" />
            <h3
              id="tami-cost-guard-title"
              className="text-sm font-semibold text-fg"
            >
              {tr(locale, 'costGuardTitle')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={confirming}
            aria-label={tr(locale, 'costGuardCancel')}
            className="rounded p-1 text-fg-faint hover:bg-panel-2 hover:text-fg disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 px-4 py-4 text-xs">
          <p className="text-fg-dim">{tr(locale, 'costGuardSubtitle')}</p>

          <dl className="divide-y divide-border-soft rounded-lg border border-border bg-panel-2">
            <div className="flex items-center justify-between px-3 py-2">
              <dt className="text-fg-dim">{tr(locale, 'costGuardSlotCount')}</dt>
              <dd className="font-mono font-medium text-fg">
                {estimate.slotCount}
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <dt className="text-fg-dim">{tr(locale, 'costGuardProvider')}</dt>
              <dd className="font-mono text-fg">{estimate.provider}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <dt className="text-fg-dim">{tr(locale, 'costGuardModel')}</dt>
              <dd className="font-mono text-fg">{estimate.model}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <dt className="text-fg-dim">{tr(locale, 'costGuardRetries')}</dt>
              <dd className="font-mono text-fg">{estimate.verifyMaxRetries}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <dt className="text-fg-dim">{tr(locale, 'costGuardMaxCalls')}</dt>
              <dd className="font-mono font-semibold text-fg">
                {estimate.maxApiCalls}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <dt className="shrink-0 text-fg-dim">
                {tr(locale, 'costGuardEstimate')}
              </dt>
              <dd className="text-right font-medium text-fg">
                {estimate.costEstimateText}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border-soft px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={confirming}
            className="rounded-md border border-border bg-panel-2 px-3 py-1.5 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:opacity-50"
          >
            {tr(locale, 'costGuardCancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirming}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50"
          >
            {tr(locale, 'costGuardConfirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
