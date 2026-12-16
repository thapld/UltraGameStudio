import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactFlowProvider } from '@xyflow/react';
import ConsensusNode from '@/canvas/nodes/ConsensusNode';
import HtmlPreviewPane from '@/components/ai/HtmlPreviewPane';
import OfficePreviewPane from '@/components/ai/OfficePreviewPane';
import { createImagePreviewRef } from '@/components/ai/lib/imagePreview';
import { withPreviewInteractions } from '@/components/ai/lib/previewZoom';
import {
  closeDanglingToolPatches,
  encodeToolPatch,
  extractToolSentinels,
  finalizeToolSentinelsForPersistence,
  TOOL_OPEN,
} from '@/components/ai/lib/toolEvent';
import { autoConfigureProjectRun } from '@/components/projectRunSetup';
import ProviderUsage from '@/components/ProviderUsage';
import { browserSource, currentSource, fileSource, sessionSource } from '@/components/temporaryChat/context';
import { regenerateAsset } from '@/lib/assetReuse';
import { saveAssetCopy } from '@/lib/assetCopy';
import { validateComfyGraph } from '@/lib/comfyui';
import { saveLocale } from '@/lib/composerStorage';
import { DEFAULT_IMAGE_GENERATION_SETTINGS, saveImageGenerationSettings } from '@/lib/imageGeneration';
import { runMessagePlatformTurn } from '@/lib/messagePlatformTurns';
import { defaultPlatformConfig } from '@/lib/messagePlatforms';
import { openDetachedPreviewWindow } from '@/lib/previewWindow';
import { providerUsage } from '@/lib/providerUsage';
import { translatePublicText } from '@/lib/publicTranslation';
import { saveRemoteRunnerConnection, saveRemoteWorkspace, listRemoteWorkspaceDirectory } from '@/lib/remoteWorkspace';
import { checkRemoteWorkspaceConnection } from '@/lib/remoteWorkspaceStatus';
import { resolveHandoffSelection } from '@/lib/sessionHandoffModel';
import { sessionCompletionNotificationText } from '@/lib/sessionNotification';
import { reconcileInterruptedSkillReview } from '@/lib/skillLearningRecovery';
import { guardSlashCommandChannel, type SlashGuardChannel } from '@/lib/slashCommandGuards';
import { engineRevealAsset, migrateLegacyBrandStorage } from '@/lib/tauri';
import { fileMentionErrorMessage } from '@/panels/aidock/fileMentions';
import { serializeConversation } from '@/panels/aidock/search';
import { expandSlashRequest } from '@/panels/aidock/slashSuggestions';
import {
  dispatchNode,
  failureTitle,
  formatFailureLine,
  parseRunFailure,
  runAgentWithInteraction,
  runComposite,
  type RunCallbacks,
  type RunContext,
  type RunGateway,
} from '@/runtime';
import { DATA, EXEC, type IRGraph } from '@/core/ir';
import { useStore } from '@/store/useStore';
import { CLOUD_PROJECTS_ENABLED } from '@/lib/cloudProjects';
import { installQuitFlushHandler, resetQuitFlushForTests } from '@/lib/quitFlush';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options?: { runScripts?: 'dangerously'; url?: string }) => {
    window: Window & typeof globalThis;
  };
};

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  completeGatewayText: vi.fn(),
  resolveCliGatewayRoute: vi.fn(),
  resolveDirectGatewayRoute: vi.fn(),
  previewLocalFile: vi.fn(),
  previewOfficeDocument: vi.fn(),
  fetchProviderUsage: vi.fn(),
  confirmDialog: vi.fn(),
  listenEvent: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock('@tauri-apps/api/event', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/event')>()),
  listen: mocks.listenEvent,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  confirm: mocks.confirmDialog,
}));

vi.mock('@/lib/modelGateway/modelGateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/modelGateway/modelGateway')>();
  return {
    ...actual,
    completeGatewayText: mocks.completeGatewayText,
    resolveCliGatewayRoute: mocks.resolveCliGatewayRoute,
    resolveDirectGatewayRoute: mocks.resolveDirectGatewayRoute,
  };
});

vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    tauriAvailable: () => false,
    isTauri: () => false,
    previewLocalFile: mocks.previewLocalFile,
    previewOfficeDocument: mocks.previewOfficeDocument,
    fetchProviderUsage: mocks.fetchProviderUsage,
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;

function assertNoCjk(text: string | null | undefined, label: string): void {
  expect(text ?? '', `${label} leaked CJK: ${text}`).not.toMatch(CJK_RE);
}

function makeFakeGateway(respond: (prompt: string) => Promise<string>): RunGateway {
  return {
    resolveDirectRoute: () => null,
    resolveCliRoute: async () => ({ adapter: 'claude-code', cliCommand: 'claude' }),
    completeText: async () => ({ text: '', adapter: 'claude-code' }),
    spawnCliAgent: (prompt) => respond(prompt),
    applyOverride: (s) => s,
    recordCall: () => {},
    timeoutPolicy: () => ({ timeoutSeconds: 600, idleTimeoutSeconds: 180 }),
    effectiveConcurrency: (n) => n,
    effectiveConsensusSamples: (n) => n,
    nodeGatewayOverride: () => undefined,
    modelClassFromModelId: () => 'sonnet',
  };
}

function makeFakeCallbacks(logs: string[], streams: string[]): RunCallbacks {
  return {
    onNodeStart: () => {},
    onNodeSuccess: () => {},
    onNodeFailure: () => {},
    onLog: (line) => logs.push(line),
    beginStream: (head) => {
      streams.push(head);
      return {
        append: () => {},
        finalize: (body) => streams.push(body),
        fail: (errLine) => streams.push(errLine),
      };
    },
    isCancelled: () => false,
    promptInteraction: async () => ({ kind: 'confirm', confirmed: true }),
  };
}

let mountHost: HTMLDivElement | null = null;
let mountRoot: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  saveLocale('en-US');
  providerUsage.resetForTests();
  vi.clearAllMocks();
  mocks.invoke.mockReset();
  mocks.fetchProviderUsage.mockReset();
  mocks.fetchProviderUsage.mockResolvedValue([]);
  useStore.setState({
    locale: 'en-US',
    activeSessionId: null,
    sessions: [],
    messages: [],
    historyReady: false,
  });
});

