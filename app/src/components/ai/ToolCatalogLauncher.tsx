import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Wrench } from 'lucide-react';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import type { ToolCatalogScope } from '@/lib/tools/types';
import { useStore } from '@/store/useStore';
import { ToolCatalogPanel } from './ToolCatalogPanel';

export function ToolCatalogLauncher({ scope, className }: { scope: ToolCatalogScope; className?: string }) {
  const [open, setOpen] = useState(false);
  const locale = useStore((s) => s.locale) ?? DEFAULT_LOCALE;
  const isZh = locale === 'zh-CN';
  const triggerLabel = isZh ? '查看当前会话工具目录' : 'View session tool catalog';
  return <>
    <button type="button" onClick={() => setOpen(true)} title={triggerLabel} aria-label={triggerLabel} className={className}><Wrench size={14} /><span>{isZh ? '工具' : 'Tools'}</span></button>
    {open && createPortal(<div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/50 p-4" onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }} onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-label={isZh ? '工具目录' : 'Tool catalog'} className="w-full max-w-3xl"><ToolCatalogPanel key={JSON.stringify(scope)} scope={scope} locale={locale} onClose={() => setOpen(false)} /></div>
    </div>, document.body)}
  </>;
}
