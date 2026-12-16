# SPEC: Exhaustive CJK Leak Sweep Under Default `en-US`

- **Date**: 2026-12-16 | **Status**: Approved (Direct Owner Request — 2026-12-16)
- **Decisions**: `DECISIONS.md` (`D-016`..`D-019`, `D-030`..`D-033`)
- **Spec Audit**: `Spec audit: NOT RUN (worker constraint — no subagents permitted in this dispatch)`

## Goal

Eliminate 100% of remaining user-visible Chinese (CJK) leaks under `locale === 'en-US'` across Settings media/vision/free-channel catalogs, Project Settings (MCP/LSP/Plugin Store/Capability Translate), Game Team/Experts/Skills, Chat/Quick Chat/Preview/Canvas/Runtime/Store helpers, `ugs` CLI, and user-facing Rust IPC errors — while preserving `locale === 'zh-CN'` (`D-019`), keeping raw catalog keys & existing unit tests green, and verifying **0 CJK characters** across every Settings & Project Settings tab.

---

## Scout Triage & Special UI Audit

Audited all **234 files / 5,844 suspect lines** from the Scout report against live source:

- **In-Scope Real Leak Files**: **121 source files** + 8 updated tests + 9 new/regression test files = **138 files touched** across 4 disjoint slices.
- **Filtered False Positives (~72 files — untouched)**:
  - Guarded by `zh`/`isZh`/`locale === 'zh-CN'`/`[zh, en]` tuples or multi-locale tables: `SkillLearningCard`, `MemoryReviewCard`, `ChatTaskProgress`, `ChatJobHistory`, `SessionChangesSummary`, `ModelRankings`, `AgentUsage`, `ProjectRunToolbar`, `temporaryChat/{document,sessions,chat}`, `TemporaryChat{Frame,Windows}`, `ModelViewer`, `ToolCatalogPanel`, `ExecutionProcess`, `FilePreviewDrawer`, `ReasoningBlock`, `SkillLearning{Settings,Panel}`, `ProjectFileTree`, `EditableModelSelect`, `StatusBar`, `ErrorBoundary`, `SidebarToggleButton`, `MessagePlatformsPanel`, `Select`, `assetHubModel`, `messagePlatforms`, `projectSettings`, `tools/catalog`, `skillReviewText`, `reviewPresentation`, `scheduledTask{I18n,Templates}`, `promptTranslations` (`ja-JP`), `BlueprintCanvas` (`ja-JP`).
  - Regexes/matchers/sentinels/security filters/test files: `SmartLink:158`, `messageText:58`, `ccSwitchAutoImport:181`, `turnFileChanges:157`, `incrementalProtocolText:81`, `history/{constants,store}`, `memory_transactions.rs:213-217`, `skills/validation.rs:84-86`, Rust `*_tests.rs`/`tests.rs`, `workspaceVcsTreeStatus.ts` (0 non-test callers).
- **Deferred Non-UI Internals (~48 files — untouched per `D-020`)**:
  - Internal LLM prompts/protocols/fixtures: `dynamicHarness`, `spawnProtocol`, `defaultBlueprint`, `interaction`, `interactionSample`, `recallProtocol`, `memoryProtocol`, `memoryReview`, `memoryPending`, `memoryAutotag`, `memoryStore`, `memorySafety`, `assetVerify`, `workspaceLayout`, `personalInstructions`, `schema`, `genPrompt`, `manifestRouter`, `fixtures`, `sample`, `sampleSessions`, `runtime/skills/{review,preReview,adoption}`, `runtime/context`, `sessionHandoff`, `knowledgeBase`, `sessionSearch`, `temporaryChatSettings`, `consensusHeuristic`, `emitter`, `intentEngine`, `parser`, `determinism`, `dag`, `gameSkill`, `capabilityCatalog` (prompt bodies; `label`/`detail` already bilingual), `modelSpeed`, `studioPrompt`, `workflowEditorSlice`, `downloadRegistry`, `assetIndex`, `memoryConsolidate`, `sessionChanges`, `cloudProjects`, `promptTranslation`, `sessionChangeScheduler`, `cli/io/tool-catalog-access.ts`, `src-tauri/src/tools/agent_access.rs`.
  - Low-level OS/lock/storage internals: `secureStorage.ts` (`secureStorage.recovery.test.ts`), `native_{background,lifecycle,pipe,assets,notifications}.rs`, `history_{journal,retention}.rs`, `storage_paths.rs`, `secure_store{,_windows}.rs`, `cache_cleanup.rs`, `dsh_log.rs`, `lib.rs`.