afterEach(async () => {
  if (mountRoot) {
    await act(async () => mountRoot!.unmount());
    mountRoot = null;
  }
  if (mountHost) {
    mountHost.remove();
    mountHost = null;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Slice 3 English sweep (en-US default, 0 CJK)', () => {
  it('Quick Chat context emits pure English under en-US', async () => {
    mocks.previewLocalFile.mockResolvedValue({ path: 'E:/doc.txt', kind: 'text', text: 'hello', truncated: true });
    const fileRes = await fileSource({ path: 'doc.txt', basename: 'doc.txt' }, 'E:/').load();
    assertNoCjk(fileRes?.text, 'fileSource.text');
    expect(fileRes?.note).toBe('File preview truncated');

    mocks.previewLocalFile.mockResolvedValue({ path: 'E:/bin.dat', kind: 'binary' });
    await expect(fileSource({ path: 'bin.dat', basename: 'bin.dat' }).load()).rejects.toThrow(
      'This file type is not supported for context references',
    );

    const browser = browserSource('https://example.test');
    expect(browser.label).toBe('Current webpage');
    mocks.invoke.mockResolvedValue({ url: 'https://example.test', title: 'Example', text: '   ' });
    await expect(browser.load()).rejects.toThrow('No readable content found on this webpage');

    expect((await currentSource())?.label).toBe('Quick Chat');

    useStore.setState({
      activeSessionId: 's-en',
      sessions: [{ id: 's-en', title: 'Debug session' }] as never,
      messages: [
        { id: '1', role: 'user', text: 'A'.repeat(60050), createdAt: 1 } as never,
        { id: '2', role: 'assistant', text: 'Done', createdAt: 2 } as never,
      ],
    });
    const sess = sessionSource('s-en', 'E:/Proj');
    expect(sess.label).toBe('Current session');
    const loaded = await sess.load();
    assertNoCjk(loaded?.text, 'sessionSource.text');
    assertNoCjk(loaded?.note, 'sessionSource.note');
    expect(loaded?.note).toContain('60,000');

    useStore.setState({ activeSessionId: 's-other' });
    await expect(sess.load()).rejects.toThrow('Session changed; please reopen Quick Chat');
  });

  it('Preview zoom, HtmlPreviewPane, OfficePreviewPane, and imagePreview emit 0 CJK in en-US', async () => {
    const dom = new JSDOM(
      withPreviewInteractions('<html><head></head><body><img src="data:image/png;base64,AA=="></body></html>'),
      { runScripts: 'dangerously' },
    );
    let shadow: ShadowRoot | undefined;
    const origAttach = dom.window.Element.prototype.attachShadow;
    dom.window.Element.prototype.attachShadow = function (opts) {
      shadow = origAttach.call(this, opts);
      return shadow;
    };
    const img = dom.window.document.querySelector('img')!;
    Object.defineProperty(img, 'currentSrc', { value: img.src });
    img.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assertNoCjk(shadow?.innerHTML, 'previewZoom lightbox');
    expect(shadow?.querySelector('button')?.getAttribute('aria-label')).toBe('Close image viewer');
    dom.window.close();

    expect(createImagePreviewRef('data:image/png;base64,AA==').basename).toBe('Embedded image');
    expect(createImagePreviewRef('not a valid url').basename).toBe('Image preview');
    expect(createImagePreviewRef('data:image/png;base64,AA==', undefined, 'zh-CN').basename).toBe('嵌入图片');

    mountHost = document.createElement('div');
    document.body.append(mountHost);
    mountRoot = createRoot(mountHost);

    await act(async () => {
      mountRoot!.render(
        <HtmlPreviewPane
          file={{
            path: 'E:/index.html',
            fileName: 'index.html',
            kind: 'text',
            mime: 'text/html',
            text: '<p>Preview body</p>',
            truncated: false,
            sizeBytes: 19,
          }}
        />,
      );
    });
    assertNoCjk(mountHost.textContent, 'HtmlPreviewPane text');
    for (const el of Array.from(mountHost.querySelectorAll('[aria-label],[title]'))) {
      assertNoCjk(el.getAttribute('aria-label'), 'HtmlPreviewPane aria-label');
      assertNoCjk(el.getAttribute('title'), 'HtmlPreviewPane title');
    }

    mocks.previewOfficeDocument.mockResolvedValueOnce({
      kind: 'xlsx',
      pages: [{ index: 1, html: '<p>Sheet 1</p>' }],
      pageCount: 1,
      truncated: false,
    });
    await act(async () => {
      mountRoot!.render(
        <OfficePreviewPane
          path="E:/sheet.xlsx"
          mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          fileName="sheet.xlsx"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    assertNoCjk(mountHost.textContent, 'OfficePreviewPane text');
    for (const el of Array.from(mountHost.querySelectorAll('[aria-label],[title]'))) {
      assertNoCjk(el.getAttribute('aria-label'), 'OfficePreviewPane aria-label');
      assertNoCjk(el.getAttribute('title'), 'OfficePreviewPane title');
    }
  });

  it('toolEvent closers localize to English under en-US while keeping zh-CN', () => {
    const running = encodeToolPatch({ id: 't1', name: 'Bash', status: 'running' });
    const enClosed = extractToolSentinels(closeDanglingToolPatches(running, 'en-US')).patches;
    expect(enClosed[1].result).toContain('This turn ended without receiving a completion event');
    assertNoCjk(enClosed[1].result, 'closeDanglingToolPatches en-US');

    const unclosed = `${TOOL_OPEN}{"id":"t2","name":"Bash","status":"running"`;
    const enFinal = extractToolSentinels(finalizeToolSentinelsForPersistence(unclosed, 'en-US')).patches;
    assertNoCjk(enFinal.at(-1)?.result, 'finalizeToolSentinelsForPersistence en-US');

    const zhClosed = extractToolSentinels(closeDanglingToolPatches(running, 'zh-CN')).patches;
    expect(zhClosed[1].result).toContain('本轮已结束');
  });

  it('projectRunSetup emits pure English prompt and error messages in en-US', async () => {
    mocks.resolveDirectGatewayRoute.mockReturnValue(null);
    mocks.resolveCliGatewayRoute.mockRejectedValueOnce(new Error('missing'));
    await expect(
      autoConfigureProjectRun('E:/Game', { adapter: 'claude-code', modelClass: 'sonnet' }, new AbortController().signal),
    ).rejects.toThrow('Configure a coding AI in Settings first.');

    mocks.resolveCliGatewayRoute.mockResolvedValue({ adapter: 'claude-code', cliCommand: 'claude' });
    mocks.invoke.mockResolvedValueOnce({
      engine: 'unity',
      project: 'Game',
      launchError: '',
      profiles: ['Dev'],
      editors: ['Unity.exe'],
      adapters: [],
    });
    mocks.completeGatewayText.mockResolvedValueOnce('not-json');
    await expect(
      autoConfigureProjectRun('E:/Game', { adapter: 'claude-code', modelClass: 'sonnet' }, new AbortController().signal),
    ).rejects.toThrow('Coding AI did not return a readable debug configuration.');
    const systemPrompt = mocks.completeGatewayText.mock.calls[0]?.[0]?.system as string;
    assertNoCjk(systemPrompt, 'projectRunSetup system prompt');
  });

  it('ConsensusNode renders English labels in en-US and Chinese labels in zh-CN', async () => {
    mountHost = document.createElement('div');
    document.body.append(mountHost);
    mountRoot = createRoot(mountHost);

    await act(async () => {
      mountRoot!.render(
        <ReactFlowProvider>
          <ConsensusNode
            id="c1"
            type="consensus"
            selected={false}
            dragging={false}
            zIndex={0}
            selectable={false}
            deletable={false}
            draggable={false}
            isConnectable={false}
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            data={{
              nodeId: 'c1',
              nodeType: 'consensus',
              label: 'Gate',
              locale: 'en-US',
              params: { strategy: 'self-consistency', samples: 3, quorum: 2 },
            }}
          />
        </ReactFlowProvider>,
      );
    });
    expect(mountHost.textContent).toContain('Self-consistency · 2 of 3');
    expect(mountHost.textContent).toContain('×3 self-consistency');
    assertNoCjk(mountHost.textContent, 'ConsensusNode en-US');

    await act(async () => {
      mountRoot!.render(
        <ReactFlowProvider>
          <ConsensusNode
            id="c1"
            type="consensus"
            selected={false}
            dragging={false}
            zIndex={0}
            selectable={false}
            deletable={false}
            draggable={false}
            isConnectable={false}
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            data={{
              nodeId: 'c1',
              nodeType: 'consensus',
              label: 'Gate',
              locale: 'zh-CN',
              params: { strategy: 'adversarial', voters: ['A', 'B'], quorum: 1 },
            }}
          />
        </ReactFlowProvider>,
      );
    });
    expect(mountHost.textContent).toContain('对抗验证 · 2选1');
  });

  it('ProviderUsage maps Rust labels bidirectionally between en-US and zh-CN', async () => {
    vi.stubGlobal('isTauri', true);
    mocks.fetchProviderUsage.mockResolvedValue([
      {
        id: 'claude-code-account',
        title: 'Claude Code',
        subtitle: 'claude.ai 订阅账号',
        status: 'ok',
        error: null,
        groups: [
          {
            name: 'Claude 订阅额度',
            description: '',
            buckets: [{ name: 'MCP 限额', window: 'other', remainingFraction: 0.5, resetTime: null }],
          },
        ],
        balance: null,
        fetchedAt: 1,
      },
      {
        id: 'codex-account',
        title: 'Codex',
        subtitle: 'ChatGPT Account',
        status: 'ok',
        error: null,
        groups: [
          {
            name: 'Codex Quota (Plus)',
            description: '',
            buckets: [{ name: 'Usage limit', window: 'other', remainingFraction: 0.8, resetTime: null }],
          },
        ],
        balance: null,
        fetchedAt: 1,
      },
    ]);

    mountHost = document.createElement('div');
    document.body.append(mountHost);
    mountRoot = createRoot(mountHost);

    await act(async () => {
      mountRoot!.render(<ProviderUsage locale="en-US" />);
    });
    await act(async () => {
      mountHost!.querySelector('.ugs-provider-usage')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(mountHost.textContent).toContain('claude.ai Subscription');
    expect(mountHost.textContent).toContain('Claude Subscription Quota');
    expect(mountHost.textContent).toContain('MCP limit');
    assertNoCjk(mountHost.textContent, 'ProviderUsage en-US');

    await act(async () => {
      mountRoot!.render(<ProviderUsage locale="zh-CN" />);
    });
    expect(mountHost.textContent).toContain('ChatGPT 账号');
    expect(mountHost.textContent).toContain('Codex 额度（Plus）');
    expect(mountHost.textContent).toContain('用量限额');
  });

  it('AIDock helpers and slashCommandGuards emit English without CJK in en-US', () => {
    assertNoCjk(fileMentionErrorMessage(new Error('NO_BACKEND'), 'en-US'), 'fileMentionErrorMessage');
    const serialized = serializeConversation(
      [
        { id: '1', role: 'user', text: 'Hi', createdAt: 1 },
        { id: '2', role: 'assistant', text: 'Hello', createdAt: 2 },
      ],
      'en-US',
    );
    expect(serialized).toContain('## User');
    expect(serialized).toContain('## Assistant');
    assertNoCjk(serialized, 'serializeConversation');

    const expanded = expandSlashRequest(
      '/review check this',
      [{ id: 'cmd-review', kind: 'command', name: '/review', label: 'Review', detail: 'Review code', insertText: 'Review changes', searchText: 'review' }],
      'en-US',
    );
    expect(expanded).toContain('Request:\ncheck this');
    assertNoCjk(expanded, 'expandSlashRequest');

    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      preferredProviderId: 'siliconflow',
      providerKeys: {},
    });
    const channels: SlashGuardChannel[] = [
      'image', 'music', 'threeD', 'video', 'animation', 'speech', 'sprite', 'comfyui', 'ui', 'meshSearch',
    ];
    for (const channel of channels) {
      const res = guardSlashCommandChannel(channel, { meshLibrary: { enabledIds: [], customLibraries: [], apiKeys: {}, autoDownload: false, perLibraryLimit: 20 } }, 'en-US');
      if (!res.ok) {
        assertNoCjk(res.message, `slashCommandGuards(${channel})`);
      }
    }
    const imgGuard = guardSlashCommandChannel('image', {}, 'en-US');
    expect(imgGuard.message).toContain('SiliconFlow');
  });

  it('Runtime failure, gateway, composite, and node-dispatch emit 0 CJK under en-US', async () => {
    const samples = [
      'NO_BACKEND',
      'CLI "claude" 超时（30s）已终止',
      'CLI "claude" timed out after 30s and was terminated.',
      'CLI "codex" 空转超过 60s 未产生输出，已终止',
      'CLI "codex" idle for 60s without output and was terminated.',
      'CLI "claude" 未产生任何回复就退出（退出码 0）：empty',
      'CLI "claude" exited without producing any reply (exit code 0): empty',
      'CLI "claude" exited with code 2: bad arg',
      'Unable to start CLI "gemini": ENOENT',
      'Failed waiting for CLI "gemini": killed',
    ];
    for (const err of samples) {
      const parsed = parseRunFailure(err, 'en-US');
      assertNoCjk(parsed.message, `parseRunFailure(${err})`);
      assertNoCjk(failureTitle(parsed, 'en-US'), `failureTitle(${parsed.code})`);
      assertNoCjk(formatFailureLine('Step', parsed, 'en-US'), `formatFailureLine(${parsed.code})`);
    }

    const logs: string[] = [];
    const streams: string[] = [];
    const gw = makeFakeGateway(async () => 'Final answer');
    const context: RunContext = {
      selection: { adapter: 'claude-code', modelClass: 'sonnet' },
      locale: 'en-US',
      concurrency: 2,
      maxRetries: 0,
      consensusSamples: 2,
      gateway: gw,
    };

    const out = await runAgentWithInteraction({
      context,
      callbacks: makeFakeCallbacks(logs, streams),
      head: '[Step]\n',
      label: 'Step',
      basePrompt: 'Do work',
      selection: context.selection,
      cli: {},
    });
    expect(out).toBe('Final answer');
    for (const line of [...logs, ...streams]) assertNoCjk(line, 'runAgentWithInteraction');

    const failGw = makeFakeGateway(async () => {
      throw new Error('CLI "claude" exited with code 1: boom');
    });
    const compGraph: IRGraph = {
      version: 1,
      meta: { name: 'comp', adapter: 'claude-code' },
      nodes: [
        { id: 'c1', type: 'composite', label: 'Outer', params: { inputs: [], outputs: [] } },
        { id: 'a1', type: 'agent', parent: 'c1', label: 'Inner', params: { prompt: 'Run' } },
      ],
      edges: [{ id: 'e1', from: { node: 'c1', port: 'exec_out' }, to: { node: 'a1', port: 'exec_in' }, kind: EXEC }],
    };
    await expect(
      runComposite({ ...context, gateway: failGw }, makeFakeCallbacks(logs, streams), compGraph.nodes[0], compGraph, new Map()),
    ).rejects.toThrow(/Composite node "Outer" inner node "Inner" failed/);

    const parLogs: string[] = [];
    const parStreams: string[] = [];
    const parRes = await dispatchNode(
      context,
      makeFakeCallbacks(parLogs, parStreams),
      {
        id: 'p1',
        type: 'parallel',
        label: 'Par',
        params: { branches: [{ prompt: 'Task A' }, { prompt: 'Task B' }] },
      },
      { version: 1, meta: { name: 'g', adapter: 'claude-code' }, nodes: [], edges: [{ id: 'd', from: { node: 'x', port: 'data_out' }, to: { node: 'y', port: 'data_in' }, kind: DATA }] },
      new Map(),
    );
    assertNoCjk(parRes, 'dispatchNode parallel');
    for (const line of [...parLogs, ...parStreams]) assertNoCjk(line, 'dispatchNode logs/streams');
  });

  it('Store and Desktop UI helpers emit 0 CJK under en-US', async () => {
    const enFailure = parseRunFailure(
      'CLI "claude" exited without producing any reply (exit code 0): empty',
      'en-US',
    );
    expect(enFailure.code).toBe('exit');
    expect(enFailure.exitCode).toBe(0);
    assertNoCjk(enFailure.message, 'parseRunFailure en-US');

    saveImageGenerationSettings({
      ...DEFAULT_IMAGE_GENERATION_SETTINGS,
      enabled: true,
      preferredProviderId: 'siliconflow',
      providerKeys: { siliconflow: 'sf-key' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [{ url: 'https://img.example/a.png' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    useStore.getState().generateImagePrompt('/image a stylized castle');
    await vi.waitFor(() => {
      const assistant = useStore.getState().messages.find((m) => m.role === 'assistant');
      expect(assistant?.text).toContain('SiliconFlow');
    });
    const imgAssistant = useStore.getState().messages.find((m) => m.role === 'assistant');
    assertNoCjk(imgAssistant?.text, 'generationActions image header');

    resetQuitFlushForTests();
    mocks.listenEvent.mockResolvedValueOnce(() => {});
    mocks.confirmDialog.mockResolvedValueOnce(false);
    // Test quitFlush confirm dialog branch when a session is running in Tauri mode
    const tauriMod = await import('@/lib/tauri');
    vi.spyOn(tauriMod, 'isTauri').mockReturnValue(true);
    const regMod = await import('@/store/channelRegistry');
    vi.spyOn(regMod, 'activeRunChannels').mockReturnValue([{} as never]);
    await installQuitFlushHandler();
    const beforeQuit = mocks.listenEvent.mock.calls.find(([ev]) => ev === 'ugs:before-quit')?.[1] as
      | (() => void)
      | undefined;
    expect(beforeQuit).toBeTypeOf('function');
    beforeQuit?.();
    await vi.waitFor(() => {
      expect(mocks.confirmDialog).toHaveBeenCalled();
    });
    const [confirmMsg, confirmOpts] = mocks.confirmDialog.mock.calls[0] as [
      string,
      { title?: string; okLabel?: string; cancelLabel?: string },
    ];
    assertNoCjk(confirmMsg, 'quitFlush confirm message');
    assertNoCjk(confirmOpts?.title, 'quitFlush confirm title');
    expect(confirmOpts).toMatchObject({ title: 'Quit UltraGameStudio', okLabel: 'Quit', cancelLabel: 'Cancel' });
    resetQuitFlushForTests();

    const notif = sessionCompletionNotificationText({
      status: 'success',
      sessionTitle: 'Build',
      locale: 'en-US',
    });
    assertNoCjk(notif.title, 'sessionNotification title');
    assertNoCjk(notif.body, 'sessionNotification body');

    const migration = await migrateLegacyBrandStorage();
    assertNoCjk(migration.message, 'migrateLegacyBrandStorage');

    const reveal = await engineRevealAsset('E:/Game', 'E:/Game/a.uasset');
    assertNoCjk(reveal.message, 'engineRevealAsset');

    await expect(
      regenerateAsset(
        { id: 'a', kind: 'image', source: 'generated', status: 'success', origin: 'local', title: 't', startedAt: 1 },
        useStore.getState(),
        'en-US',
      ),
    ).rejects.toThrow('Original prompt, provider, or model was not recorded');

    await expect(
      saveAssetCopy(
        'E:/a.png',
        { choose: async () => 'E:/a.png', read: async () => ({ bytesBase64: '' }), write: async () => {} },
        'en-US',
      ),
    ).rejects.toThrow('Please choose a different destination file');

    await expect(
      openDetachedPreviewWindow({ payload: { kind: 'browser', url: 'https://example.test' } }, 'en-US'),
    ).rejects.toThrow('Detached preview windows are only supported in the desktop app');

    await expect(
      resolveHandoffSelection(
        { adapter: 'claude-code', modelClass: 'sonnet' },
        { selection: { adapter: 'claude-code', modelClass: 'sonnet' }, adapter: 'claude-code', modelClass: 'sonnet', transport: 'cli', mode: 'cli', label: 'x', source: 'global' },
        '',
        'E:/Game',
        'en-US',
      ),
    ).rejects.toThrow('Could not determine a usable handoff model');

    const recovered = reconcileInterruptedSkillReview(
      { status: 'queued', origin: { hostId: 'local', workspaceId: 'w', sessionId: 's', turnId: 't', runId: 'r' } },
      [],
      'en-US',
    );
    assertNoCjk(recovered.result?.lesson, 'skillLearningRecovery');

    const problems = validateComfyGraph(
      { '1': { class_type: 'MissingNode', inputs: {} } },
      { classTypes: [], schemas: {} },
      'en-US',
    );
    assertNoCjk(problems[0], 'validateComfyGraph');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    );
    await expect(translatePublicText('你好', 'en-US')).rejects.toThrow(
      'Unexpected public translation response format',
    );

    const status = await checkRemoteWorkspaceConnection('E:/local', undefined, 'en-US');
    assertNoCjk(status.detail, 'checkRemoteWorkspaceConnection');

    if (CLOUD_PROJECTS_ENABLED) {
      saveRemoteRunnerConnection({ serverUrl: 'https://runner.test' }, { token: 'tok' });
      saveRemoteWorkspace({ id: 'rw1', label: 'Cloud', serverUrl: 'https://runner.test', adapter: 'codex' });
      await expect(listRemoteWorkspaceDirectory('remote://missing')).rejects.toThrow('Cloud project does not exist.');
    }

    await expect(
      runMessagePlatformTurn(
        { ...defaultPlatformConfig('feishu'), enabled: true, allowedUsers: [] },
        { platform: 'feishu', messageId: 'm1', chatId: 'c1', senderId: 'u1', text: 'hi' },
      ),
    ).rejects.toThrow('This user is not authorized to invoke UGS.');
  });

  it('startAnimationGenerationTurn emits English fallbackReason with 0 CJK under en-US', async () => {
    useStore.getState().generateAnimationPrompt('/anim roll dodge', { providerId: 'mixamo' });
    await vi.waitFor(() => {
      const assistant = useStore.getState().messages.find(
        (m) => m.role === 'assistant' && m.text.includes('No animation-generation provider is configured'),
      );
      expect(assistant).toBeDefined();
    });
    const animAssistant = useStore.getState().messages.find(
      (m) => m.role === 'assistant' && m.text.includes('No animation-generation provider is configured'),
    );
    const fallbackLine = animAssistant?.text.split('\n').find((line) => line.startsWith('⚠'));
    expect(fallbackLine).toBe(
      '⚠ No animation-generation provider is configured; switched to library search by name.',
    );
    assertNoCjk(fallbackLine, 'generationActions animation fallbackReason');
  });
});
