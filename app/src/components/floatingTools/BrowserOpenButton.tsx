import { Globe2 } from 'lucide-react';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { useFilePreviewTabs } from '@/store/filePreviewTabs';
import { useStore } from '@/store/useStore';

export default function BrowserOpenButton() {
  const openBrowser = useFilePreviewTabs((state) => state.openBrowser);
  const locale = useStore((s) => s.locale) ?? DEFAULT_LOCALE;
  const label = locale === 'zh-CN' ? '打开浏览器' : 'Open browser';
  return <button type="button" title={label} aria-label={label}
    data-file-preview-ignore-outside-pointer="true" onClick={openBrowser}>
    <Globe2 size={14} aria-hidden="true" />
  </button>;
}