### Special Check of Core Screens (`locale === 'en-US'`)
- **`SettingsModal.tsx`**: Own TSX literals guarded (only `L3303` matcher); **real leaks** come from imported catalogs (`video/speech/music/threeD/sprite/animation` Generation, `worldModel`, `meshLibrary`, `uiDesignChannels`, `capturePerfSkills`, `freeChannels`), raw `provider.endpointPlaceholder` on image clone (`L5632`), and raw `expert.summary`/`role` (`L13115-13116, 13495`).
- **`VisionModelSettings.tsx`**: Own TSX clean; **real leaks** at `L157, 453` (`provider.label`), `L476` (`provider.note`), `L540` (`provider.keyPlaceholder`) from `visionModel.ts`.
- **`AIDock.tsx`**: Own TSX clean; **real leaks** via `fileMentionErrorMessage` (`L4167`), `guardSlashCommandText` (`L2915, 6762`), `serializeConversation` (`L7718, 7737`), `expandSlashRequest` (`L7678`), raw media/free-channel `provider.label` (`L2577-2849, 2973, 3447`), and `sessionSource` (`L8301`).
- **`ProjectSettingsModal.tsx`**: **3 missing `PROJECT_SETTINGS_EN` keys** leaking Chinese: `tr('未检测', locale)` (`L784`), `tr('未配置', locale)` (`L4156`), `tr('检测', locale)` (`L4919`); plus raw `mcpCatalog.ts` (`L923, 1015, 4547`) and `lspCatalog.ts` (`L4871, 5038, 5089, 5093`) descriptions/install hints.
- **`GameTeamPanel.tsx`**: `GAME_TEAM_TEXT['en-US']` clean; **real leaks** at `L2589, 2591` (Chinese `：`/`；`/`、`), `L2614` (`title={expert.summary}`), and rendered `gameOrg` profiles/protocols, `gameSkillRegistry`, and `gameAssetCapabilities`.
- **`Sidebar.tsx` & `DownloadsModal.tsx`**: Verified **0 unguarded CJK lines** (clean).

---

## Codebase Map & Top 3 Riskiest Files

1. `app/src/lib/{video,speech,music,threeD,sprite,animation}Generation.ts`, `worldModel.ts`, `visionModel.ts`, `freeChannels.ts`, `meshLibrary.ts`, `uiDesignChannels.ts`, `capturePerfSkills.ts` — Media/vision/asset catalogs; `imageGeneration.ts:1126-1181` defines the `*DisplayLabel`/`Note`/`Placeholder` pattern.
2. `app/src/lib/modelGateway/{adapters/openaiCompatible,modelGateway,reviewCompletionGateway,skillReviewGateway}.ts` + `anthropic.ts:240,249,252` — Thrown gateway/API errors surfaced in Chat & Settings.
3. `app/src/lib/gameExpertI18n.ts:1-161` + `game{Org,Producer,SkillRegistry,TemplateProfiles,AssetCapabilities}.ts` — Game Team/Expert display layer (`gameExperts.ts` stays immutable).
4. `app/src/lib/{mcpCatalog,lspCatalog,pluginStore,capabilityTranslate}.ts` — Registry catalogs rendered in `ProjectSettingsModal`, `PluginStorePanel`, and `CapabilityTranslateDialog`.
5. `app/src/components/temporaryChat/context.ts` + `ai/lib/{previewZoom,imagePreview,toolEvent}.ts` + `projectRunSetup.ts:46-50` + `canvas/nodes/ConsensusNode.tsx:22-77` — Quick Chat, Preview, Debug Setup, and Canvas node surfaces.
6. `app/src/panels/aidock/{fileMentions,search,slashSuggestions}.ts` + `lib/slashCommandGuards.ts` + `panels/AIDock.tsx` — Composer errors, slash expansion, and conversation export.
7. `app/src/runtime/{gateway,failure,composite,node-dispatch}.ts` + `store/{useStore,generationActions}.ts` — Workflow logs, CLI failure regexes, and media generation headers.
8. `app/src/lib/{quitFlush,sessionNotification,persist,folderPicker,tauri,assetReuse,assetCopy,previewWindow,cliConfig,sessionHandoffModel,skillLearningDesktop,skillLearningRecovery,memoryRefresh,memoryReviewDesktop,comfyui,publicTranslation,apiConfig,gatewayConfig,remoteWorkspaceStatus,remoteWorkspace,messagePlatformTurns}.ts` — Desktop dialogs, OS notifications, and action errors.
9. `app/cli/{bin/ugs,commands/*,io/*,messaging/*}.ts` — `ugs` CLI help, run reports, tool queries, CLI spawn errors, and messaging adapters.
10. `app/src-tauri/src/{provider_usage,temporary_chat*,floating_browser,preview_window,presentation_preview,cli_runtime,gemini_*,grok_account,cc_switch_import,tools/mcp*,tools/session,tools/mod,project_run/*,autosave,free_proxy,message_platforms,mcode_stream}.rs` — User-facing Rust IPC errors and usage labels.

