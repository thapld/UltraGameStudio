import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { defaultPlatformConfig, MESSAGE_PLATFORMS } from '@/lib/messagePlatforms';
import { catalogScope, projectCatalog } from '@/lib/tools/catalog';
import type { ToolCatalogSnapshot } from '@/lib/tools/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CJK_RE = /[\u4e00-\u9fff]/u;
const VIETNAMESE_DIACRITIC_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/u;

function collectLocaleLeaks(root: HTMLElement): string[] {
  const leaks: string[] = [];
  const check = (kind: string, value: string | null | undefined) => {
    const trimmed = value?.trim() ?? '';
    if (!trimmed) return;
    if (CJK_RE.test(trimmed) || VIETNAMESE_DIACRITIC_RE.test(trimmed)) {
      leaks.push(`${kind}: ${trimmed}`);
    }
  };

  check('textContent', root.textContent);
  for (const el of root.querySelectorAll('[aria-label], [title]')) {
    check('aria-label', el.getAttribute('aria-label'));
    check('title', el.getAttribute('title'));
  }
  return leaks;
}

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  window: {
    isMaximized: vi.fn(async () => false),
    isFocused: vi.fn(async () => true),
    onResized: vi.fn(async () => vi.fn()),
    onFocusChanged: vi.fn(async () => vi.fn()),
    minimize: vi.fn(async () => {}),
    toggleMaximize: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    startDragging: vi.fn(async () => {}),
  },
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => mocks.window }));
vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    tauriAvailable: () => true,
    isTauri: () => true,
    skillInstallTargets: vi.fn(async () => [
      { id: 'global-agents', label: 'Global (.agents/skills)', dir: '/tmp/skills', isDefault: true },
    ]),
  };
});
vi.mock('@/lib/pluginStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pluginStore')>();
  return {
    ...actual,
    loadPluginStoreCatalog: vi.fn(async () => ({
      loadedAtMs: 1_700_000_000_000,
      items: [
        {
          id: 'sample-plugin',
          kind: 'skill',
          name: 'Sample Combat Skill',
          description: 'Sample reusable workflow skill for English default UI verification.',
          sourceId: 'official',
          sourceLabel: 'Official Registry',
          installKind: 'url',
          installUrl: 'https://example.com/skill.md',
          homepage: 'https://example.com',
        },
      ],
      errors: [],
    })),
  };
});
vi.mock('@/lib/modelRankings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/modelRankings')>();
  const snapshot = {
    intelligence: {
      loading: false,
      error: '',
      entries: [],
      updatedAt: 0,
    },
  };
  return {
    ...actual,
    modelRankings: {
      ...actual.modelRankings,
      start: vi.fn(),
      stop: vi.fn(),
      refresh: vi.fn(),
      subscribe: () => () => {},
      getState: () => snapshot,
    },
  };
});

import { MainSurfaceProvider } from '@/components/MainSurface';
import ProjectRunToolbar from '@/components/ProjectRunToolbar';
import { TitleBarContent, TitleBarLayout } from '@/components/TitleBar';
import WorkspaceListSelect from '@/components/WorkspaceListSelect';
import ImageComparePane from '@/components/ai/ImageComparePane';
import MessageContent from '@/components/ai/MessageContent';
import { turnTimingFromMessage } from '@/components/ai/lib/messageText';
import { ToolCatalogPanel } from '@/components/ai/ToolCatalogPanel';
import DownloadsModal from '@/panels/DownloadsModal';
import MessagePlatformsPanel from '@/panels/MessagePlatformsPanel';
import { PluginStorePanel } from '@/panels/PluginStorePanel';
import Sidebar from '@/panels/Sidebar';
import {
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  UNASSIGNED_WORKSPACE_ID,
  UNASSIGNED_WORKSPACE_NAME,
} from '@/store/history/constants';
import { useStore } from '@/store/useStore';

