import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WorkspaceListSelect from '@/components/WorkspaceListSelect';
import type { Locale } from '@/lib/i18n';
import type { RemoteWorkspaceConnectionState } from '@/lib/remoteWorkspaceStatus';
import {
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  UNASSIGNED_WORKSPACE_ID,
  UNASSIGNED_WORKSPACE_NAME,
} from '@/store/history/constants';
import type { WorkspaceSummary } from '@/store/history/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function makeWorkspace(
  overrides: Partial<WorkspaceSummary> & Pick<WorkspaceSummary, 'id'>,
): WorkspaceSummary {
  return {
    path: '',
    name: overrides.id,
    updatedAt: 0,
    sessionCount: 0,
    ...overrides,
  };
}

async function renderList(props: {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  locale?: Locale;
  onSelect?: (path: string) => void;
  onBrowseLocal?: () => void;
  onAddRemote?: () => void;
  remoteConnectionStates?: Record<string, RemoteWorkspaceConnectionState>;
}): Promise<{ container: HTMLDivElement; cleanup: () => Promise<void> }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(
      <WorkspaceListSelect
        workspaces={props.workspaces}
        activeWorkspaceId={props.activeWorkspaceId}
        locale={props.locale ?? 'zh-CN'}
        onSelect={props.onSelect ?? vi.fn()}
        onBrowseLocal={props.onBrowseLocal ?? vi.fn()}
        onAddRemote={props.onAddRemote}
        remoteConnectionStates={props.remoteConnectionStates}
      />,
    );
  });

  return {
    container,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

async function openMenu(container: HTMLElement): Promise<void> {
  const trigger = container.querySelector('button[aria-haspopup="listbox"]');
  expect(trigger).toBeInstanceOf(HTMLButtonElement);
  await act(async () => {
    (trigger as HTMLButtonElement).click();
  });
}

describe('WorkspaceListSelect', () => {
  it('lists every workspace and switches via path on click', async () => {
    const onSelect = vi.fn();
    const view = await renderList({
      workspaces: [
        makeWorkspace({ id: 'a', name: 'Alpha', path: 'E:\\Alpha' }),
        makeWorkspace({ id: 'b', name: 'Beta', path: 'E:\\Beta' }),
      ],
      activeWorkspaceId: 'a',
      onSelect,
    });

    try {
      await openMenu(view.container);

      const options = Array.from(
        view.container.querySelectorAll('[role="option"]'),
      );
      expect(options).toHaveLength(2);

      const beta = options.find((item) =>
        item.textContent?.includes('Beta'),
      ) as HTMLButtonElement;
      await act(async () => {
        beta.click();
      });

      expect(onSelect).toHaveBeenCalledWith('E:\\Beta');
    } finally {
      await view.cleanup();
    }
  });

  it('marks the active workspace as selected', async () => {
    const view = await renderList({
      workspaces: [
        makeWorkspace({ id: 'a', name: 'Alpha', path: 'E:\\Alpha' }),
        makeWorkspace({ id: 'b', name: 'Beta', path: 'E:\\Beta' }),
      ],
      activeWorkspaceId: 'b',
    });

    try {
      await openMenu(view.container);
      const selected = view.container.querySelector(
        '[role="option"][aria-selected="true"]',
      );
      expect(selected?.textContent).toContain('Beta');
    } finally {
      await view.cleanup();
    }
  });

  it('invokes onBrowseLocal from the browse-local action', async () => {
    const onBrowseLocal = vi.fn();
    const view = await renderList({
      workspaces: [],
      activeWorkspaceId: null,
      onBrowseLocal,
    });

    try {
      await openMenu(view.container);
      const browse = Array.from(
        view.container.querySelectorAll('button'),
      ).find((item) => item.textContent?.includes('浏览本地'));
      expect(browse).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        (browse as HTMLButtonElement).click();
      });
      expect(onBrowseLocal).toHaveBeenCalledTimes(1);
    } finally {
      await view.cleanup();
    }
  });

  it('shows an empty state when there are no workspaces', async () => {
    const view = await renderList({
      workspaces: [],
      activeWorkspaceId: null,
    });

    try {
      await openMenu(view.container);
      expect(view.container.textContent).toContain('暂无工作区');
    } finally {
      await view.cleanup();
    }
  });

  it('hides retired cloud projects and their add action even with a legacy callback', async () => {
    const onAddRemote = vi.fn();
    const view = await renderList({
      workspaces: [
        makeWorkspace({
          id: 'rw_workspace',
          name: '云端项目',
          path: 'remote://rw_dead',
        }),
      ],
      activeWorkspaceId: 'rw_workspace',
      onAddRemote,
      remoteConnectionStates: {
        rw_workspace: {
          status: 'failed',
          detail: 'Runner 服务不可达。',
          checkedAt: 1,
        },
      },
    });

    try {
      expect(view.container.textContent).not.toContain('云端项目');
      expect(view.container.textContent).not.toContain('连接失败');
      await openMenu(view.container);
      const options = Array.from(
        view.container.querySelectorAll('[role="option"]'),
      );
      expect(options).toHaveLength(0);
      expect(view.container.textContent).not.toContain('添加云端项目');
      expect(view.container.textContent).toContain('浏览本地');
      expect(view.container.textContent).toContain('暂无工作区');
      expect(onAddRemote).not.toHaveBeenCalled();
    } finally {
      await view.cleanup();
    }
  });

  it('renders sentinel workspace names in English under en-US and preserves Chinese under zh-CN', async () => {
    const workspaces = [
      makeWorkspace({
        id: UNASSIGNED_WORKSPACE_ID,
        name: UNASSIGNED_WORKSPACE_NAME,
        path: '',
      }),
      makeWorkspace({
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
        path: '',
      }),
    ];

    const enView = await renderList({
      workspaces,
      activeWorkspaceId: UNASSIGNED_WORKSPACE_ID,
      locale: 'en-US',
    });
    try {
      const trigger = enView.container.querySelector('button[aria-haspopup="listbox"]');
      expect(trigger?.textContent).toContain('No workspace');
      expect(trigger?.textContent).not.toContain('未指定工作区');
      await openMenu(enView.container);
      const optionTexts = Array.from(
        enView.container.querySelectorAll('[role="option"]'),
      ).map((el) => el.textContent ?? '');
      expect(optionTexts.some((text) => text.includes('No workspace'))).toBe(true);
      expect(optionTexts.some((text) => text.includes('Default workspace'))).toBe(true);
      expect(enView.container.textContent).not.toContain('未指定工作区');
      expect(enView.container.textContent).not.toContain('默认工作区');
    } finally {
      await enView.cleanup();
    }

    const zhView = await renderList({
      workspaces,
      activeWorkspaceId: UNASSIGNED_WORKSPACE_ID,
      locale: 'zh-CN',
    });
    try {
      const trigger = zhView.container.querySelector('button[aria-haspopup="listbox"]');
      expect(trigger?.textContent).toContain('未指定工作区');
      await openMenu(zhView.container);
      const optionTexts = Array.from(
        zhView.container.querySelectorAll('[role="option"]'),
      ).map((el) => el.textContent ?? '');
      expect(optionTexts.some((text) => text.includes('未指定工作区'))).toBe(true);
      expect(optionTexts.some((text) => text.includes('默认工作区'))).toBe(true);
    } finally {
      await zhView.cleanup();
    }
  });
});