**Top 3 Riskiest Files (`path:line`)**:
1. `app/src/runtime/failure.ts:30-161` & `app/src/store/useStore.ts:10086` & `app/cli/io/cli-spawn.ts:755-1094` — `parseRunFailure` classifies retryable CLI errors via Chinese regexes. **Mitigation**: Update regexes to match BOTH EN and ZH CLI error formats and test both.
2. `app/src/lib/gameOrg.ts:419-1452`, `slashCommandGuards.ts:177-294`, `sessionNotification.ts:22-75`, `animationGeneration.ts:683-690`, `remoteWorkspaceStatus.ts:43-71` — Existing unit tests call without `locale` expecting Chinese (and `spriteGeneration.test.ts:180` asserts raw `provider.label`). **Mitigation**: Follow `D-030`/`D-031` — keep raw catalog values intact and keep no-arg Chinese fallback where legacy tests assert it, while passing active `locale` from all UI/store call sites.
3. `app/src-tauri/src/provider_usage.rs:90-340`, `ProviderUsage.tsx:12-135`, `temporary_chat.rs:17-300` — English Rust payloads require updating 6 in-file Rust tests (`provider_usage.rs:907-1099`), 2 DSML tests (`temporary_chat.rs:1091,1106`), and mapping labels back to Chinese in `ProviderUsage.tsx` when `zh` is true.

---

## Design Contracts & Exact Changes

### Slice 1 — Media, Vision, Free Channels & Model Gateway Catalogs + Settings UI (`D-030`)
- **Display Helpers**: Mirror `imageGeneration.ts:1126-1181` in all 12 catalogs (`video`, `speech`, `music`, `threeD`, `worldModel`, `visionModel`, `freeChannels`, `sprite`, `animation`, `meshLibrary`, `uiDesignChannels`, `capturePerfSkills`): export `<domain>ProviderDisplayLabel`/`Note`/`KeyLabel`/`AccountIdLabel`/`KeyPlaceholder`/`EndpointPlaceholder` (plus category/download-link/summary helpers) defaulting to `DEFAULT_LOCALE` (`'en-US'`). Return raw fields when `locale === 'zh-CN'` or `provider.custom`; return 0-CJK English otherwise. Keep raw catalog constants & CJK intent aliases untouched. For `animationGeneration.ts:683,690` and `meshLibrary.ts:402-403,822,855`, add optional `locale?: Locale` (keeping no-arg fallback for `animationGeneration.test.ts:82`).
- **Gateway & Anthropic Errors**: Convert thrown user-visible errors in `openaiCompatible.ts:245,248,297,300,333`, `modelGateway.ts:79,194,225`, `reviewCompletionGateway.ts:32,48,49,54,55,63`, `skillReviewGateway.ts:94`, and `anthropic.ts:240,249,252` to English (preserving `REVIEW_*_BUDGET:` / `SKILL_REVIEW_UNAVAILABLE:` prefixes; DO NOT touch `CAPTAIN_LOOP_GUIDANCE` or `SIMPLE_CHAT_SYSTEM` in `anthropic.ts`).
- **Game Expert I18n (`gameExpertI18n.ts`)**: Export `localizedGameExpertSummary(expert, locale = DEFAULT_LOCALE)` and `localizedGameExpertRole(expert, locale = DEFAULT_LOCALE)` for every built-in `GAME_EXPERTS` entry (fallback to raw for `zh-CN` or custom experts).
- **UI Wiring**: Wire `visionProviderDisplay*` in `VisionModelSettings.tsx:157,453,476,540`; wire all display helpers in `SettingsModal.tsx` (fixing `L5632` clone `endpointPlaceholder` and `L13115-13116, 13495` `expert.summary`/`role`).

### Slice 2 — Project Settings, MCP, LSP, Plugin Store, Capability Translate & Game Team (`D-030`)
- **`mcpCatalog.ts` & `lspCatalog.ts`**: Export `mcpServerDisplayDescription`/`Install` (including registry fallbacks `L510-511`) and `lspServerDisplayDescription`/`Install` + `lspInstallCommandDisplayLabel` (`L150-170, 188-965`), keeping `mcpCategoryLabel` and raw arrays intact.
- **`pluginStore.ts` & `capabilityTranslate.ts`**: Export `localizedPluginStoreItem(item, locale = DEFAULT_LOCALE)` (`title`, `description`, `sourceName`, `category`) and `capabilityAgentDisplayReason(agent, locale = DEFAULT_LOCALE)` (`L41-88`).
- **`game{AssetCapabilities,Org,Producer,SkillRegistry,TemplateProfiles}.ts`**: Keep raw arrays/prompts intact for existing unit tests; export display helpers `gameAssetCapabilityDisplayLabel`, `localizedGameOrgRoleProfile`, `localizedGameOrgSkillProtocol`, `localizedGameSkillSummary`, `localizedGameProducerStageLabel`, and `localizedGameTemplateDisplay`.
- **UI Wiring**:
  - `ProjectSettingsModal.tsx`: add `'未检测': 'Not probed'`, `'未配置': 'Not configured'`, `'检测': 'Probe'` to `PROJECT_SETTINGS_EN` (fixing `L784, 4156, 4919`), and wire `mcpServerDisplay*` (`L923, 1015, 4547`) and `lspServerDisplay*` (`L4871, 5038, 5089, 5093`).
  - `GameTeamPanel.tsx`: wire `localizedGameExpertSummary` (`L2614`), `localizedGameOrgRoleProfile`/`SkillProtocol`, `localizedGameSkillSummary`, `gameAssetCapabilityDisplayLabel`, and localize punctuation at `L2589, 2591`.
  - `PluginStorePanel.tsx` & `CapabilityTranslateDialog.tsx`: render `localizedPluginStoreItem` and `capabilityAgentDisplayReason`.