describe('English default UI regression suite', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = DEFAULT_LOCALE;
    vi.clearAllMocks();

    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === 'message_platform_load') {
        return MESSAGE_PLATFORMS.map((platform) => defaultPlatformConfig(platform.id));
      }
      if (command === 'project_run_info') {
        return { engine: 'unreal', installed: true, debugger: true, attach: true };
      }
      if (command === 'project_run_status') {
        return { build: false, cancelBuild: false, notice: '', error: '' };
      }
      return {};
    });

    useStore.setState({
      locale: DEFAULT_LOCALE,
      activeWorkspaceId: 'ws-en-default',
      selectedWorkspaceId: 'ws-en-default',
      activeSessionId: 'sess-en-default',
      historyReady: true,
      historyError: null,
      workspaces: [
        {
          id: 'ws-en-default',
          name: 'English Sample Project',
          path: 'E:/EnglishSampleProject',
          updatedAt: 1_700_000_000_000,
          sessionCount: 1,
        },
      ],
      sessions: [
        {
          id: 'sess-en-default',
          workspaceId: 'ws-en-default',
          title: 'English Sample Session',
          isWorkflow: false,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
        },
      ],
      sessionTree: {
        'ws-en-default': [
          {
            id: 'sess-en-default',
            workspaceId: 'ws-en-default',
            title: 'English Sample Session',
            isWorkflow: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
      },
      assetCenterEnabled: true,
    });

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('defaults store locale to en-US and renders core views with zero CJK or Vietnamese diacritics', async () => {
    expect(useStore.getInitialState().locale).toBe('en-US');
    expect(useStore.getState().locale).toBe('en-US');

    const scope = catalogScope('ws-en-default', 'sess-en-default', { adapter: 'codex' });
    const snapshot: ToolCatalogSnapshot = projectCatalog(
      scope,
      [
        {
          id: 'srv-1',
          label: 'Sample Server',
          source: 'custom',
          enabled: true,
          transport: 'stdio',
          args: [],
          env: {},
          lastProbe: {
            serverId: 'srv-1',
            ok: true,
            status: 'connected',
            message: 'Probe succeeded',
            checkedAtMs: 1_700_000_000_000,
            catalogCoverage: 'full',
            tools: [{ name: 'sample_lookup', inputSchema: { type: 'object' } }],
          },
        },
      ],
      true,
    );

    const views: Array<{ name: string; element: JSX.Element }> = [
      {
        name: 'TitleBarLayout',
        element: (
          <MainSurfaceProvider>
            <TitleBarLayout sidebarOpen onToggleSidebar={() => {}}>
              <TitleBarContent enabled>
                <div>Session Title</div>
              </TitleBarContent>
            </TitleBarLayout>
          </MainSurfaceProvider>
        ),
      },
      {
        name: 'Sidebar',
        element: <Sidebar />,
      },
      {
        name: 'DownloadsModal',
        element: <DownloadsModal onClose={() => {}} />,
      },
      {
        name: 'MessagePlatformsPanel',
        element: <MessagePlatformsPanel onClose={() => {}} />,
      },
      {
        name: 'PluginStorePanel',
        element: <PluginStorePanel locale={DEFAULT_LOCALE} />,
      },
      {
        name: 'ProjectRunToolbar',
        element: <ProjectRunToolbar />,
      },
      {
        name: 'ImageComparePane',
        element: (
          <ImageComparePane
            beforeSrc="data:image/png;base64,BEFORE"
            afterSrc="data:image/png;base64,AFTER"
            beforeDimensions={{ width: 512, height: 512 }}
            afterDimensions={{ width: 512, height: 512 }}
          />
        ),
      },
      {
        name: 'ToolCatalogPanel',
        element: <ToolCatalogPanel scope={scope} snapshot={snapshot} mode="project" />,
      },
    ];

    const allLeaks: string[] = [];
    for (const view of views) {
      const viewHost = document.createElement('div');
      document.body.appendChild(viewHost);
      const viewRoot = createRoot(viewHost);
      await act(async () => {
        viewRoot.render(view.element);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const leaks = collectLocaleLeaks(viewHost);
      for (const leak of leaks) {
        allLeaks.push(`[${view.name}] ${leak}`);
      }
      if (view.name === 'Sidebar') {
        expect(viewHost.textContent).toContain('Tami Reskin');
      }
      if (!viewHost.textContent?.trim() && viewHost.querySelectorAll('[aria-label], [title]').length === 0) {
        allLeaks.push(`[${view.name}] rendered empty content`);
      }
      await act(async () => {
        viewRoot.unmount();
      });
      viewHost.remove();
    }
    expect(allLeaks, 'Core views rendered non-English CJK/Vietnamese text under en-US').toEqual([]);
  });

  it('normalizes sentinel workspace names and legacy Chinese history status/timing under en-US', async () => {
    const sentinelWorkspaces = [
      {
        id: UNASSIGNED_WORKSPACE_ID,
        name: UNASSIGNED_WORKSPACE_NAME,
        path: 'E:/UnassignedSentinel',
        updatedAt: 1_700_000_000_000,
        sessionCount: 1,
      },
      {
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
        path: 'E:/DefaultSentinel',
        updatedAt: 1_700_000_000_000,
        sessionCount: 1,
      },
    ];
    useStore.setState({
      locale: DEFAULT_LOCALE,
      activeWorkspaceId: UNASSIGNED_WORKSPACE_ID,
      selectedWorkspaceId: UNASSIGNED_WORKSPACE_ID,
      workspaces: sentinelWorkspaces,
      sessions: [
        {
          id: 'sess-unassigned',
          workspaceId: UNASSIGNED_WORKSPACE_ID,
          title: 'Legacy English Session',
          isWorkflow: false,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
        },
      ],
      sessionTree: {
        [UNASSIGNED_WORKSPACE_ID]: [
          {
            id: 'sess-unassigned',
            workspaceId: UNASSIGNED_WORKSPACE_ID,
            title: 'Legacy English Session',
            isWorkflow: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
        [DEFAULT_WORKSPACE_ID]: [
          {
            id: 'sess-default',
            workspaceId: DEFAULT_WORKSPACE_ID,
            title: 'Default English Session',
            isWorkflow: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
      },
    });

    const timing = turnTimingFromMessage(
      {
        text: '⏱ 10:00:00 → 10:00:05 · 耗时 5s\nReply body',
        createdAt: 1_000,
        completedAt: 6_000,
      },
      DEFAULT_LOCALE,
    );
    expect(timing).toBe('⏱ 10:00:00 → 10:00:05 · Elapsed 5s');
    expect(CJK_RE.test(timing)).toBe(false);

    const legacyViews: Array<{ name: string; element: JSX.Element }> = [
      {
        name: 'WorkspaceListSelect (sentinels)',
        element: (
          <WorkspaceListSelect
            workspaces={sentinelWorkspaces}
            activeWorkspaceId={UNASSIGNED_WORKSPACE_ID}
            locale={DEFAULT_LOCALE}
            onSelect={() => {}}
            onBrowseLocal={() => {}}
          />
        ),
      },
      {
        name: 'Sidebar (sentinels)',
        element: <Sidebar />,
      },
      {
        name: 'MessageContent (legacy status)',
        element: (
          <MessageContent
            text={[
              '⏱ 10:00:00 → 10:00:05 · 耗时 5s',
              '⚙ 路由：Remote · 模型：gpt-5',
              '⟳ 生成中…',
              '× 调用失败: timed out',
            ].join('\n\n')}
          />
        ),
      },
    ];

    const allLeaks: string[] = [];
    for (const view of legacyViews) {
      const viewHost = document.createElement('div');
      document.body.appendChild(viewHost);
      const viewRoot = createRoot(viewHost);
      await act(async () => {
        viewRoot.render(view.element);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      for (const leak of collectLocaleLeaks(viewHost)) {
        allLeaks.push(`[${view.name}] ${leak}`);
      }
      await act(async () => {
        viewRoot.unmount();
      });
      viewHost.remove();
    }
    expect(allLeaks, 'Sentinel workspace / legacy history views leaked CJK under en-US').toEqual([]);
  });
});
