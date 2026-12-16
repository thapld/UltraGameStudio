import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { useStore } from '@/store/useStore';
import type { Message } from '@/store/types';

export default function ChatRevisionControls({ message, disabled, onSelect }: {
  message: Message;
  disabled: boolean;
  onSelect: (messageId: string, index: number) => boolean;
}) {
  const locale = useStore((s) => s.locale) ?? DEFAULT_LOCALE;
  const isZh = locale === 'zh-CN';
  if (!message.chatRevisions?.length) return null;
  const count = message.chatRevisions.length + 1;
  const index = message.chatRevisionIndex ?? count - 1;
  const prevLabel = isZh ? '上一个对话版本' : 'Previous conversation revision';
  const nextLabel = isZh ? '下一个对话版本' : 'Next conversation revision';
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-fg-dim" data-ugs-chat-revisions={message.id}>
      <button type="button" aria-label={prevLabel} title={prevLabel} disabled={disabled || index === 0}
        onClick={() => onSelect(message.id, index - 1)} className="rounded p-1 hover:text-accent disabled:opacity-30"><ChevronLeft size={12} /></button>
      <span aria-label={isZh ? '当前对话版本' : 'Current conversation revision'}>{index + 1} / {count}</span>
      <button type="button" aria-label={nextLabel} title={nextLabel} disabled={disabled || index === count - 1}
        onClick={() => onSelect(message.id, index + 1)} className="rounded p-1 hover:text-accent disabled:opacity-30"><ChevronRight size={12} /></button>
    </span>
  );
}
