// Moon Begin: window controls and a narrowly scoped text-chat bridge.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, Minus, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { useLocale } from '@/lib/useLocale';
import { type Locale } from '@/lib/i18n';
import { tauriAvailable } from '@/lib/tauri';
import './temporaryChat.css';
import { TemporaryChat, handleChatAction } from './chat';
import { currentSource, observeCurrentSource, type ContextSource } from './context';
import TemporaryChatFrame from './TemporaryChatFrame';

type ChatWindow = { id: number; x: number; y: number; minimized: boolean; layer: number; source?: ContextSource };
type NativeAction = { id: string; action: unknown };

export const OPEN_TEMPORARY_CHAT_EVENT = 'ugs:temporary-chat-open';

export function requestTemporaryChat(source?: ContextSource): void {
  window.dispatchEvent(new CustomEvent(OPEN_TEMPORARY_CHAT_EVENT, { detail: source }));
}

function clampPosition(x: number, y: number, width: number, height: number) {
  const browser = document.querySelector<HTMLElement>('[data-ugs-browser-panel]:not([data-expanded="true"]):not([hidden])');
  const rightEdge = browser ? browser.getBoundingClientRect().left : window.innerWidth;
  return {
    x: Math.max(8, Math.min(x, rightEdge - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - height - 36)),
  };
}

function ChatPanel({ chat, update, close, focus, isZh }: {
  chat: ChatWindow;
  update: (patch: Partial<ChatWindow>) => void;
  close: () => void;
  focus: () => void;
  isZh: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const keepVisible = () => {
      const rect = panel.current?.getBoundingClientRect();
      if (rect) update(clampPosition(rect.x, rect.y, rect.width, rect.height));
    };
    window.addEventListener('resize', keepVisible);
    window.addEventListener('ugs:floating-browser-layout', keepVisible);
    return () => {
      window.removeEventListener('resize', keepVisible);
      window.removeEventListener('ugs:floating-browser-layout', keepVisible);
    };
  }, [update]);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    drag.current = { x: event.clientX, y: event.clientY, left: chat.x, top: chat.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    focus();
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const rect = panel.current?.getBoundingClientRect();
    if (!current || !rect) return;
    update(clampPosition(current.left + event.clientX - current.x, current.top + event.clientY - current.y, rect.width, rect.height));
  };
  const moveWithKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const direction = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
    const rect = panel.current?.getBoundingClientRect();
    if (!direction || !rect) return;
    event.preventDefault();
    update(clampPosition(chat.x + direction[0], chat.y + direction[1], rect.width, rect.height));
  };

  return <section
    ref={panel}
    role="dialog"
    aria-label={isZh ? `临时聊天 ${chat.id}` : `Quick Chat ${chat.id}`}
    className={`temporary-chat-window${chat.minimized ? ' is-minimized' : ''}`}
    style={{ left: chat.x, top: chat.y, zIndex: 1000 + chat.layer }}
    onPointerDownCapture={focus}
    onFocusCapture={focus}
  >
    <div className="temporary-chat-title" tabIndex={0} aria-label={isZh ? `移动临时聊天 ${chat.id}` : `Move Quick Chat ${chat.id}`}
      onPointerDown={startDrag} onPointerMove={moveDrag} onKeyDown={moveWithKeys}
      onPointerUp={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}>
      <span className="temporary-chat-mark" aria-hidden="true">✦</span>
      <span className="temporary-chat-name">{isZh ? '随手聊' : 'Quick Chat'} <small>{chat.id}</small></span>
      <button type="button" aria-label={isZh ? `${chat.minimized ? '恢复' : '收起'}临时聊天 ${chat.id}` : `${chat.minimized ? 'Expand' : 'Collapse'} Quick Chat ${chat.id}`}
        onClick={() => update({ minimized: !chat.minimized })}>
        {chat.minimized ? <ChevronUp size={15} /> : <Minus size={15} />}
      </button>
      <button type="button" aria-label={isZh ? `关闭临时聊天 ${chat.id}` : `Close Quick Chat ${chat.id}`} onClick={close}><X size={15} /></button>
    </div>
    <TemporaryChatFrame source={chat.source} title={isZh ? `临时聊天 ${chat.id} 内容` : `Quick Chat ${chat.id} content`} hidden={chat.minimized} followSource />
  </section>;
}