### Slice 3 — Chat, Quick Chat, Preview, Canvas, Store/Runtime & Desktop UI Helpers (`D-031`)
- **Quick Chat / Preview / Debug Setup / Canvas / Usage**:
  - `temporaryChat/context.ts`: accept optional `locale?: Locale` (fallback to store locale / `DEFAULT_LOCALE`) for all 22 strings.
  - `ai/lib/previewZoom.ts`: add `locale = DEFAULT_LOCALE` to `withPreviewInteractions` (`L103, 107`), passed from `HtmlPreviewPane.tsx` and `OfficePreviewPane.tsx`.
  - `ai/lib/imagePreview.ts` (`L27, 35`) & `ai/lib/toolEvent.ts` (`L345`): add `locale = DEFAULT_LOCALE`.
  - `projectRunSetup.ts:46-50`: emit pure English system prompt under `!isZh` requesting an English `error` string.
  - `ConsensusNode.tsx:22-77`: branch `STRATEGY_LABEL`, `${quorum} of ${count}`, and `×${count} self-consistency` on `d.locale === 'zh-CN'`.
  - `ProviderUsage.tsx`: map English `provider_usage.rs` group/title/subtitle/bucket labels back to Chinese when `zh` is true.
- **AIDock, Runtime & Store**:
  - `panels/aidock/{fileMentions,search,slashSuggestions}.ts`: accept `locale = DEFAULT_LOCALE`; `slashCommandGuards.ts`: add optional `locale?: Locale` (no-arg Chinese fallback for `slashCommandGuards.test.ts`; English + `*DisplayLabel` when non-Chinese); wire all + media/free-channel `*DisplayLabel` in `AIDock.tsx`.
  - `runtime/{gateway,composite,node-dispatch}.ts`: branch stream headers, retry notices, schema warnings, and parallel errors on `context.locale === 'zh-CN'`.
  - `runtime/failure.ts`: make `parseRunFailure` regexes match BOTH EN and ZH CLI errors and format English `message`/`formatFailureLine` when `locale !== 'zh-CN'` (preserving no-arg `failure.test.ts`).
  - `store/useStore.ts`: localize `L3910`, `L8651`, make `L10086` bilingual, pass active `locale` to `sessionNotification`, `toolEvent`, and `quitFlush`.
  - `store/generationActions.ts`: use `*DisplayLabel(provider, locale)` for all 8 media pipelines so chat headers show English provider names under `en-US`.
- **Desktop UI Helpers (21 libs)**: Localize user-visible dialogs, notifications, and action errors in `quitFlush.ts:90-91`, `sessionNotification.ts:22-75` (optional `locale`, keeping no-arg fallback for `sessionNotification.test.ts`), `persist.ts`, `folderPicker.ts`, `tauri.ts:1865,2762,2803`, `assetReuse.ts`, `assetCopy.ts`, `previewWindow.ts`, `cliConfig.ts`, `sessionHandoffModel.ts`, `skillLearningDesktop.ts`, `skillLearningRecovery.ts`, `memoryRefresh.ts`, `memoryReviewDesktop.ts`, `comfyui.ts`, `publicTranslation.ts`, `apiConfig.ts:694`, `gatewayConfig.ts:542`, `remoteWorkspaceStatus.ts` (optional `locale`, keeping no-arg fallback for `remoteWorkspaceStatus.test.ts:95`), `remoteWorkspace.ts`, and `messagePlatformTurns.ts:23-46` (replace hardcoded `locale: 'zh-CN'` at `L37` with `state.locale ?? DEFAULT_LOCALE`).

