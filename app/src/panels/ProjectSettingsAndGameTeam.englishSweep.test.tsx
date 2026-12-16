import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CapabilityTranslateDialog from '@/components/CapabilityTranslateDialog';
import {
  buildTranslationPlan,
  capabilityAgentDisplayLabel,
  capabilityAgentDisplayReason,
  capabilityTranslateAgentLabel,
  CROSS_AGENT_AGENT_ID,
} from '@/lib/capabilityTranslate';
import {
  GAME_ASSET_CAPABILITIES,
  gameAssetCapabilityDisplayLabel,
} from '@/lib/gameAssetCapabilities';
import { DEFAULT_GAME_EXPERT_SETTINGS } from '@/lib/gameExperts';
import {
  buildGameOrgTree,
  flattenGameOrgNodes,
  localizedGameOrgRoleProfile,
  localizedGameOrgSkillProtocol,
} from '@/lib/gameOrg';
import {
  PRODUCER_PIPELINES,
  localizedGameProducerPipelineLabel,
  localizedGameProducerPipelineSummary,
  localizedGameProducerStageLabel,
} from '@/lib/gameProducer';
import {
  GAME_SKILLS,
  localizedGameSkillSummary,
} from '@/lib/gameSkillRegistry';
import {
  GAME_TEMPLATE_PROFILES,
  formatGameTemplateCatalogForPrompt,
  localizedGameTemplateDisplay,
} from '@/lib/gameTemplateProfiles';
import {
  LSP_CATALOG,
  lspInstallCommandDisplayLabel,
  lspServerDisplayDescription,
  lspServerDisplayInstall,
} from '@/lib/lspCatalog';
import {
  MCP_CATALOG,
  mcpCategoryLabel,
  mcpEnvVarDisplayLabel,
  mcpServerDisplayDescription,
  mcpServerDisplayInstall,
  mcpServerDisplayTitle,
} from '@/lib/mcpCatalog';
import {
  loadPluginStoreCatalog,
  localizedPluginStoreItem,
  pluginStoreSourceDisplayName,
} from '@/lib/pluginStore';
import { t } from '@/lib/i18n';
import {
  scanProjectEnvironment,
  tauriAvailable,
  type ProjectEnvironmentScan,
} from '@/lib/tauri';
import type { WorkspaceSummary } from '@/store/history/types';
import { useStore } from '@/store/useStore';
import GameTeamPanel from './GameTeamPanel';
import { PluginStorePanel } from './PluginStorePanel';
import ProjectSettingsModal from './ProjectSettingsModal';

