import { useCallback, useLayoutEffect, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import AIDock from '@/panels/AIDock';
import MessagePlatformsPanel from '@/panels/MessagePlatformsPanel';
import ScheduledTasksPanel from '@/panels/ScheduledTasksPanel';
import ArtifactsPanel from '@/panels/DownloadsModal';
import TamiReskinPanel from '@/panels/tamiReskin/TamiReskinPanel';
import { useStore } from '@/store/useStore';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { sessionSource } from '@/components/temporaryChat/context';
import { PreviewChatResizeHandle, usePreviewChatWidth } from '@/components/temporaryChat/PreviewChatResize';
import TemporaryChatFrame from '@/components/temporaryChat/TemporaryChatFrame';
import { useMainSurface } from './MainSurface';

const SESSION_CHAT_OPEN_PREFIX = 'ultragamestudio.sessionChatOpen.v1:';
const SESSION_CHAT_WIDTH_KEY = 'ultragamestudio.sessionChatWidth.v1';

type SessionChatTarget = { sessionId: string; workspace: string };

function wasSessionChatOpen(key: string): boolean {
  try { return window.localStorage.getItem(key) === 'true'; }
  catch { return false; }
}

export default function WorkspaceMainSurface() {
  const locale = useStore((s) => s.locale) ?? DEFAULT_LOCALE;
  const isZh = locale === 'zh-CN';
  const sessionChatLabel = isZh ? '会话随手聊' : 'Session Quick Chat';
  const assetCenterEnabled = useStore((s) => s.assetCenterEnabled);
  const { surface, setSurface, openSettings, settingsVersion } = useMainSurface();
  const returnToChat = useCallback(() => setSurface('chat'), [setSurface]);
  const sessionId = useStore((s) => s.activeSessionId);
  const workspaceId = useStore((s) => s.activeWorkspaceId);
  const workspace = useStore((s) => s.composer?.workspace ?? '');
  const panelKey = sessionId ? SESSION_CHAT_OPEN_PREFIX + JSON.stringify([workspaceId, sessionId]) : null;
  const [sessionChats, setSessionChats] = useState(() => new Map<string, SessionChatTarget | null>());
  const { width, resize } = usePreviewChatWidth(SESSION_CHAT_WIDTH_KEY);
  const activeChatOpen = Boolean(panelKey && sessionChats.get(panelKey));

  useLayoutEffect(() => {
    if (!panelKey || !sessionId) return;
    setSessionChats((previous) => {
      const target = previous.get(panelKey);
      if (target === null || target?.workspace === workspace) return previous;
      if (!target && !wasSessionChatOpen(panelKey)) return previous;
      return new Map(previous).set(panelKey, { sessionId, workspace });
    });
  }, [panelKey, sessionId, workspace]);

  function setSessionChat(key: string, target: SessionChatTarget | null) {
    setSessionChats((previous) => new Map(previous).set(key, target));
    try {
      if (target) window.localStorage.setItem(key, 'true');
      else window.localStorage.removeItem(key);
    } catch { /* Keep the current state in memory when storage is unavailable. */ }
  }

  return <>
    {/* Keep drafts, previews and running turns mounted while viewing platform settings. */}
    <div hidden={surface !== 'chat'} className="h-full min-h-0 [&:not([hidden])]:flex" data-ugs-chat-surface>
      <div className="min-w-0 flex-1">
        <AIDock layout="chat" onOpenSessionChat={panelKey && sessionId && !activeChatOpen
          ? () => setSessionChat(panelKey, { sessionId, workspace }) : undefined} />
      </div>
      {/* Keep an open frame alive while another session is selected. */}
      {Array.from(sessionChats, ([key, target]) => target && <aside key={key} className="ugs-preview-chat"
        hidden={key !== panelKey} aria-label={sessionChatLabel} data-resized={width !== null}
        data-file-preview-ignore-outside-pointer="true"
        style={width === null ? undefined : { '--ugs-preview-chat-width': `${width}px` } as CSSProperties}>
        <PreviewChatResizeHandle onResize={resize} storageKey={SESSION_CHAT_WIDTH_KEY} />
        <div className="ugs-preview-chat-heading">
          <span className="ugs-preview-chat-mark" aria-hidden="true">✦</span><span>{sessionChatLabel}</span>
          <button type="button" aria-label={isZh ? '关闭会话随手聊' : 'Close Session Quick Chat'} title={isZh ? '关闭随手聊' : 'Close Quick Chat'} onClick={() => setSessionChat(key, null)}>
            <X size={15} />
          </button>
        </div>
        <TemporaryChatFrame source={sessionSource(target.sessionId, target.workspace)} title={sessionChatLabel} updateSource />
      </aside>)}
    </div>
    {surface === 'message-platforms' && <MessagePlatformsPanel onClose={returnToChat} />}
    {surface === 'scheduled-tasks' && <ScheduledTasksPanel locale={locale} onClose={returnToChat} />}
    {surface === 'artifacts' && assetCenterEnabled && <ArtifactsPanel locale={locale} onClose={returnToChat} />}
    {surface === 'tami-reskin' && (
      <TamiReskinPanel
        locale={locale}
        onClose={returnToChat}
        onOpenSettings={openSettings}
        settingsVersion={settingsVersion}
      />
    )}
  </>;
}
