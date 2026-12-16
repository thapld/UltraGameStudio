import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BrowserPane, { browserAddress } from './BrowserPane';
import { FilePreviewTabs, MainFilePreview } from '@/components/ai/FilePreviewTabs';
import { useFilePreviewTabs } from '@/store/filePreviewTabs';

const mocks = vi.hoisted(() => ({ invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => undefined), openExternal: vi.fn(async () => undefined), listeners: new Map<string, Set<(event: { payload: { browserId: string; url?: string; title?: string } }) => void>>() }));
vi.mock('@/components/ai/FilePreviewDrawer', () => ({ default: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async (name: string, callback: (event: { payload: { browserId: string; url?: string; title?: string } }) => void) => {
  const callbacks = mocks.listeners.get(name) ?? new Set(); callbacks.add(callback); mocks.listeners.set(name, callbacks);
  return () => callbacks.delete(callback);
} }));
vi.mock('@/lib/tauri', () => ({ tauriAvailable: () => true, openExternal: mocks.openExternal }));
vi.mock('@/store/useStore', () => ({ useStore: { getState: () => ({ composer: { workspace: '' }, workspaces: [] }) } }));

describe('浏览器地址', () => {
  it('保留网址和本地路径，识别本地服务与搜索词', () => {
    expect(browserAddress(' https://example.com/path ')).toBe('https://example.com/path');
    expect(browserAddress('example.com')).toBe('https://example.com');
    expect(browserAddress('localhost:3000')).toBe('http://localhost:3000');
    expect(browserAddress('C:\\work\\a.html')).toBe('C:\\work\\a.html');
    expect(browserAddress('渲染 入门')).toBe('https://www.bing.com/search?q=%E6%B8%B2%E6%9F%93%20%E5%85%A5%E9%97%A8');
  });

});