export default function TemporaryChatWindows({ locale: localeProp }: { locale?: Locale } = {}) {
  const isZh = useLocale(localeProp) === 'zh-CN';
  const [windows, setWindows] = useState<ChatWindow[]>([]);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const layer = useRef(0);
  const controllers = useRef(new Map<string, TemporaryChat>());
  const listenersReady = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(false);
  const isZhRef = useRef(isZh);
  isZhRef.current = isZh;
  const open = (source?: ContextSource) => {
    const id = ++sequence.current;
    if (tauriAvailable()) {
      const nativeId = crypto.randomUUID();
      void (async () => {
        let controller: TemporaryChat | undefined;
        try {
          await listenersReady.current;
          const selectedSource = source ?? await currentSource();
          if (!mounted.current) return;
          controller = new TemporaryChat(state => {
            void emitTo(`temporary-chat-${nativeId}`, 'ugs:temporary-chat-state', state).catch(() => {});
          }, undefined, selectedSource);
          controllers.current.set(nativeId, controller);
          await invoke('temporary_chat_window_open', { id: nativeId, number: id });
          if (!mounted.current) {
            controller.dispose();
            controllers.current.delete(nativeId);
            await invoke('temporary_chat_window_close', { id: nativeId });
          }
        } catch (reason) {
          controller?.dispose();
          controllers.current.delete(nativeId);
          if (mounted.current) setError(isZh ? `无法打开随手聊：${String(reason)}` : `Unable to open Quick Chat: ${String(reason)}`);
        }
      })();
      return;
    }
    const width = Math.min(360, window.innerWidth - 16);
    const height = Math.min(420, window.innerHeight - 52);
    const offset = ((id - 1) % 8) * 26;
    const browser = document.querySelector<HTMLElement>('[data-ugs-browser-panel]:not([data-expanded="true"]):not([hidden])');
    const rightEdge = browser ? browser.getBoundingClientRect().left : window.innerWidth;
    const position = clampPosition(rightEdge - width - 18 - offset, window.innerHeight - height - 42 - offset, width, height);
    const addWindow = (selectedSource?: ContextSource) => {
      if (mounted.current) setWindows((current) => [...current, { id, ...position, minimized: false, layer: ++layer.current, source: selectedSource }]);
    };
    if (source) addWindow(source);
    else void currentSource().then(addWindow);
  };
  const openRef = useRef(open);
  openRef.current = open;
  const update = (id: number, patch: Partial<ChatWindow>) => setWindows((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    const activeControllers = controllers.current;
    const unlisteners: UnlistenFn[] = [];
    if (tauriAvailable()) {
      listenersReady.current = (async () => {
        const stops: UnlistenFn[] = [];
        try {
          stops.push(await listen<NativeAction>('ugs:temporary-chat-action', ({ payload }) => {
            const controller = activeControllers.get(payload?.id);
            if (controller) handleChatAction(controller, payload.action);
          }));
          stops.push(await listen<string>('ugs:temporary-chat-closed', ({ payload }) => {
            activeControllers.get(payload)?.dispose();
            activeControllers.delete(payload);
          }));
          if (disposed) stops.forEach(stop => stop());
          else unlisteners.push(...stops);
        } catch (reason) {
          stops.forEach(stop => stop());
          throw reason;
        }
      })();
      void listenersReady.current.catch(reason => {
        if (!disposed) setError(isZhRef.current ? `无法连接随手聊：${String(reason)}` : `Unable to connect Quick Chat: ${String(reason)}`);
      });
    }
    const onOpen = (event: Event) => openRef.current((event as CustomEvent<ContextSource>).detail);
    window.addEventListener(OPEN_TEMPORARY_CHAT_EVENT, onOpen);
    const stopObserving = tauriAvailable() ? observeCurrentSource(source => {
      activeControllers.forEach(controller => controller.setSource(source));
    }) : undefined;
    return () => {
      disposed = true;
      mounted.current = false;
      window.removeEventListener(OPEN_TEMPORARY_CHAT_EVENT, onOpen);
      stopObserving?.();
      unlisteners.forEach(stop => stop());
      activeControllers.forEach((controller, id) => {
        controller.dispose();
        void invoke('temporary_chat_window_close', { id }).catch(() => {});
      });
      activeControllers.clear();
    };
  }, []);

  return <>
    {error && <span className="temporary-chat-error" role="alert" onClick={() => setError('')}>{error}</span>}
    {createPortal(windows.map((chat) => <ChatPanel key={chat.id} chat={chat} isZh={isZh}
      update={(patch) => update(chat.id, patch)}
      focus={() => update(chat.id, { layer: ++layer.current })}
      close={() => setWindows((current) => current.filter((item) => item.id !== chat.id))}
    />), document.body)}
  </>;
}
// Moon End