### Slice 4 — CLI Localization & User-Visible Rust IPC Errors (`D-032`, `D-033`)
- **CLI (`app/cli/`)**: Add `app/cli/lib/locale.ts` (`cliLocale`, `isCliZh`: returns `'zh-CN'` only when `override === 'zh-CN'` or `process.env.UGS_LOCALE === 'zh-CN'`, default `'en-US'`). Localize all user-facing text/errors across the 14 CLI source files. Update the 6 CLI test files (`studio`, `studioSummary`, `tools`, `objectiveChecks`, `cli-spawn`, `adapters`) to assert the `en-US` default AND add `UGS_LOCALE=zh-CN` assertions (stronger dual-locale coverage).
- **Rust IPC (`app/src-tauri/src/`)**: Convert user-visible `Err(...)`, status, and progress strings to clear English across all 26 listed Rust files. Preserve every error-code prefix (`INVALID_CLI_PATH:`, `UNSUPPORTED_CLI_TYPE:`, `NOT_FILE:`, `tools/mcp.rs` codes) and `free_proxy.rs:791-930` Chinese upstream matchers; sync `mcode_stream.rs:101` (`"⏳ Requesting model…\n"`) with `app/cli/io/{mcode-stream,cli-spawn}.ts`; update in-file Rust unit tests in `provider_usage.rs:907-1099`, `temporary_chat.rs:1091,1106`, and `mcode_stream.rs:351`.

---

## Files Touched

### Slice 1 — Media, Vision, Free Channels & Model Gateway Catalogs + Settings UI (22 files: 2 Create, 20 Modify)
- `app/src/lib/videoGeneration.ts` — Modify
- `app/src/lib/speechGeneration.ts` — Modify
- `app/src/lib/musicGeneration.ts` — Modify
- `app/src/lib/threeDGeneration.ts` — Modify
- `app/src/lib/worldModel.ts` — Modify
- `app/src/lib/visionModel.ts` — Modify
- `app/src/lib/freeChannels.ts` — Modify
- `app/src/lib/spriteGeneration.ts` — Modify
- `app/src/lib/animationGeneration.ts` — Modify
- `app/src/lib/meshLibrary.ts` — Modify
- `app/src/lib/uiDesignChannels.ts` — Modify
- `app/src/lib/capturePerfSkills.ts` — Modify
- `app/src/lib/modelGateway/adapters/openaiCompatible.ts` — Modify
- `app/src/lib/modelGateway/modelGateway.ts` — Modify
- `app/src/lib/modelGateway/reviewCompletionGateway.ts` — Modify
- `app/src/lib/modelGateway/skillReviewGateway.ts` — Modify
- `app/src/lib/anthropic.ts` — Modify
- `app/src/lib/gameExpertI18n.ts` — Modify
- `app/src/panels/settings/VisionModelSettings.tsx` — Modify
- `app/src/panels/SettingsModal.tsx` — Modify
- `app/src/lib/mediaCatalogDisplay.test.ts` — Create
- `app/src/panels/SettingsModal.englishSweep.test.tsx` — Create

### Slice 2 — Project Settings, MCP, LSP, Plugin Store, Capability Translate & Game Team (15 files: 1 Create, 14 Modify)
- `app/src/lib/mcpCatalog.ts` — Modify
- `app/src/lib/lspCatalog.ts` — Modify
- `app/src/lib/pluginStore.ts` — Modify
- `app/src/lib/capabilityTranslate.ts` — Modify
- `app/src/lib/gameAssetCapabilities.ts` — Modify
- `app/src/lib/gameOrg.ts` — Modify
- `app/src/lib/gameProducer.ts` — Modify
- `app/src/lib/gameSkillRegistry.ts` — Modify
- `app/src/lib/gameTemplateProfiles.ts` — Modify
- `app/src/panels/ProjectSettingsModal.tsx` — Modify
- `app/src/panels/GameTeamPanel.tsx` — Modify
- `app/src/panels/PluginStorePanel.tsx` — Modify
- `app/src/panels/settings/SkillLearningSettings.tsx` — Modify
- `app/src/components/CapabilityTranslateDialog.tsx` — Modify
- `app/src/panels/ProjectSettingsAndGameTeam.englishSweep.test.tsx` — Create