describe('浏览器面板操作', () => {
  let host: HTMLDivElement;
  let root: Root;
  let resizeCallbacks: Map<Element, () => void>;
  beforeEach(async () => {
    localStorage.removeItem('ultragamestudio.previewChatWidth.v1');
    mocks.invoke.mockReset(); mocks.openExternal.mockClear(); mocks.listeners.clear();
    mocks.invoke.mockImplementation(async (command) => command === 'temporary_chat_models' ? [] : command === 'floating_browser_page_context' ? { url: 'https://example.com/path', title: '测试网页', text: '测试正文' } : undefined);
    useFilePreviewTabs.setState(useFilePreviewTabs.getInitialState());
    resizeCallbacks = new Map();
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: () => void) {}
      observe(element: Element) { resizeCallbacks.set(element, this.callback); }
      disconnect() {}
    });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    function Harness() {
      const [expanded, setExpanded] = useState(false);
      const [visible, setVisible] = useState(true);
      const [second, setSecond] = useState(false);
      return <><FilePreviewTabs><span>会话</span></FilePreviewTabs><MainFilePreview /><button aria-label="添加第二个面板" onClick={() => setSecond(true)} /><button aria-label="切换网页可见性" onClick={() => setVisible(!visible)} />
        <BrowserPane browserId="first-1" expanded={expanded} visible={visible} onExpandedChange={setExpanded} onClose={() => {}} />
        {second && <BrowserPane browserId="second-2" expanded visible onExpandedChange={() => {}} onClose={() => {}} />}</>;
    }
    await act(async () => root.render(<Harness />));
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); localStorage.removeItem('ultragamestudio.previewChatWidth.v1'); });
  const click = async (label: string) => { await act(async () => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()); };
  const location = async (url: string, browserId = 'first-1') => { await act(async () => {
    mocks.listeners.get('ugs:browser-location')?.forEach((callback) => callback({ payload: { browserId, url } }));
  }); };

  it('展开的网页随手聊显示在右侧，普通侧栏仍使用悬浮窗口', async () => {
    const opened = vi.fn();
    window.addEventListener('ugs:temporary-chat-open', opened);
    try {
      await location('https://example.com/path');
      await click('Open in main area');
      await click('Quick Chat about this page');
      expect(opened).not.toHaveBeenCalled();
      expect(host.querySelector('.ugs-browser-pane-expanded .ugs-preview-chat iframe')).not.toBeNull();
      await click('Close webpage Quick Chat');
      expect(host.querySelector('.ugs-browser-pane-expanded .ugs-preview-chat')?.hasAttribute('hidden')).toBe(true);
      await click('Restore to sidebar');
      await click('Quick Chat about this page');
      expect(opened).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('ugs:temporary-chat-open', opened); }
  });

  it('桌面浏览器的随手聊按钮不为网页预留侧边列', async () => {
    await location('https://example.com/path');
    const pane = host.querySelector<HTMLElement>('[data-ugs-browser-panel]')!;
    const toolbar = pane.querySelector<HTMLElement>('.ugs-preview-floating-tools')!;
    const page = pane.querySelector<HTMLElement>('.ugs-browser-page')!;
    expect(toolbar.closest('.ugs-browser-heading')).not.toBeNull();
    expect(page.classList.contains('ugs-browser-body-gutter')).toBe(false);
    await click('Open in main area');
    await click('Quick Chat about this page');
    expect(pane.querySelector('.ugs-preview-chat:not([hidden])')).not.toBeNull();
    expect(toolbar.closest('.ugs-browser-heading')).not.toBeNull();
    expect(page.classList.contains('ugs-browser-body-gutter')).toBe(false);
    await click('Close webpage Quick Chat');
    expect(page.classList.contains('ugs-browser-body-gutter')).toBe(false);
    await click('Quick Chat about this page');
    expect(pane.querySelector('.ugs-preview-chat:not([hidden])')).not.toBeNull();
  });

  it('网页随手聊拖拽边缘调整宽度，并同步其他预览和保存结果', async () => {
    await location('https://example.com/path');
    await click('Open in main area');
    await click('Quick Chat about this page');
    await click('添加第二个面板');
    await location('https://second.example/', 'second-2');
    const chats = host.querySelectorAll<HTMLElement>('.ugs-browser-pane-expanded .ugs-preview-chat:not([hidden])');
    expect(chats).toHaveLength(2);
    const handle = chats[0].querySelector<HTMLElement>('[aria-label="Drag to resize Quick Chat width"]');
    expect(handle).not.toBeNull();
    handle!.setPointerCapture = vi.fn();
    vi.spyOn(chats[0], 'getBoundingClientRect').mockReturnValue({ width: 360 } as DOMRect);
    vi.spyOn(chats[0].parentElement!, 'getBoundingClientRect').mockReturnValue({ width: 1000 } as DOMRect);
    const pointer = async (type: string, x: number, pointerId = 1) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      await act(async () => handle!.dispatchEvent(event));
    };
    await pointer('pointerdown', 600);
    await pointer('pointermove', 450, 2);
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('');
    await pointer('pointermove', 450);
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('510px');
    expect(chats[1].style.getPropertyValue('--ugs-preview-chat-width')).toBe('510px');
    const viewport = host.querySelector<HTMLElement>('.ugs-browser-viewport')!;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 30, width: 444, height: 600 } as DOMRect);
    mocks.invoke.mockClear();
    await act(async () => resizeCallbacks.get(viewport)!());
    expect(mocks.invoke).toHaveBeenCalledWith('floating_browser_bounds', {
      browserId: 'first-1', bounds: { x: 20, y: 30, width: 444, height: 600 },
    });
    await pointer('pointermove', -500);
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('800px');
    await pointer('pointermove', 2000);
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('240px');
    await pointer('pointermove', 450);
    await pointer('pointerup', 450);
    expect(localStorage.getItem('ultragamestudio.previewChatWidth.v1')).toBe('510');
    await click('Close webpage Quick Chat');
    await click('Quick Chat about this page');
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('510px');

    await act(async () => {
      useFilePreviewTabs.getState().open({
        ref: { path: 'one.md', basename: 'one.md' }, cwd: 'E:/Game',
        previewFile: async () => ({ path: 'one.md', fileName: 'one.md', kind: 'text', mime: 'text/markdown', text: '', sizeBytes: 0, truncated: false, base64: null }),
        diffEnabled: false, canOpenExternally: false,
      });
      useFilePreviewTabs.getState().setPreviewChatOpen(true);
    });
    const fileChat = host.querySelector<HTMLElement>('.ugs-main-file-preview-content:not([hidden]) .ugs-preview-chat')!;
    expect(fileChat.style.getPropertyValue('--ugs-preview-chat-width')).toBe('510px');
    const fileHandle = fileChat.querySelector<HTMLElement>('[aria-label="Drag to resize Quick Chat width"]')!;
    fileHandle.setPointerCapture = vi.fn();
    vi.spyOn(fileChat, 'getBoundingClientRect').mockReturnValue({ width: 510 } as DOMRect);
    vi.spyOn(fileChat.parentElement!, 'getBoundingClientRect').mockReturnValue({ width: 1000 } as DOMRect);
    for (const [type, x] of [['pointerdown', 490], ['pointermove', 390], ['pointerup', 390]] as const) {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => fileHandle.dispatchEvent(event));
    }
    expect(fileChat.style.getPropertyValue('--ugs-preview-chat-width')).toBe('610px');
    expect(chats[0].style.getPropertyValue('--ugs-preview-chat-width')).toBe('610px');
    expect(chats[1].style.getPropertyValue('--ugs-preview-chat-width')).toBe('610px');
    expect(localStorage.getItem('ultragamestudio.previewChatWidth.v1')).toBe('610');
  });

  it('放大及还原时保留地址且不关闭原生视图', async () => {
    await location('https://example.com/path');
    await click('Open in main area');
    expect(host.querySelector('.ugs-browser-pane-expanded')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://example.com/path');
    await click('Restore to sidebar');
    expect(host.querySelector('.ugs-browser-pane-expanded')).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalledWith('floating_browser_close', { browserId: 'first-1' });
  });

  it('切换标签时隐藏原生视图，返回时先更新位置再显示并保留网页', async () => {
    const viewport = host.querySelector<HTMLElement>('.ugs-browser-viewport')!;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 30, width: 800, height: 600 } as DOMRect);
    await location('https://example.com/path');
    mocks.invoke.mockClear();
    await click('切换网页可见性');
    expect(host.querySelector('[data-ugs-browser-panel]')?.hasAttribute('hidden')).toBe(true);
    expect(mocks.invoke).toHaveBeenCalledWith('floating_browser_visibility', { browserId: 'first-1', visible: false });
    mocks.invoke.mockClear();
    await click('切换网页可见性');
    expect(mocks.invoke.mock.calls.map(([command]) => command)).toEqual(['floating_browser_bounds', 'floating_browser_visibility']);
    expect(mocks.invoke).toHaveBeenLastCalledWith('floating_browser_visibility', { browserId: 'first-1', visible: true });
    expect(host.querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://example.com/path');
    expect(mocks.invoke).not.toHaveBeenCalledWith('floating_browser_close', { browserId: 'first-1' });
  });

  it('不同浏览器的页面事件、操作和网页内容相互隔离', async () => {
    await click('添加第二个面板');
    await location('https://first.example/', 'first-1');
    await location('https://second.example/', 'second-2');
    const panes = host.querySelectorAll<HTMLElement>('[data-ugs-browser-panel]');
    expect(panes[0].querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://first.example/');
    expect(panes[1].querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://second.example/');
    mocks.invoke.mockClear();
    await act(async () => panes[1].querySelector<HTMLButtonElement>('[aria-label="Reload"]')!.click());
    expect(mocks.invoke).toHaveBeenCalledWith('floating_browser_action', { browserId: 'second-2', action: 'reload' });
    expect(mocks.invoke).not.toHaveBeenCalledWith('floating_browser_action', { browserId: 'first-1', action: 'reload' });
    const viewport = panes[1].querySelector<HTMLElement>('.ugs-browser-viewport')!;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 30, width: 800, height: 600 } as DOMRect);
    mocks.invoke.mockClear();
    await act(async () => mocks.listeners.get('ugs:browser-open-url')?.forEach((callback) => callback({
      payload: { browserId: 'second-2', url: 'https://popup.example/' },
    })));
    expect(mocks.invoke).toHaveBeenCalledWith('floating_browser_open', expect.objectContaining({ browserId: 'second-2', url: 'https://popup.example/' }));
    expect(panes[0].querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://first.example/');
    expect(panes[1].querySelector<HTMLInputElement>('[aria-label="Browser address"]')?.value).toBe('https://popup.example/');
  });

  it('网页标题随页面变化并与其他浏览器标签隔离', async () => {
    await act(async () => useFilePreviewTabs.setState({
      browserTabs: [
        { id: 'first-1', expanded: true },
        { id: 'second-2', expanded: true },
      ],
      activeId: 'first-1',
    }));
    await click('添加第二个面板');
    await location('file:///E:/notes/a%20b.html');
    const tabs = () => host.querySelectorAll<HTMLButtonElement>('.ugs-preview-file-tab [role="tab"]');
    expect(tabs()[0].textContent).toContain('a b.html');
    const title = async (browserId: string, value: string) => { await act(async () => {
      mocks.listeners.get('ugs:browser-title')?.forEach((callback) => callback({ payload: { browserId, title: value } }));
    }); };
    await title('first-1', '如何在项目开局就做到 60 FPS');
    expect(tabs()[0].textContent).toContain('如何在项目开局就做到 60 FPS');
    expect(tabs()[0].title).toBe('如何在项目开局就做到 60 FPS');
    await location('https://second.example/path', 'second-2');
    await title('second-2', '第二个网页');
    expect(tabs()[0].textContent).toContain('如何在项目开局就做到 60 FPS');
    expect(tabs()[1].textContent).toContain('第二个网页');
    await title('first-1', '动态更新的标题');
    expect(tabs()[0].textContent).toContain('动态更新的标题');
    await location('file:///E:/notes/new.html');
    expect(tabs()[0].textContent).toContain('new.html');
    expect(tabs()[0].textContent).not.toContain('动态更新的标题');
    await title('first-1', '');
    expect(tabs()[0].textContent).toContain('new.html');
    expect(tabs()[1].textContent).toContain('第二个网页');
  });

  it('系统打开使用当前页面地址，支持网址和本地网页', async () => {
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Open in system browser"]')?.disabled).toBe(true);
    await location('https://example.com/original');
    mocks.invoke.mockResolvedValueOnce('https://example.com/current'); await click('Open in system browser');
    expect(mocks.openExternal).toHaveBeenCalledWith('https://example.com/current');
    await location('file:///E:/%E6%B5%8B%E8%AF%95/a%20b.html');
    mocks.invoke.mockResolvedValueOnce('file:///E:/%E6%B5%8B%E8%AF%95/a%20b.html'); await click('Open in system browser');
    expect(mocks.invoke).toHaveBeenCalledWith('floating_browser_open_system_file', { url: 'file:///E:/%E6%B5%8B%E8%AF%95/a%20b.html' });
  });

  it('系统浏览器打开失败时显示错误', async () => {
    await location('file:///E:/test.html');
    mocks.invoke.mockResolvedValueOnce('file:///E:/test.html').mockRejectedValueOnce(new Error('无法读取系统浏览器设置'));
    await click('Open in system browser');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('无法读取系统浏览器设置');
  });

  it('preserves Chinese labels when explicit locale="zh-CN" is passed', async () => {
    const zhHost = document.createElement('div');
    document.body.append(zhHost);
    const zhRoot = createRoot(zhHost);
    try {
      await act(async () => zhRoot.render(
        <BrowserPane browserId="zh-1" expanded={false} visible onExpandedChange={() => {}} onClose={() => {}} locale="zh-CN" />,
      ));
      expect(zhHost.querySelector('[aria-label="在信息流区域打开"]')).not.toBeNull();
      expect(zhHost.querySelector('[aria-label="浏览器地址"]')).not.toBeNull();
      expect(zhHost.querySelector('[aria-label="用系统浏览器打开"]')).not.toBeNull();
    } finally {
      await act(async () => zhRoot.unmount());
      zhHost.remove();
    }
  });
});
