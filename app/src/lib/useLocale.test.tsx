import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from './i18n';

describe('useLocale reactive subscription', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en-US';
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root.unmount();
      });
    }
    host?.remove();
    vi.resetModules();
    vi.doUnmock('@/store/useStore');
  });

  it('reactively updates when setLocale switches between en-US and zh-CN', async () => {
    const { useStore } = await import('@/store/useStore');
    const { useLocale } = await import('./useLocale');

    function LocaleProbe({ locale }: { locale?: Locale }) {
      return <span data-locale={useLocale(locale)} />;
    }

    await act(async () => {
      useStore.getState().setLocale('en-US');
    });

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(<LocaleProbe />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('en-US');

    await act(async () => {
      useStore.getState().setLocale('zh-CN');
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('zh-CN');

    await act(async () => {
      useStore.getState().setLocale('en-US');
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('en-US');

    await act(async () => {
      root.render(<LocaleProbe locale="zh-CN" />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('zh-CN');
  });

  it('does not throw when useStore is mocked as a non-function object', async () => {
    vi.resetModules();
    vi.doMock('@/store/useStore', () => ({
      useStore: {
        getState: () => ({ composer: { workspace: '' }, workspaces: [] }),
      },
    }));
    const { useLocale } = await import('./useLocale');

    function LocaleProbe({ locale }: { locale?: Locale }) {
      return <span data-locale={useLocale(locale)} />;
    }

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(<LocaleProbe />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('en-US');

    document.documentElement.lang = 'zh-CN';
    await act(async () => {
      root.render(<LocaleProbe />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('zh-CN');
  });

  it('reads locale from non-function getState or ignores non-locale mock values', async () => {
    vi.resetModules();
    vi.doMock('@/store/useStore', () => ({
      useStore: {
        getState: () => ({ locale: 'zh-CN' }),
      },
    }));
    const { useLocale } = await import('./useLocale');

    function LocaleProbe() {
      return <span data-locale={useLocale()} />;
    }

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(<LocaleProbe />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('zh-CN');
  });

  it('falls back to DEFAULT_LOCALE when a function useStore mock returns an unrelated object', async () => {
    vi.resetModules();
    vi.doMock('@/store/useStore', () => ({
      useStore: () => ({ workspaces: [] }),
    }));
    const { useLocale } = await import('./useLocale');

    function LocaleProbe() {
      return <span data-locale={useLocale()} />;
    }

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root.render(<LocaleProbe />);
    });
    expect(host.querySelector('span')?.getAttribute('data-locale')).toBe('en-US');
  });
});