### Slice 3 — Chat, Quick Chat, Preview, Canvas, Store/Runtime & Desktop UI Helpers (52 files: 1 Create, 51 Modify)
- `app/src/components/temporaryChat/context.ts` — Modify
- `app/src/components/temporaryChat/context.test.ts` — Modify
- `app/src/components/ai/lib/previewZoom.ts` — Modify
- `app/src/components/ai/HtmlPreviewPane.tsx` — Modify
- `app/src/components/ai/OfficePreviewPane.tsx` — Modify
- `app/src/components/ai/lib/imagePreview.ts` — Modify
- `app/src/components/ai/lib/toolEvent.ts` — Modify
- `app/src/components/projectRunSetup.ts` — Modify
- `app/src/canvas/nodes/ConsensusNode.tsx` — Modify
- `app/src/components/ProviderUsage.tsx` — Modify
- `app/src/panels/aidock/fileMentions.ts` — Modify
- `app/src/panels/aidock/search.ts` — Modify
- `app/src/panels/aidock/slashSuggestions.ts` — Modify
- `app/src/lib/slashCommandGuards.ts` — Modify
- `app/src/panels/AIDock.tsx` — Modify
- `app/src/panels/Sidebar.tsx` — Modify
- `app/src/components/ai/AssetDetails.tsx` — Modify
- `app/src/runtime/gateway.ts` — Modify
- `app/src/runtime/failure.ts` — Modify
- `app/src/runtime/run-node.ts` — Modify
- `app/src/runtime/run-node.test.ts` — Modify
- `app/src/runtime/composite.ts` — Modify
- `app/src/runtime/node-dispatch.ts` — Modify
- `app/src/runtime/consensus-veto.test.ts` — Modify
- `app/src/runtime/pipeline.test.ts` — Modify
- `app/src/runtime/dag.test.ts` — Modify
- `app/src/store/useStore.ts` — Modify
- `app/src/store/generationActions.ts` — Modify
- `app/src/lib/quitFlush.ts` — Modify
- `app/src/lib/sessionNotification.ts` — Modify
- `app/src/lib/persist.ts` — Modify
- `app/src/lib/folderPicker.ts` — Modify
- `app/src/lib/tauri.ts` — Modify
- `app/src/lib/assetReuse.ts` — Modify
- `app/src/lib/assetCopy.ts` — Modify
- `app/src/lib/previewWindow.ts` — Modify
- `app/src/lib/cliConfig.ts` — Modify
- `app/src/lib/sessionHandoffModel.ts` — Modify
- `app/src/lib/skillLearningDesktop.ts` — Modify
- `app/src/lib/skillLearningCoordinator.test.ts` — Modify
- `app/src/lib/skillLearningRecovery.ts` — Modify
- `app/src/lib/memoryRefresh.ts` — Modify
- `app/src/lib/memoryReviewDesktop.ts` — Modify
- `app/src/lib/comfyui.ts` — Modify
- `app/src/lib/publicTranslation.ts` — Modify
- `app/src/lib/apiConfig.ts` — Modify
- `app/src/lib/gatewayConfig.ts` — Modify
- `app/src/lib/remoteWorkspaceStatus.ts` — Modify
- `app/src/lib/remoteWorkspace.ts` — Modify
- `app/src/lib/messagePlatformTurns.ts` — Modify
- `app/src/lib/messagePlatformTurns.integration.test.ts` — Modify
- `app/src/components/ChatAndRuntime.englishSweep.test.tsx` — Create

### Slice 4 — CLI Localization & User-Visible Rust IPC Errors (49 files: 2 Create, 47 Modify)
- `app/cli/lib/locale.ts` — Create
- `app/cli/lib/locale.test.ts` — Create
- `app/cli/bin/ugs.ts` — Modify
- `app/cli/commands/studio.ts` — Modify
- `app/cli/commands/studio.test.ts` — Modify
- `app/cli/commands/studioTrace.ts` — Modify
- `app/cli/commands/studioSummary.ts` — Modify
- `app/cli/commands/studioSummary.test.ts` — Modify
- `app/cli/commands/tools.ts` — Modify
- `app/cli/commands/tools.test.ts` — Modify
- `app/cli/commands/gen.ts` — Modify
- `app/cli/commands/objectiveChecks.ts` — Modify
- `app/cli/commands/objectiveChecks.test.ts` — Modify
- `app/cli/io/cli-spawn.ts` — Modify
- `app/cli/io/cli-spawn.test.ts` — Modify
- `app/cli/io/interaction.ts` — Modify
- `app/cli/io/mcode-stream.ts` — Modify
- `app/cli/io/tool-catalog.ts` — Modify
- `app/cli/io/skill-review-capability.ts` — Modify
- `app/cli/io/skill-review-capability.test.ts` — Modify
- `app/cli/messaging/adapters.ts` — Modify
- `app/cli/messaging/adapters.test.ts` — Modify
- `app/cli/messaging/main.ts` — Modify
- `app/src-tauri/src/provider_usage.rs` — Modify
- `app/src-tauri/src/temporary_chat.rs` — Modify
- `app/src-tauri/src/temporary_chat_project.rs` — Modify
- `app/src-tauri/src/temporary_chat_tools.rs` — Modify
- `app/src-tauri/src/temporary_chat_gemini.rs` — Modify
- `app/src-tauri/src/floating_browser.rs` — Modify
- `app/src-tauri/src/preview_window.rs` — Modify
- `app/src-tauri/src/presentation_preview.rs` — Modify
- `app/src-tauri/src/cli_runtime.rs` — Modify
- `app/src-tauri/src/gemini_account.rs` — Modify
- `app/src-tauri/src/gemini_kuro_proxy.rs` — Modify
- `app/src-tauri/src/grok_account.rs` — Modify
- `app/src-tauri/src/cc_switch_import.rs` — Modify
- `app/src-tauri/src/tools/mcp.rs` — Modify
- `app/src-tauri/src/tools/mcp/legacy.rs` — Modify
- `app/src-tauri/src/tools/session.rs` — Modify
- `app/src-tauri/src/tools/mod.rs` — Modify
- `app/src-tauri/src/project_run/mod.rs` — Modify
- `app/src-tauri/src/project_run/config.rs` — Modify
- `app/src-tauri/src/project_run/dap.rs` — Modify
- `app/src-tauri/src/project_run/unity.rs` — Modify
- `app/src-tauri/src/project_run/unreal.rs` — Modify
- `app/src-tauri/src/autosave.rs` — Modify
- `app/src-tauri/src/free_proxy.rs` — Modify
- `app/src-tauri/src/message_platforms.rs` — Modify
- `app/src-tauri/src/mcode_stream.rs` — Modify

