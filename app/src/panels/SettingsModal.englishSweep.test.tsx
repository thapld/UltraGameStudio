import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultBlueprint } from '@/core/defaultBlueprint';
import { DEFAULT_GAME_EXPERT_SETTINGS } from '@/lib/gameExperts';
import { resetGenerationSettingsStoreForTests } from '@/lib/generationSettingsStore';
import { t } from '@/lib/i18n';
import { resetSecureStorageForTests } from '@/lib/secureStorage';
import { defaultComposer } from '@/store/sampleSessions';
import { useStore } from '@/store/useStore';
import SettingsModal, { GameExpertSettingsPanel } from './SettingsModal';
import VisionModelSettings from './settings/VisionModelSettings';

vi.mock('@/lib/tauri', async () => {
  const actual = await vi.importActual<typeof import('@/lib/tauri')>(
    '@/lib/tauri',
  );
  return {
    ...actual,
    installSkillFromText: vi.fn(),
    installSkillFromUrl: vi.fn(),
    isTauri: vi.fn(() => false),
    openExternal: vi.fn(),
    skillInstallTargets: vi.fn(async () => []),
    tauriAvailable: vi.fn(() => false),
    uninstallSkill: vi.fn(),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;

function assertNoCjkInDom(container: HTMLElement, context: string): void {
  const text = container.textContent ?? '';
  const textMatch = CJK_RE.exec(text);
  if (textMatch) {
    const start = Math.max(0, textMatch.index - 40);
    const snippet = text.slice(start, start + 100);
    throw new Error(`CJK leaked in textContent (${context}): "${snippet}"`);
  }

  for (const attr of ['placeholder', 'title', 'aria-label'] as const) {
    const elements = Array.from(container.querySelectorAll(`[${attr}]`));
    for (const el of elements) {
      const value = el.getAttribute(attr) ?? '';
      const match = CJK_RE.exec(value);
      if (match) {
        throw new Error(`CJK leaked in [${attr}] (${context}): "${value}"`);
      }
    }
  }
}

async function clickInnerTabsAndAssertClean(
  container: HTMLElement,
  tabName: string,
): Promise<void> {
  const panel = container.querySelector<HTMLElement>('section[role="tabpanel"]') ?? container;
  assertNoCjkInDom(container, `${tabName} (initial)`);

  const innerTabs = Array.from(
    panel.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  );
  for (const innerTab of innerTabs) {
    const label = innerTab.textContent?.trim() || 'inner-tab';
    await act(async () => {
      innerTab.click();
    });
    assertNoCjkInDom(container, `${tabName} -> ${label}`);
  }
}

afterEach(() => {
  window.localStorage.clear();
  resetGenerationSettingsStoreForTests();
  resetSecureStorageForTests();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('SettingsModal & VisionModelSettings English sweep', () => {
  it('renders zero CJK across Settings media, vision, asset, and free-channel tabs under en-US', async () => {
    useStore.setState({
      locale: 'en-US',
      workflow: defaultBlueprint('wf'),
      composer: defaultComposer,
      activeWorkspaceId: null,
      activeSessionId: null,
      workspaces: [],
      gameExpertSettings: DEFAULT_GAME_EXPERT_SETTINGS,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    const targetTabKeys = [
      'settings.tabs.models',
      'settings.tabs.imageGeneration',
      'settings.tabs.musicGeneration',
      'settings.tabs.videoGeneration',
      'settings.tabs.visionModel',
      'settings.tabs.animationGeneration',
      'settings.tabs.worldModelGeneration',
      'settings.tabs.speechGeneration',
      'settings.tabs.threeDGeneration',
      'settings.tabs.meshLibrary',
      'settings.tabs.spriteGeneration',
      'settings.tabs.uiDesign',
      'settings.tabs.rigging',
      'settings.tabs.capturePerf',
    ] as const;

    try {
      await act(async () => {
        root.render(<SettingsModal onClose={vi.fn()} />);
      });

      const navButtons = Array.from(
        container.querySelectorAll<HTMLButtonElement>('nav [role="tab"]'),
      );

      for (const tabKey of targetTabKeys) {
        const expectedLabel = t('en-US', tabKey);
        const button = navButtons.find(
          (item) => item.textContent?.trim() === expectedLabel,
        );
        expect(button, `Missing settings tab: ${expectedLabel}`).toBeInstanceOf(
          HTMLButtonElement,
        );
        await act(async () => {
          button!.click();
        });
        await clickInnerTabsAndAssertClean(container, expectedLabel);
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('renders zero CJK in VisionModelSettings including custom VLM dialog under en-US', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      await act(async () => {
        root.render(<VisionModelSettings locale="en-US" />);
      });
      await clickInnerTabsAndAssertClean(container, 'VisionModelSettings');

      const addBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.trim() === t('en-US', 'settings.visionModel.add'));
      expect(addBtn).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        addBtn!.click();
      });
      assertNoCjkInDom(container, 'VisionModelSettings -> Custom Dialog');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('renders zero CJK in GameExpertSettingsPanel cards and editor modal under en-US', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <GameExpertSettingsPanel
            locale="en-US"
            settings={DEFAULT_GAME_EXPERT_SETTINGS}
            setSettings={vi.fn()}
          />,
        );
      });
      assertNoCjkInDom(container, 'GameExpertSettingsPanel');

      const editBtn = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${t('en-US', 'settings.gameExperts.edit')}"]`,
      );
      expect(editBtn).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        editBtn!.click();
      });
      const editor = container.querySelector<HTMLElement>('[data-game-expert-editor="true"]');
      expect(editor).toBeInstanceOf(HTMLElement);
      const inputs = Array.from(editor!.querySelectorAll<HTMLInputElement>('input'));
      const textareas = Array.from(editor!.querySelectorAll<HTMLTextAreaElement>('textarea'));
      // Summary (4th input) and Role (1st textarea) must be localized with 0 CJK.
      expect(inputs[3]?.value).toBe('Architecture, risk, cross-system trade-offs');
      expect(inputs[3]?.value).not.toMatch(CJK_RE);
      expect(textareas[0]?.value).toContain('Turn gameplay goals into a stable architecture');
      expect(textareas[0]?.value).not.toMatch(CJK_RE);

      // New expert editor modal has zero CJK anywhere in the DOM.
      const cancelBtn = Array.from(
        editor!.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.trim() === t('en-US', 'common.cancel'));
      await act(async () => {
        cancelBtn?.click();
      });
      const newBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.trim().includes(t('en-US', 'settings.gameExperts.newExpert')));
      expect(newBtn).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        newBtn!.click();
      });
      assertNoCjkInDom(container, 'GameExpertSettingsPanel -> New Expert Modal');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