vi.mock('@/lib/tauri', async () => {
  const actual = await vi.importActual<typeof import('@/lib/tauri')>(
    '@/lib/tauri',
  );
  return {
    ...actual,
    blueprintModeStatus: vi.fn(async () => ({
      ok: true,
      sourceUrl: 'https://github.com/wellingfeng/ue-blueprint-mode',
      targetDir: 'E:\\Game\\Plugins\\BlueprintMode',
      exists: false,
      installed: false,
      upluginPath: null,
      versionName: null,
      notes: [],
      warnings: [],
      error: null,
    })),
    installSkillFromText: vi.fn(),
    installSkillFromUrl: vi.fn(),
    installSkillFromZipUrl: vi.fn(),
    listWorkspaceDirectory: vi.fn(async () => ({
      rootPath: 'E:\\Game',
      relativePath: '',
      entries: [],
      truncated: false,
      totalEntries: 0,
    })),
    openExternal: vi.fn(),
    openLocalPath: vi.fn(),
    probeProjectLspServer: vi.fn(),
    probeProjectMcpServer: vi.fn(),
    refreshSlashCatalog: vi.fn(async () => []),
    scanProjectEnvironment: vi.fn(),
    skillInstallTargets: vi.fn(async () => []),
    slashCatalog: vi.fn(async () => []),
    tauriAvailable: vi.fn(() => false),
    translateCapability: vi.fn(async () => ({ results: [] })),
    ueMcpEnsureBinary: vi.fn(),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

(globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver =
  ResizeObserverStub as typeof ResizeObserver;

const CJK_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;

function assertNoCjkInDom(container: HTMLElement, context: string): void {
  const text = container.textContent ?? '';
  const textMatch = CJK_RE.exec(text);
  if (textMatch) {
    const start = Math.max(0, textMatch.index - 40);
    throw new Error(
      `CJK leaked in textContent (${context}): "${text.slice(start, start + 100)}"`,
    );
  }

  for (const attr of ['placeholder', 'title', 'aria-label'] as const) {
    for (const el of Array.from(container.querySelectorAll(`[${attr}]`))) {
      const value = el.getAttribute(attr) ?? '';
      if (CJK_RE.test(value)) {
        throw new Error(`CJK leaked in [${attr}] (${context}): "${value}"`);
      }
    }
  }

  for (const input of Array.from(
    container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input, textarea',
    ),
  )) {
    if (CJK_RE.test(input.value)) {
      throw new Error(`CJK leaked in form value (${context}): "${input.value}"`);
    }
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const TEST_WORKSPACE: WorkspaceSummary = {
  id: 'w_sweep_game',
  path: 'E:\\Games\\SweepProject',
  name: 'SweepProject',
  updatedAt: 1,
  sessionCount: 0,
};

function unrealScan(): ProjectEnvironmentScan {
  return {
    rootPath: TEST_WORKSPACE.path,
    scannedAtMs: 1,
    engine: {
      engine: 'unreal',
      label: 'Unreal Engine',
      confidence: 0.95,
      markers: ['Game.uproject'],
    },
    skillRoots: [
      {
        id: 'codex',
        label: 'Codex 项目 Skill',
        path: 'E:\\Games\\SweepProject\\.codex\\skills',
        exists: false,
        skillCount: 0,
        skills: [],
      },
    ],
    suggestedMcpServers: [],
  };
}

afterEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Slice 2 catalog display helpers & English sweep', () => {
  it('localizes all MCP, LSP, capability-translate, and Game Team catalogs under en-US while preserving zh-CN', async () => {
    for (const server of MCP_CATALOG) {
      expect(mcpServerDisplayTitle(server, 'en-US')).not.toMatch(CJK_RE);
      expect(mcpServerDisplayDescription(server, 'en-US')).not.toMatch(CJK_RE);
      expect(mcpServerDisplayInstall(server, 'en-US')).not.toMatch(CJK_RE);
      expect(mcpCategoryLabel(server.category, 'en-US')).not.toMatch(CJK_RE);
      for (const spec of server.requiredEnv ?? []) {
        expect(mcpEnvVarDisplayLabel(spec, 'en-US')).not.toMatch(CJK_RE);
      }
      expect(mcpServerDisplayDescription(server, 'zh-CN')).toBe(
        server.description,
      );
    }

    // Dynamic MCP Registry and LobeHub fallbacks
    expect(
      mcpServerDisplayInstall(
        { id: 'registry:test', install: '远程 MCP（streamable-http）：https://example.com' },
        'en-US',
      ),
    ).toBe('Remote MCP (streamable-http): https://example.com');
    expect(
      mcpServerDisplayInstall(
        { id: 'registry:test', install: 'MCP Registry npm：npx -y @org/pkg' },
        'en-US',
      ),
    ).toBe('MCP Registry npm: npx -y @org/pkg');
    expect(
      mcpServerDisplayInstall(
        { id: 'registry:test', install: 'MCP Registry 条目；请查看来源获取连接方式。' },
        'en-US',
      ),
    ).not.toMatch(CJK_RE);
    expect(
      mcpServerDisplayInstall(
        { id: 'lobehub:test', install: 'LobeHub MCP 市场条目；请查看来源获取安装或连接配置。' },
        'en-US',
      ),
    ).not.toMatch(CJK_RE);

    for (const server of LSP_CATALOG) {
      expect(lspServerDisplayDescription(server, 'en-US')).not.toMatch(CJK_RE);
      expect(lspServerDisplayInstall(server, 'en-US')).not.toMatch(CJK_RE);
      for (const cmd of server.installCommands ?? []) {
        expect(lspInstallCommandDisplayLabel(cmd, 'en-US')).not.toMatch(CJK_RE);
      }
      expect(lspServerDisplayDescription(server, 'zh-CN')).toBe(
        server.description,
      );
    }

    expect(capabilityTranslateAgentLabel(CROSS_AGENT_AGENT_ID)).toBe(
      'Agents (跨 agent 标准)',
    );
    expect(capabilityAgentDisplayLabel(CROSS_AGENT_AGENT_ID, 'en-US')).toBe(
      'Agents (Cross-Agent Standard)',
    );
    for (const kind of ['skill', 'mcp', 'lsp'] as const) {
      for (const agent of buildTranslationPlan(kind).agents) {
        expect(capabilityAgentDisplayLabel(agent, 'en-US')).not.toMatch(CJK_RE);
        if (agent.reason) {
          expect(capabilityAgentDisplayReason(agent, 'en-US')).not.toMatch(CJK_RE);
          expect(capabilityAgentDisplayReason(agent, 'zh-CN')).toBe(agent.reason);
        }
      }
    }

    for (const cap of GAME_ASSET_CAPABILITIES) {
      expect(gameAssetCapabilityDisplayLabel(cap, 'en-US')).not.toMatch(CJK_RE);
      expect(gameAssetCapabilityDisplayLabel(cap, 'zh-CN')).toBe(cap.label);
    }

    for (const pipeline of PRODUCER_PIPELINES) {
      expect(localizedGameProducerPipelineLabel(pipeline, 'en-US')).not.toMatch(CJK_RE);
      expect(localizedGameProducerPipelineSummary(pipeline, 'en-US')).not.toMatch(CJK_RE);
      for (const stage of pipeline.stages) {
        expect(localizedGameProducerStageLabel(stage, 'en-US')).not.toMatch(CJK_RE);
        expect(localizedGameProducerStageLabel(stage, 'zh-CN')).toBe(stage.label);
      }
    }

    for (const skill of GAME_SKILLS) {
      const summary = localizedGameSkillSummary(skill, 'en-US');
      expect(summary.label).not.toMatch(CJK_RE);
      expect(summary.detail).not.toMatch(CJK_RE);
    }

    for (const profile of GAME_TEMPLATE_PROFILES) {
      const display = localizedGameTemplateDisplay(profile, 'en-US');
      expect(display.label).toBe(profile.labelEn);
      expect(display.coreLoop).not.toMatch(CJK_RE);
      for (const item of [
        ...display.requiredGdd,
        ...display.coreSystems,
        ...display.browserAcceptance,
        ...display.engineAcceptance,
        ...display.limits,
      ]) {
        expect(item).not.toMatch(CJK_RE);
      }
    }
    expect(formatGameTemplateCatalogForPrompt('en-US')).not.toMatch(CJK_RE);

    const treeEn = buildGameOrgTree(
      { ...DEFAULT_GAME_EXPERT_SETTINGS, enabled: true },
      'en-US',
    );
    for (const node of flattenGameOrgNodes(treeEn)) {
      expect(node.label).not.toMatch(CJK_RE);
      expect(node.summary).not.toMatch(CJK_RE);
      const profile = localizedGameOrgRoleProfile(node, 'en-US');
      expect(profile.position).not.toMatch(CJK_RE);
      for (const line of [
        ...profile.responsibilities,
        ...profile.scenarios,
        ...profile.deliverables,
        ...profile.collaborators,
      ]) {
        expect(line).not.toMatch(CJK_RE);
      }
      for (const skill of node.skills) {
        expect(skill.label).not.toMatch(CJK_RE);
        expect(skill.summary).not.toMatch(CJK_RE);
        const protocol = localizedGameOrgSkillProtocol(node.id, skill, 'en-US');
        expect(protocol.triggerConditions).not.toMatch(CJK_RE);
        expect(protocol.inputs).not.toMatch(CJK_RE);
        expect(protocol.toolsAndResources).not.toMatch(CJK_RE);
        expect(protocol.outputs).not.toMatch(CJK_RE);
        expect(protocol.acceptanceCriteria).not.toMatch(CJK_RE);
        for (const step of protocol.executionSteps) {
          expect(step).not.toMatch(CJK_RE);
        }
      }
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    const storeCatalog = await loadPluginStoreCatalog();
    for (const item of storeCatalog.items) {
      const localized = localizedPluginStoreItem(item, 'en-US');
      expect(localized.title).not.toMatch(CJK_RE);
      expect(localized.description).not.toMatch(CJK_RE);
      expect(localized.sourceName).not.toMatch(CJK_RE);
      expect(localized.category ?? '').not.toMatch(CJK_RE);
    }
    expect(pluginStoreSourceDisplayName('游戏 Skill 推荐: Unity-Skills', 'en-US')).toBe(
      'Game Skill Recommendations: Unity-Skills',
    );
  });

  it('renders zero CJK across ProjectSettingsModal tabs including MCP, LSP, Skills, and Blueprint under en-US', async () => {
    vi.mocked(tauriAvailable).mockReturnValue(false);
    vi.mocked(scanProjectEnvironment).mockResolvedValue(unrealScan());
    useStore.setState({
      locale: 'en-US',
      gameExpertSettings: DEFAULT_GAME_EXPERT_SETTINGS,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      await act(async () => {
        root.render(<ProjectSettingsModal workspace={TEST_WORKSPACE} onClose={vi.fn()} />);
      });
      await settle();
      assertNoCjkInDom(container, 'ProjectSettingsModal initial');

      const navTabs = Array.from(
        container.querySelectorAll<HTMLButtonElement>('nav [role="tab"]'),
      );
      for (const tab of navTabs) {
        const label = tab.textContent?.trim() || 'tab';
        await act(async () => {
          tab.click();
        });
        await settle();
        assertNoCjkInDom(container, `ProjectSettingsModal -> ${label}`);
      }

      for (const embedTab of ['mcp', 'lsp', 'skills'] as const) {
        await act(async () => {
          root.render(
            <ProjectSettingsModal
              workspace={TEST_WORKSPACE}
              embedTab={embedTab}
              onClose={vi.fn()}
            />,
          );
        });
        await settle();
        assertNoCjkInDom(container, `ProjectSettingsModal embed:${embedTab} (installed)`);

        if (embedTab === 'mcp' || embedTab === 'lsp') {
          const registryBtn = Array.from(
            container.querySelectorAll<HTMLButtonElement>('button'),
          ).find((b) => b.textContent?.includes('Registry'));
          expect(registryBtn).toBeInstanceOf(HTMLButtonElement);
          await act(async () => {
            registryBtn!.click();
          });
          await settle();
          assertNoCjkInDom(container, `ProjectSettingsModal embed:${embedTab} (registry)`);
          if (embedTab === 'lsp') {
            expect(container.textContent).toContain('Not probed');
            expect(container.textContent).toContain('Probe');
          }
        }
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('renders zero CJK in PluginStorePanel and CapabilityTranslateDialog under en-US', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    vi.mocked(tauriAvailable).mockReturnValue(true);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <PluginStorePanel
            locale="en-US"
            projectRoot={TEST_WORKSPACE.path}
          />,
        );
      });
      await settle();
      assertNoCjkInDom(container, 'PluginStorePanel');
      expect(container.textContent).toContain('Built-in Curated');
      expect(container.textContent).toContain(t('en-US', 'settings.pluginStoreTitle'));

      for (const kind of ['skill', 'mcp', 'lsp'] as const) {
        await act(async () => {
          root.render(
            <CapabilityTranslateDialog
              kind={kind}
              title={kind === 'skill' ? 'demo-skill' : null}
              projectRoot={TEST_WORKSPACE.path}
              locale="en-US"
              onClose={vi.fn()}
              buildRequest={(targets, overwrite) => ({
                kind,
                targets,
                overwrite,
                projectRoot: TEST_WORKSPACE.path,
              })}
            />,
          );
        });
        await settle();
        assertNoCjkInDom(container, `CapabilityTranslateDialog (${kind})`);
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('renders zero CJK in GameTeamPanel details, org chart, and editors under en-US', async () => {
    useStore.setState({
      locale: 'en-US',
      composerDraft: '',
      composerDrafts: {},
      gameExpertSettings: {
        ...DEFAULT_GAME_EXPERT_SETTINGS,
        enabled: true,
      },
    });
    window.localStorage.setItem(
      'ultragamestudio.gameTeam.selectedNode.v1',
      'technical-director',
    );

    const container = document.createElement('div');
    container.style.height = '760px';
    container.style.width = '440px';
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      await act(async () => {
        root.render(<GameTeamPanel />);
      });
      assertNoCjkInDom(container, 'GameTeamPanel (technical-director details)');

      // Open Role Editor
      const editRoleBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.getAttribute('aria-label') === 'Edit role' || b.textContent?.includes('Edit role'));
      expect(editRoleBtn).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        editRoleBtn!.click();
      });
      assertNoCjkInDom(container, 'GameTeamPanel (NodeEditor)');

      const cancelEditBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent?.trim() === 'Cancel');
      await act(async () => {
        cancelEditBtn?.click();
      });

      // Open Skill Editor on Strict UE Architecture Review
      const editUeSkillBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Edit Strict UE Architecture Review"]',
      );
      expect(editUeSkillBtn).toBeInstanceOf(HTMLButtonElement);
      await act(async () => {
        editUeSkillBtn!.click();
      });
      assertNoCjkInDom(container, 'GameTeamPanel (SkillEditor ue-architecture-review)');

      await act(async () => {
        root.render(<GameTeamPanel mode="organization" />);
      });
      assertNoCjkInDom(container, 'GameTeamPanel (organization chart)');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
