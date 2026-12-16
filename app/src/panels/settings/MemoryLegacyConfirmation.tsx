import { useState } from 'react';
import { historyStore } from '@/store/history/store';
import { readPersistedSkillSourceSession } from '@/lib/skills';
import { preparePendingMemoryConfirmation, confirmPendingMemorySource, type PendingMemoryConfirmationPreview } from '@/lib/memoryPending';
import { DEFAULT_LOCALE, type Locale } from '@/lib/i18n';
import { formatWorkspaceDisplayName } from '@/lib/workspaceHistory';
import type { Message } from '@/store/types';

const control = 'min-h-11 max-w-full rounded border border-border bg-bg px-3 text-xs text-fg-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40';
export default function MemoryLegacyConfirmation({ id, locale = DEFAULT_LOCALE, onConfirmed }: { id: string; locale?: Locale; onConfirmed: () => Promise<void> }) {
  const isZh = locale === 'zh-CN';
  const [open, setOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[]>([]);
  const [sessions, setSessions] = useState<{ id: string; title: string }[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [sourceMessageId, setSourceMessageId] = useState('');
  const [preview, setPreview] = useState<PendingMemoryConfirmationPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  };
  const reset = () => { setPreview(null); setConfirmed(false); };
  const workspaceLabel = isZh ? '原项目' : 'Original project';
  const sessionLabel = isZh ? '原会话' : 'Original session';
  const messageLabel = isZh ? '原用户消息' : 'Original user message';
  return <div className="min-w-0 space-y-2 text-xs">
    <button type="button" className={control} disabled={busy} onClick={() => void run(async () => { setWorkspaces(await historyStore.listWorkspaces()); setOpen(true); })}>{isZh ? '确认旧提案原来源' : 'Confirm legacy proposal source'}</button>
    {error && <p role="alert" className="break-all text-status-error">{error}</p>}
    {open && <div className="min-w-0 space-y-2">
      <p className="text-status-warning">{isZh ? '旧来源未知，不推断当前项目。请选择真实保存的原项目、原会话和原用户消息；此操作仅重建安全提案，不证明旧记录来源，也不直接写记忆。' : 'Legacy source is unknown and will not be inferred from the current project. Select the persisted original project, session, and user message; this only rebuilds a safe proposal for approval without writing memory.'}</p>
      <label className="block space-y-1">{workspaceLabel}<select aria-label={workspaceLabel} className={`${control} block w-full`} value={workspaceId} disabled={busy} onChange={(event) => {
        const value = event.target.value; setWorkspaceId(value); setSessionId(''); setSourceMessageId(''); setSessions([]); setMessages([]); reset();
        if (value) void run(async () => { setSessions(await historyStore.listSessions(value)); });
      }}><option value="">{isZh ? '选择原项目' : 'Select original project'}</option>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{formatWorkspaceDisplayName(workspace.name, locale)} · {workspace.id}</option>)}</select></label>
      <label className="block space-y-1">{sessionLabel}<select aria-label={sessionLabel} className={`${control} block w-full`} value={sessionId} disabled={busy || !workspaceId} onChange={(event) => {
        const value = event.target.value; setSessionId(value); setSourceMessageId(''); setMessages([]); reset();
        if (value) void run(async () => { const record = await readPersistedSkillSourceSession(workspaceId, value); if (!record || record.workspaceId !== workspaceId || (record.sessionId ?? record.id) !== value || record.deletedAt) throw new Error(isZh ? '来源会话未持久保存' : 'Source session is not persisted'); setMessages(record.messages.filter((message) => message.role === 'user')); });
      }}><option value="">{isZh ? '选择原会话' : 'Select original session'}</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.title} · {session.id}</option>)}</select></label>
      <label className="block space-y-1">{messageLabel}<select aria-label={messageLabel} className={`${control} block w-full`} value={sourceMessageId} disabled={busy || !sessionId} onChange={(event) => { setSourceMessageId(event.target.value); reset(); }}><option value="">{isZh ? '选择原用户消息' : 'Select original user message'}</option>{messages.map((message) => <option key={message.id} value={message.id}>{message.id} · {message.text}</option>)}</select></label>
      <button type="button" className={control} disabled={busy || !sourceMessageId} onClick={() => void run(async () => { setPreview(await preparePendingMemoryConfirmation(id, { workspaceId, sessionId, sourceMessageId })); setConfirmed(false); })}>{isZh ? '读取原来源与当前 base' : 'Load source & current base'}</button>
      {preview && <div role="group" aria-label={isZh ? '旧提案完整确认' : 'Full legacy proposal confirmation'} className="min-w-0 space-y-2">
        <p className="break-all text-fg">{isZh ? `目标：${preview.base.target} · 原作用域：${preview.base.workspaceId ?? '全局用户画像'} · base：${preview.base.revision ?? '无 revision（按完整字节 CAS）'}` : `Target: ${preview.base.target} · Original scope: ${preview.base.workspaceId ?? 'Global user profile'} · base: ${preview.base.revision ?? 'No revision (full-byte CAS)'}`}</p>
        <pre className="whitespace-pre-wrap break-all text-fg-dim">{JSON.stringify(preview.source, null, 2)}</pre>
        <p className="text-fg-faint">{isZh ? '当前完整 base' : 'Current full base'}</p><pre className="whitespace-pre-wrap break-all text-fg-dim">{JSON.stringify(preview.base.entries, null, 2)}</pre>
        <p className="text-fg-faint">{isZh ? '完整批次 diff（不是单条预览）' : 'Full batch diff (not single-item preview)'}</p><pre className="whitespace-pre-wrap break-all text-fg-dim">{JSON.stringify(preview.batch.operations, null, 2)}</pre>
        <label className="flex min-h-11 items-start gap-2 py-3 text-fg"><input aria-label={isZh ? '确认完整旧提案' : 'Confirm full legacy proposal'} type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{isZh ? '我确认原来源、原作用域、当前完整 base 与整个批次 diff，重建后仍需审批。' : 'I confirm the original source, scope, current full base, and entire batch diff; approval is still required after rebuilding.'}</label>
        <button type="button" className={control} disabled={!confirmed || busy} onClick={() => void run(async () => { await confirmPendingMemorySource(preview, confirmed); await onConfirmed(); setPreview(null); setOpen(false); })}>{isZh ? '确认完整来源、作用域与 diff（仅重建提案）' : 'Confirm source, scope & diff (rebuild proposal only)'}</button>
      </div>}
    </div>}
  </div>;
}