*(Total: 138 files across 4 strictly disjoint slices: 6 Create, 132 Modify; **0 file overlap**.)*

---

## Risks Ranked

1. **High — Breaking CLI failure retry classification (`failure.ts`, `useStore.ts:10086`, `cli-spawn.ts`)**: Match BOTH EN and ZH CLI error patterns in `parseRunFailure` and `useStore.ts:10086`; unit-test both.
2. **High — Breaking legacy unit tests asserting raw Chinese fields**: Use `*Display*` helpers (`D-030`) leaving raw catalog constants untouched, and preserve no-arg Chinese defaults where legacy unit tests assert them while passing active `locale` from UI/store callers.
3. **Medium — Dropping machine-readable prefixes in Rust/Gateway**: Preserve `INVALID_CLI_PATH:`, `UNSUPPORTED_CLI_TYPE:`, `NOT_FILE:`, `REVIEW_*_BUDGET:`, `SKILL_REVIEW_UNAVAILABLE:`, and `cc-switch database not found`.
4. **Medium — Regressing `zh-CN` in `ProviderUsage`**: Map English `provider_usage.rs` labels back to Chinese in `ProviderUsage.tsx` when `zh` is true.
5. **Low — Missed `placeholder`/`title`/`aria-label` CJK leaks**: Regression tests scan `textContent`, `placeholder`, `title`, and `aria-label` across every Settings & Project Settings tab.

---

## Test Plan & Focused Toolsets

- **Mandatory Commands**: `cd app && node check-i18n.cjs && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && npm run test`, targeted `npx eslint <modified-ts-tsx-files>`, and `cd app/src-tauri && cargo check && cargo test`.
- **New Regression Tests (0 CJK in `en-US` + `zh-CN` parity)**:
  - `app/src/lib/mediaCatalogDisplay.test.ts` (Slice 1): all 12 media/vision/free-channel/asset catalogs + `GAME_EXPERTS` + gateway errors.
  - `app/src/panels/SettingsModal.englishSweep.test.tsx` (Slice 1): mounts `SettingsModal` & `VisionModelSettings` under `en-US`, walking `Video`, `Speech`, `Music`, `3D`, `World Model`, `Sprite`, `Animation`, `Mesh Library`, `UI Design`, `Capture/Perf`, `Vision`, `Image`, `Free Channels` — asserts **0 CJK** in `textContent`/`placeholder`/`title`/`aria-label`.
  - `app/src/panels/ProjectSettingsAndGameTeam.englishSweep.test.tsx` (Slice 2): mounts `ProjectSettingsModal` (`MCP`, `LSP`, unprobed/unconfigured states), `PluginStorePanel`, `CapabilityTranslateDialog`, and `GameTeamPanel` under `en-US` — asserts **0 CJK**.
  - `app/src/components/ChatAndRuntime.englishSweep.test.tsx` (Slice 3): covers Quick Chat context, preview zoom/labels, dangling tool patches, `projectRunSetup`, `ConsensusNode`, `ProviderUsage`, `AIDock` helpers, `slashCommandGuards`, `runtime/{gateway,failure,composite,node-dispatch}`, `quitFlush`, and `sessionNotification`.
  - `app/cli/lib/locale.test.ts` + 6 updated CLI tests (Slice 4): verifies `en-US` default (0 CJK) and `UGS_LOCALE=zh-CN`.
- **Live desktop UI check**: Not required (`D-015`).

---

## What We Will NOT Do

- Do NOT modify internal LLM prompts/protocols/fixtures (`D-020`), raw catalog constants asserted by existing tests, or `'zh-CN'` branches (`D-019`).
- Do NOT touch `secureStorage.ts`, `app/src-tauri/src/{lib,history_*,native_*,storage_paths,secure_store*,cache_cleanup,dsh_log,memory_transactions}.rs`, `skills/validation.rs`, `tools/agent_access.rs`, `cli/io/tool-catalog-access.ts`, lockfiles, `.env*`, external repos (`tami`, `flow-router`), or run Docker/local backends.

---

## Execution Mode & Slices

- **Wave 1 (Parallel)**: **Slice 1** || **Slice 4** (0 overlap, 0 cross-dependencies).
- **Wave 2 (Parallel, after Slice 1)**: **Slice 2** (uses `gameExpertI18n.ts` from Slice 1) || **Slice 3** (uses media `*DisplayLabel` helpers from Slice 1).

### Slice 1 Brief — Media, Vision, Free Channels & Model Gateway Catalogs + Settings UI
- **owns**: The 22 files in `Files Touched -> Slice 1`.
- **MUST NOT TOUCH**: Any Slice 2/3/4 files, `anthropic.ts` prompt constants, `imageGeneration.ts`, `gameExperts.ts`, lockfiles.
- **DONE WHEN**: All 12 catalogs + `gameExpertI18n.ts` export locale-aware display helpers preserving raw values & `zh-CN`; gateway/anthropic thrown errors emit English; `SettingsModal.tsx` & `VisionModelSettings.tsx` wire all helpers (`L5632`, `L13115-13116`, `L13495`); `mediaCatalogDisplay.test.ts`, `SettingsModal.englishSweep.test.tsx`, all frontend gates (`check-i18n.cjs`, `typecheck`, `cli:build`, `check:prompt-lock`, `check:built-in-workflows`, `vitest`, targeted ESLint) pass with pasted output.

### Slice 2 Brief — Project Settings, MCP, LSP, Plugin Store, Capability Translate & Game Team
- **owns**: The 15 files in `Files Touched -> Slice 2`.
- **MUST NOT TOUCH**: Any Slice 1/3/4 files, `gameExperts.ts`, lockfiles.
- **DONE WHEN**: `ProjectSettingsModal.tsx` fixes the 3 missing `PROJECT_SETTINGS_EN` keys and wires MCP/LSP display helpers; `GameTeamPanel.tsx`, `PluginStorePanel.tsx`, and `CapabilityTranslateDialog.tsx` emit 0 CJK under `en-US` while preserving `zh-CN` and existing tests; `ProjectSettingsAndGameTeam.englishSweep.test.tsx` and all frontend gates pass with pasted output.

### Slice 3 Brief — Chat, Quick Chat, Preview, Canvas, Store/Runtime & Desktop UI Helpers
- **owns**: The 52 files in `Files Touched -> Slice 3`.
- **MUST NOT TOUCH**: Any Slice 1/2/4 files, `secureStorage.ts`, lockfiles.
- **DONE WHEN**: Quick Chat, preview, debug setup, `ConsensusNode`, `ProviderUsage` `zh-CN` mapping, `AIDock`, bilingual `runtime/failure.ts` & `runtime/{gateway,composite,node-dispatch}.ts`, `useStore.ts`, `generationActions.ts`, and all 21 desktop UI helpers emit 0 CJK under `en-US` while keeping `zh-CN` & legacy tests green; `ChatAndRuntime.englishSweep.test.tsx` and all frontend gates pass with pasted output.

### Slice 4 Brief — CLI Localization & User-Visible Rust IPC Errors
- **owns**: The 48 files in `Files Touched -> Slice 4`.
- **MUST NOT TOUCH**: Any Slice 1/2/3 files (`app/src/**`), `app/cli/io/tool-catalog-access.ts`, deferred Rust internals listed in `What We Will NOT Do`, lockfiles.
- **DONE WHEN**: `app/cli/` defaults to `en-US` (0 CJK) and honors `UGS_LOCALE=zh-CN` with dual-locale tests; all 26 user-visible Rust files emit clear English preserving error-code prefixes; `npm run typecheck && npm run cli:build && npm run test` and `cd app/src-tauri && cargo check && cargo test` pass with pasted output.

---

## Command Runbook

- **Wave 1 (Parallel)**: `Use neon-teamwork to execute Slices 1 and 4 from docs/specs/2026-12-16-exhaustive-cjk-sweep/SPEC.md.`
- **Wave 2 (Parallel, after Slice 1)**: `Use neon-teamwork to execute Slices 2 and 3 from docs/specs/2026-12-16-exhaustive-cjk-sweep/SPEC.md.`
- **Review (cross-model, fresh thread)**: `Use neon-review to audit the combined diff against docs/specs/2026-12-16-exhaustive-cjk-sweep/SPEC.md and DECISIONS.md (verify with cd app && node check-i18n.cjs && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && npm run test && cd src-tauri && cargo check && cargo test).`
- **Fix (if Severity 1–2 > 0)**: `Use neon-fix to resolve Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-16-exhaustive-cjk-sweep/SPEC.md (test-first, verify with <TEST_CMD>).`
- **Ship (when Severity 1–2 = 0)**: `Use neon-ship to filter temporary files, update docs, and open a Draft PR.`
- **Merge & Cleanup (after Gate 2)**: `Use neon-merge to merge into main, sync local, and clean up the worktree.`
