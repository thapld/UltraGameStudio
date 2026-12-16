# SPEC: English Default UI (`en-US`) for `UltraGameStudio`

- **Date**: 2026-12-16 | **Status**: Approved (Direct Owner Request — 2026-12-16)
- **Decisions**: `DECISIONS.md` (`D-016`..`D-020`)
- **Spec Audit**: `Spec audit: NOT RUN (worker constraint — no subagents permitted in this dispatch)`

## Goal

Switch `thapld/UltraGameStudio` to 100% English (`en-US`) by default on fresh and previously opened macOS installs (regardless of macOS English/Vietnamese system language), close all 34 missing keys in `UI_FULL['en-US']`, replace PR #1 hardcoded Vietnamese UI/error copy with English (while preserving Vietnamese intent detection in `tamiSkill.ts`), and localize all primary visible hardcoded-CJK UI, store, and native Rust tray/window surfaces without breaking explicit `zh-CN` switching or existing `locale: 'zh-CN'` tests.

---

## Codebase Map & Top 3 Riskiest Files

1. `app/src/lib/i18n.ts` (`16`, `7446-7581`) — `DEFAULT_LOCALE`, `UI_FULL` (1642 `zh-CN` vs 1608 `en-US` keys), `systemLocale()`, `t()`, `languageAdaptationPrompt()`, `languageDirectiveReminder()`.
2. `app/src/lib/composerStorage.ts` (`31`, `118-135`) + `app/index.html` (`48-53`) + `app/src/store/settingsSlice.ts` (`233-236`) + `app/src/main.tsx` (`59`) — Locale persistence (`ultragamestudio.locale.v1` -> `v2`), first-paint `<html lang>`, and Settings language selector (`SettingsModal.tsx:1359-1371`).
3. `app/src/store/sampleSessions.ts` (`752`, `769`) + `app/src/lib/pluginStoreTranslation.ts` (`91`) + `app/src/store/remoteChatTurn.ts` (`589`) — Hidden `DEFAULT_LOCALE === 'zh-CN'` assumptions that would misroute prompt library / plugin translation if untouched.
4. `app/src/components/ai/ImageComparePane.tsx` (`44-56`, `274`, `322`, `333`, `350`) + `app/src/lib/reskinCompare.ts` (`100`, `103`, `128-129`) + `app/src/lib/reskinCostGuard.ts` (`1-2`, `45-47`, `111`, `181`) — PR #1 hardcoded Vietnamese UI/error strings (`tamiClient.ts`, `tamiReskinOrchestrator.ts`, `TamiSettings.tsx`, `tamiSettings.ts` verified 0 VI / 0 CJK).
5. `app/src/App.tsx` (`180-231`) + `app/src/components/TitleBar.tsx` (`41`, `112-119`) + `app/src/panels/Sidebar.tsx` (`241-254`, `449`, `460`, `2082`, `2093`) + `app/src/panels/AIDock.tsx` — Top-level shell chrome & chat dock hardcoded CJK labels.
6. `app/src/panels/SettingsModal.tsx` + `ProjectSettingsModal.tsx` + `PluginStorePanel.tsx` + `MessagePlatformsPanel.tsx` + `ProjectRunToolbar.tsx` + `app/src/lib/imageGeneration.ts` — Settings/panels and image provider labels/notes rendered directly in UI.
7. `app/src/panels/DownloadsModal.tsx` + `app/src/lib/assetHubModel.ts` + `app/src/components/ai/AssetDetails.tsx` + `FilePreviewDrawer.tsx` + `FilePreviewTabs.tsx` + `DetachedFilePreviewWindow.tsx` — Asset Hub & preview drawer/window suite (hardcoded CJK + `'zh-CN'` date formatting).
8. `app/src/components/temporaryChat/*` + `app/src/store/useStore.ts` + `app/src/store/generationActions.ts` + `app/src/components/ai/lib/messageText.ts` + `app/src/components/StatusBar.tsx` — Quick Chat chrome, visible generation/route/error messages, and transcript header parsers.
9. `app/src-tauri/src/lib.rs` (`26516-26521`, `12050`, `12164`) + `preview_window.rs` (`223`, `234`, `897`) + `temporary_chat.rs` (`16`, `47`) — Native desktop tray menu, detached preview titles, and Quick Chat window title / default system prompt.
10. `app/check-i18n.cjs` + `app/scripts/prompt-entry-lock-check.ts` + `app/scripts/check-built-in-workflows.mjs` — i18n parity and integrity check gates.

**Top 3 Riskiest Files (`path:line`)**:
1. `app/src/store/sampleSessions.ts:747-785` & `app/src/lib/pluginStoreTranslation.ts:84-92` — Changing `DEFAULT_LOCALE` to `'en-US'` without fixing `[DEFAULT_LOCALE]` at `sampleSessions.ts:752,769` would overwrite English prompt translations with Chinese `basePromptGroups`, and `pluginStoreTranslation.ts:91` would guess `'en-US'` as the source locale for `'en-US'` target text.
2. `app/src/panels/AIDock.tsx:5775,5800,8274,8461,8524` & `app/src/components/ai/UserMessageEditor.tsx:16` — `AIDock.tsx` queries `textarea[aria-label="编辑用户输入"]` imperatively, and 4 integration tests (`AIDock.history-input.test.tsx`, `AIDock.projectFileDrag.test.tsx`, `AIDock.queue-order.test.tsx`, `ProjectFileTree.layout.test.tsx`) explicitly pass `locale: 'zh-CN'` and assert Chinese labels; must keep `locale === 'zh-CN'` branches intact and replace DOM selector with `data-ugs-user-message-editor="true"`.
3. `app/src/store/useStore.ts:1598-1878` & `app/src/components/ai/lib/messageText.ts:8,79` & `app/src/components/StatusBar.tsx:67` — Switching `⚙ 路由：... · 模型：...` / `⏱ ... · 耗时 ...` to locale-aware English (`⚙ Route: ... · Model: ...` / `⏱ ... · Elapsed ...`) requires updating both regex parsers (`messageText.ts`, `StatusBar.tsx`) to accept both English and Chinese prefixes so historical transcripts remain parseable.

---

## Classification of 143 Non-Comment CJK Files (Verified Across 5 Scouted Roots)

Direct scan of `app/src/App.tsx` (1), `app/src/panels/**` (18), `app/src/components/**` (63), `app/src/store/**` (10), and `app/src-tauri/src/**` (51) excluding tests, comments, `promptTranslations.ts`, and `sampleSessions.ts` yields **143 files** with non-comment CJK (`8 + 51 + 36 + 48 = 143`):

- **Slice 1 Default-Prop / Fallback Fixes (8 of 143 + 2 `lib/` files)**: `AgentUsage.tsx`, `ModelRankings.tsx`, `ProviderUsage.tsx`, `MemoryReviewCard.tsx`, `SkillLearningCard.tsx`, `SkillLearningPanel.tsx`, `SkillLearningSettings.tsx`, `remoteChatTurn.ts` (plus `channelCatalog.ts`, `gameOrg.ts`) — already localized internally, only defaulted `locale = 'zh-CN'`.
- **Group A — Already Localized / Non-Rendering CJK (36 of 143, DO NOT rewrite)**: Components gated by `locale === 'zh-CN'`, `GAME_TEAM_TEXT` (`GameTeamPanel.tsx:98-130`), `VisionModelSettings.tsx`, `controls.tsx`, JSX comments (`ProjectTabBar.tsx`, `WorkspaceListSelect.tsx`), or CJK regexes (`CodeBlock.tsx:149`, `fileScan.ts:105`, `sanitizeMermaid.ts:41`, `ToolIcon.tsx:37`, `repairMarkdown.ts:19`).
- **Group B1 — Truly Hardcoded CJK Visible When `locale === 'en-US'` (51 of 143 + 3 `lib/` catalogs = 54 source files — IN SCOPE)**:
  - **Slice 2 (24 of 143 + `imageGeneration.ts` + `messagePlatforms.ts` = 26 source files)**: `App.tsx`, `TitleBar.tsx`, `SidebarToggleButton.tsx`, `Sidebar.tsx`, `AIDock.tsx`, `WorkspaceMainSurface.tsx`, `ProjectRunToolbar.tsx`, `ProjectFileTree.tsx`, `SettingsModal.tsx` (13 unbranched custom-provider lines), `ProjectSettingsModal.tsx` (16 unbranched lines outside `PROJECT_SETTINGS_EN`), `PluginStorePanel.tsx`, `MessagePlatformsPanel.tsx`, `MemorySettings.tsx`, `MemoryLegacyConfirmation.tsx`, `UserMessageEditor.tsx`, `ChatRevisionControls.tsx`, `GeneratedArtifactsCard.tsx`, `MessageReferences.tsx`, `ToolCatalogLauncher.tsx`, `ToolCatalogPanel.tsx`, `ErrorBoundary.tsx`, `DetailsBlock.tsx`, `BrowserOpenButton.tsx`, `PreviewFloatingTools.tsx`, plus `imageGeneration.ts` & `messagePlatforms.ts`.
  - **Slice 3 (27 of 143 + `assetHubModel.ts` = 28 source files)**: `DownloadsModal.tsx`, `AssetDetails.tsx`, `FilePreviewDrawer.tsx`, `FilePreviewTabs.tsx`, `DetachedFilePreviewWindow.tsx`, `ImagePreviewPane.tsx`, `PreviewZoomControls.tsx`, `HtmlPreviewPane.tsx`, `PdfPreview.tsx`, `ModelViewer.tsx`, `Markdown.tsx`, `SmartLink.tsx`, `messageText.ts`, `StatusBar.tsx`, `BrowserPane.tsx`, `temporaryChat/{document,chat,sessions,NativeTemporaryChat,TemporaryChatWindows,PreviewChatResize,TemporaryChatFrame}.*`, `useStore.ts`, `generationActions.ts`, `app/src-tauri/src/{lib,preview_window,temporary_chat}.rs`, plus `assetHubModel.ts`.
- **Group B2 — Deferred Non-UI / Internal CJK (48 of 143 Rust backend modules + non-UI TS catalogs/prompts, OUT OF SCOPE per `D-020`)**: Non-UI Rust `Err(...)` modules, internal AI prompt builders (`studioPrompt.ts`, `dynamicHarness.ts`, `manifestRouter.ts`, `intentEngine.ts`), non-image generation catalogs, and `gameExperts.ts` (already mapped via `gameExpertI18n.ts`).

---

## Design Contracts & Exact Changes

### 1. Default Locale, Persistence (`locale.v2`) & Fallback (`D-016`, `D-017`)
- `app/src/lib/i18n.ts:16`: change `export const DEFAULT_LOCALE: Locale = 'en-US';`.
- `app/src/lib/i18n.ts:7467-7478`: `systemLocale()` keeps its public signature (`navigator.languages` / `navigator.language` -> `localeFromLanguageTag`) and falls back to `DEFAULT_LOCALE` (`'en-US'`).
- `app/src/lib/i18n.ts:7485-7488`: `t(locale, key)` stays `map[locale]?.[key] ?? map[DEFAULT_LOCALE]?.[key] ?? key`, now falling back to `'en-US'`.
- `app/src/lib/i18n.ts:7507-7528`: `languageAdaptationPrompt(locale)` and `languageDirectiveReminder(locale)` return English instructions when `locale !== 'zh-CN'` (retaining Chinese instructions for `'zh-CN'`).
- `app/src/lib/i18n.ts` (`UI_FULL['en-US']`): add all **34 missing keys** verified via `cd app && node check-i18n.cjs` (1642/1642 parity, 0 CJK/Vietnamese characters):
  - `projectTabs.*` (5): `ariaLabel` (`Project tabs`), `empty` (`No projects yet`), `addLocal` (`Add local project`), `addRemote` (`Add remote project`), `projectSettings` (`Project settings`).
  - `remoteWorkspace.*` (27): `authEmail` (`Email login`), `authToken` (`Access token`), `email` (`Email`), `password` (`Password`), `emailCode` (`6-digit verification code`), `login` (`Sign in`), `register` (`Sign up`), `verifyEmail` (`Verify email`), `resendCode` (`Resend code`), `forgotPassword` (`Forgot password`), `resetPassword` (`Reset password`), `emailLoggedIn` (`Signed in`), `emailLoginRequired` (`This runner has multi-user mode enabled. Please sign in with email.`), `emailCodeSent` (`Verification code sent. Check your email.`), `emailVerified` (`Email verified and sign-in saved.`), `gateTitle` (`Verify identity`), `gateSubtitle` (`Verify your email before adding a remote project. Once verified, an account is assigned with access scoped to your own projects.`), `gateServerLabel` (`Remote server URL`), `gateContinue` (`Continue`), `gateAssignedUser` (`Assigned account`), `gateVerifiedHint` (`Identity verified. Opening remote project setup…`), `gateEnter` (`Open remote project setup`), `gateNeedServer` (`Enter a remote server URL first.`), `gateServerUnreachable` (`Unable to reach the remote server. Check the URL and network, then try again.`), `gateMultiuserDisabled` (`Multi-user email authentication is not enabled on this backend (authMode is not multiuser), so sign-up/sign-in is unavailable. Restart the runner in multiuser mode with UGS_RUNNER_AUTH_MODE=multiuser, UGS_RUNNER_JWT_SECRET, and SMTP configured.`), `signedInAs` (`Signed in as`), `switchAccount` (`Switch account`).
  - `settings.models.*` (2): `minimaxLogin` (`Local mcode login`), `minimaxHelp` (`Leave the API key blank to use your local mcode login session. Enter models as provider/model (e.g. minimax/MiniMax-M3), or leave blank for the CLI default.`).
- `app/src/lib/composerStorage.ts:31,118-135`:
  - `saveLocale()` is ONLY invoked on explicit user selection in Settings (`settingsSlice.ts:235` <- `SettingsModal.tsx:1367`), never on startup. However, older builds or `legacyStorageMigration.ts` may have persisted `'zh-CN'` under `ultragamestudio.locale.v1`, and macOS `navigator.languages` may include non-English languages.
  - Bump `LOCALE_KEY` to `'ultragamestudio.locale.v2'`. `loadLocale()` reads `'ultragamestudio.locale.v2'` and returns `isLocale(raw) ? raw : DEFAULT_LOCALE` (i.e. `'en-US'`). Explicit Settings changes persist under `'ultragamestudio.locale.v2'` via `saveLocale()`.
- `app/index.html:48-53`: read `localStorage.getItem('ultragamestudio.locale.v2')`; fall back to `'en-US'` instead of `navigator.language`.
- `app/src/store/settingsSlice.ts:233-236` & `app/src/main.tsx:59`: sync `document.documentElement.lang = locale` on bootstrap and whenever `setLocale(locale)` runs.
- Fix `DEFAULT_LOCALE === 'zh-CN'` semantic assumptions:
  - `app/src/store/sampleSessions.ts:752,769`: use explicit `'zh-CN'` (`const ZH_LOCALE: Locale = 'zh-CN'`) for base Chinese prompt groups/items so `[EN_LOCALE]` from `englishPromptTranslations` is preserved.
  - `app/src/lib/pluginStoreTranslation.ts:91`: return `target === 'en-US' ? 'zh-CN' : 'en-US'`.
  - `app/src/store/remoteChatTurn.ts:589`: fallback to `DEFAULT_LOCALE` instead of `'zh-CN'`.
  - Default prop/option values (`locale = 'zh-CN'` -> `locale = DEFAULT_LOCALE`): `AgentUsage.tsx:15`, `ModelRankings.tsx:12`, `ProviderUsage.tsx:157`, `MemoryReviewCard.tsx:32`, `SkillLearningCard.tsx:38`, `SkillLearningPanel.tsx:92`, `SkillLearningSettings.tsx:64`, `channelCatalog.ts:98`, `gameOrg.ts:1392`, and `SidebarToggleButton.tsx:5` (in Slice 2 alongside `TitleBar.test.tsx`).

### 2. PR #1 Hardcoded Vietnamese → English (`D-018`)
- `app/src/components/ai/ImageComparePane.tsx:44-56,274,322,333,350`: convert `DEFAULT_LABELS` and hardcoded `aria-label`/`title` attributes to English (`Before / After`, `Onion-Skin`, `Side by Side`, `Original`, `Reskinned`, `Before/After split`, `Onion-Skin opacity`, `Zoom level`, `Reset`, `Pixel grid`, `Close compare`, `Image comparison mode`, `Zoom out`, `Zoom in`, `Zoom to 400% to toggle pixel grid`).
- `app/src/lib/reskinCompare.ts:100,103,128-129`: convert `badgeText` and `warningText` to English (`Original ${w}×${h} vs New ${w}×${h}`, `Pixel dimension mismatch warning (... px · aspect ratio mismatch)`, `Unknown dimensions (Original ?×? vs New ?×?)`).
- `app/src/lib/reskinCostGuard.ts:1-2,45-47,111,181`: convert `UNCONFIGURED_PRICE_ESTIMATE_LABEL`, `ReskinCostGuardError`, `estimateReskinCost`, and `formatReskinCostGuardSummary` to English (`Unit price not configured — billed per flow-router rates`, `No valid slots to reskin.`, `Batch reskin (${slotCount} slots, up to ${maxApiCalls} API calls) blocked pending user confirmation.`, `up to ${maxApiCalls} calls`, `Estimated cost: ${estimate.costEstimateText}`).
- `app/src/lib/tamiSkill.ts:10-13`: **MUST KEEP** Vietnamese intent regexes intact (`/(?:đổi|thay)\s*skin/iu`, etc.) so Vietnamese chat prompts still auto-activate the Tami reskin workflow.

### 3. Group B1 Hardcoded CJK Localization Rules (`D-019`)
- Every Group B1 React component/helper adopts `const isZh = locale === 'zh-CN'` (defaulting `locale` to `DEFAULT_LOCALE` or `useStore((s) => s.locale) ?? DEFAULT_LOCALE` so partial store mocks never crash) and returns English when `!isZh` and preserves Chinese when `isZh`.
- All hardcoded `.toLocaleString('zh-CN')` / `.toLocaleDateString('zh-CN')` / `.toLocaleTimeString('zh-CN')` / `t('zh-CN', ...)` in Group B1 (`AssetDetails.tsx:231,252`, `DownloadsModal.tsx:454`, `ToolCatalogPanel.tsx:73,104`, `temporaryChat/chat.ts:183`) switch to the active `locale` (`'en-US'` default).
- Native Rust UI strings (`app/src-tauri/src/lib.rs:26517-26520,12050,12164`, `preview_window.rs:223,234,897`, `temporary_chat.rs:16,47`) switch to clean English defaults (`"Show Main Window"`, `"Open GitHub"`, `"Quit"`, `"File Preview"`, `"Browser Preview"`, `"Preview Window"`, `format!("Quick Chat {number}")`, and English default Quick Chat system prompt).

---

## Files Touched

### Slice 1 — Core i18n Default (`en-US`), 34 Missing Keys, `locale.v2` Persistence, PR #1 Vietnamese → English & Default `locale` Props
- `app/index.html` — Modify
- `app/src/main.tsx` — Modify
- `app/src/lib/i18n.ts` — Modify
- `app/src/lib/i18n.test.ts` — Create
- `app/src/lib/useLocale.ts` — Create
- `app/src/lib/useLocale.test.tsx` — Create
- `app/src/lib/composerStorage.ts` — Modify
- `app/src/lib/composerStorage.test.ts` — Modify
- `app/src/store/settingsSlice.ts` — Modify
- `app/src/store/sampleSessions.ts` — Modify
- `app/src/store/remoteChatTurn.ts` — Modify
- `app/src/lib/pluginStoreTranslation.ts` — Modify
- `app/src/lib/channelCatalog.ts` — Modify
- `app/src/lib/gameOrg.ts` — Modify
- `app/src/components/AgentUsage.tsx` — Modify
- `app/src/components/AgentUsage.test.tsx` — Modify
- `app/src/components/ModelRankings.tsx` — Modify
- `app/src/components/ModelRankings.test.tsx` — Modify
- `app/src/components/ProviderUsage.tsx` — Modify
- `app/src/components/ProviderUsage.test.tsx` — Modify
- `app/src/components/ai/MemoryReviewCard.tsx` — Modify
- `app/src/components/ai/MemoryReviewCard.test.tsx` — Modify
- `app/src/components/ai/ReviewStrip.test.tsx` — Modify
- `app/src/components/ai/ReviewSuccessOnly.test.tsx` — Modify
- `app/src/components/ai/SkillLearningCard.tsx` — Modify
- `app/src/components/ai/SkillLearningCard.test.tsx` — Modify
- `app/src/panels/settings/SkillLearningPanel.tsx` — Modify
- `app/src/panels/settings/SkillLearningPanel.test.tsx` — Modify
- `app/src/panels/settings/SkillLearningSettings.tsx` — Modify
- `app/src/panels/settings/SkillLearningSettings.test.tsx` — Modify
- `app/src/components/ai/ImageComparePane.tsx` — Modify
- `app/src/components/ai/ImageComparePane.test.tsx` — Modify
- `app/src/lib/reskinCompare.ts` — Modify
- `app/src/lib/reskinCompare.test.ts` — Modify
- `app/src/lib/reskinCostGuard.ts` — Modify
- `app/src/lib/reskinCostGuard.test.ts` — Modify
- `app/src/lib/tamiSkill.test.ts` — Modify

### Slice 2 — App Shell, Chat Dock, Settings, Panels & Image Provider Catalog (Group B1)
- `app/src/App.tsx` — Modify
- `app/src/components/SidebarToggleButton.tsx` — Modify
- `app/src/components/TitleBar.tsx` — Modify
- `app/src/components/TitleBar.test.tsx` — Modify
- `app/src/panels/Sidebar.tsx` — Modify
- `app/src/panels/AIDock.tsx` — Modify
- `app/src/components/WorkspaceMainSurface.tsx` — Modify
- `app/src/components/ProjectRunToolbar.tsx` — Modify
- `app/src/components/ProjectRunToolbar.test.tsx` — Modify
- `app/src/components/projectRunSetup.ts` — Modify
- `app/src/panels/ProjectFileTree.tsx` — Modify
- `app/src/panels/SettingsModal.tsx` — Modify
- `app/src/panels/ProjectSettingsModal.tsx` — Modify
- `app/src/panels/PluginStorePanel.tsx` — Modify
- `app/src/panels/MessagePlatformsPanel.tsx` — Modify
- `app/src/panels/MessagePlatformsPanel.test.tsx` — Modify
- `app/src/lib/messagePlatforms.ts` — Modify
- `app/src/panels/settings/MemorySettings.tsx` — Modify
- `app/src/panels/settings/MemoryLegacyConfirmation.tsx` — Modify
- `app/src/components/ai/UserMessageEditor.tsx` — Modify
- `app/src/components/ai/ChatRevisionControls.tsx` — Modify
- `app/src/components/ai/GeneratedArtifactsCard.tsx` — Modify
- `app/src/components/ai/GeneratedArtifactsCard.test.tsx` — Modify
- `app/src/components/ai/MessageReferences.tsx` — Modify
- `app/src/components/ai/ToolCatalogLauncher.tsx` — Modify
- `app/src/components/ai/ToolCatalogPanel.tsx` — Modify
- `app/src/components/ai/ToolCatalogPanel.test.tsx` — Modify
- `app/src/lib/tools/types.ts` — Modify
- `app/src/components/ErrorBoundary.tsx` — Modify
- `app/src/components/ai/DetailsBlock.tsx` — Modify
- `app/src/components/floatingTools/BrowserOpenButton.tsx` — Modify
- `app/src/components/floatingTools/WorkspaceToolsLayout.test.tsx` — Modify
- `app/src/components/floatingTools/PreviewFloatingTools.tsx` — Modify
- `app/src/panels/ScheduledTasksPanel.tsx` — Modify
- `app/src/panels/ScheduledTasksPanel.test.tsx` — Modify
- `app/src/lib/imageGeneration.ts` — Modify

### Slice 3 — Asset Hub, File Preview Suite, Quick Chat, Store Visible Messages & Native Rust Tray/Windows (Group B1)
- `app/src/lib/assetHubModel.ts` — Modify
- `app/src/panels/DownloadsModal.tsx` — Modify
- `app/src/panels/DownloadsModal.test.tsx` — Modify
- `app/src/components/ai/AssetDetails.tsx` — Modify
- `app/src/components/ai/FilePreviewDrawer.tsx` — Modify
- `app/src/components/ai/FilePreviewDrawer.test.tsx` — Modify
- `app/src/components/ai/FilePreviewTabs.tsx` — Modify
- `app/src/components/ai/MainFilePreviewChat.test.tsx` — Modify
- `app/src/components/ai/MainFilePreviewScroll.test.tsx` — Modify
- `app/src/components/ai/DetachedFilePreviewWindow.tsx` — Modify
- `app/src/components/ai/DetachedFilePreviewWindow.test.tsx` — Modify
- `app/src/components/ai/ImagePreviewPane.tsx` — Modify
- `app/src/components/ai/PreviewZoomControls.tsx` — Modify
- `app/src/components/ai/HtmlPreviewPane.tsx` — Modify
- `app/src/components/ai/PdfPreview.tsx` — Modify
- `app/src/components/ai/ModelViewer.tsx` — Modify
- `app/src/components/ai/Markdown.tsx` — Modify
- `app/src/components/ai/SmartLink.tsx` — Modify
- `app/src/components/ai/lib/messageText.ts` — Modify
- `app/src/components/ai/lib/messageText.test.ts` — Modify
- `app/src/components/StatusBar.tsx` — Modify
- `app/src/components/floatingTools/BrowserPane.tsx` — Modify
- `app/src/components/temporaryChat/document.ts` — Modify
- `app/src/components/temporaryChat/document.test.ts` — Modify
- `app/src/components/temporaryChat/chat.ts` — Modify
- `app/src/components/temporaryChat/chat.test.ts` — Modify
- `app/src/components/temporaryChat/sessions.ts` — Modify
- `app/src/components/temporaryChat/sessions.test.ts` — Modify
- `app/src/components/temporaryChat/NativeTemporaryChat.tsx` — Modify
- `app/src/components/temporaryChat/NativeTemporaryChat.test.tsx` — Modify
- `app/src/components/temporaryChat/TemporaryChatWindows.tsx` — Modify
- `app/src/components/temporaryChat/TemporaryChatWindows.test.tsx` — Modify
- `app/src/components/temporaryChat/PreviewChatResize.tsx` — Modify
- `app/src/components/temporaryChat/TemporaryChatFrame.tsx` — Modify
- `app/src/store/useStore.ts` — Modify
- `app/src/store/generationActions.ts` — Modify
- `app/src/store/useStore.image-generation.test.ts` — Modify
- `app/src/store/useStore.music-generation.test.ts` — Modify
- `app/src/store/useStore.threeD-generation.test.ts` — Modify
- `app/src/store/useStore.worldModel-generation.test.ts` — Modify
- `app/src-tauri/src/lib.rs` — Modify
- `app/src-tauri/src/preview_window.rs` — Modify
- `app/src-tauri/src/temporary_chat.rs` — Modify
- `app/src/lib/projectSettings.ts` — Modify
- `app/src/lib/tools/catalog.ts` — Modify
- `app/src/store/filePreviewTabs.ts` — Modify
- `app/src/components/floatingTools/BrowserPane.test.tsx` — Modify
- `app/src/components/floatingTools/WorkspaceToolsLayout.integration.test.tsx` — Modify
- `app/src/components/ai/FilePreviewTabs.detach.test.tsx` — Modify
- `app/src/components/ai/FilePreviewTabs.test.tsx` — Modify
- `app/src/components/ai/HtmlPreviewPane.test.tsx` — Modify
- `app/src/components/ai/MessageContent.test.tsx` — Modify
- `app/src/components/ai/ModelViewer.test.tsx` — Modify
- `app/src/components/ai/PdfPreview.test.tsx` — Modify
- `app/src/lib/quitFlush.complexity.test.ts` — Modify
- `app/src/store/useStore.simple-chat.test.ts` — Modify
- `app/src/panels/EnglishDefaultUi.regression.test.tsx` — Create

*(Total: 130 files across 3 strictly disjoint slices: 4 Create, 126 Modify; 0 overlap between slices.)*

---

## Risks Ranked

1. **High — Partial `useStore` mocks in unit tests crashing when newly reading `s.locale`**: Tests such as `MessagePlatformsPanel.test.tsx:7` mock `useStore` without a `locale` field. **Mitigation**: Always read `useStore((s) => s.locale) ?? DEFAULT_LOCALE` (or accept optional `locale = DEFAULT_LOCALE` prop) in every touched component.
2. **High — Breaking `locale: 'zh-CN'` integration tests by replacing strings instead of branching**: Over 25 tests explicitly pass `locale: 'zh-CN'` (e.g. `AIDock.history-input.test.tsx`, `Sidebar.runProgress.test.tsx`, `DownloadsModal.test.tsx`). **Mitigation**: Follow `D-019` (`locale === 'zh-CN' ? zh : en`) for all Group B1 components and never loosen assertions.
3. **High — `AIDock.tsx:5775,5800` imperative query breaking when `UserMessageEditor` `aria-label` changes**: **Mitigation**: Add `data-ugs-user-message-editor="true"` to `UserMessageEditor.tsx` and query that attribute in `AIDock.tsx` while keeping locale-aware `aria-label`.
4. **Medium — `messageText.ts` / `StatusBar.tsx` failing to strip English route/timing headers**: **Mitigation**: Update regexes in `messageText.ts:8` and `StatusBar.tsx:67` to match both `Route:`/`Model:`/`Elapsed` and `路由：`/`模型：`/`耗时`, covered by `messageText.test.ts`.
5. **Medium — `sampleSessions.ts` or `pluginStoreTranslation.ts` regressing when `DEFAULT_LOCALE` changes**: **Mitigation**: Fix both explicitly in Slice 1 and lock behavior with unit tests in `app/src/lib/i18n.test.ts`.
6. **Low — Stale `ultragamestudio.locale.v1 = 'zh-CN'` on developer Macs**: **Mitigation**: Bump key to `ultragamestudio.locale.v2` in `composerStorage.ts` and `index.html`, defaulting to `'en-US'` until user explicitly selects another language in Settings.

---

## Test Plan & Focused Toolsets

- **Verification commands (`<TEST_CMD>` & integrity gates)**:
  - `cd app && node check-i18n.cjs` *(must report `en-US: 1642 keys`, 0 missing keys vs `zh-CN`)*
  - `cd app && npm run typecheck`
  - `cd app && npm run test`
  - `cd app && npm run lint`
  - `cd app && npm run check:prompt-lock`
  - `cd app && npm run check:built-in-workflows`
  - `cd app/src-tauri && cargo check && cargo test`
- **New tests to add**:
  - `app/src/lib/i18n.test.ts`: asserts `DEFAULT_LOCALE === 'en-US'`, `en-US` has 0 missing keys vs `zh-CN`, 0 CJK (`[\u4e00-\u9fff]`) and 0 Vietnamese diacritics inside `UI_FULL['en-US']`, `t('ja-JP', <key missing in ja-JP>)` falls back to `'en-US'`, `systemLocale()` returns `'en-US'` for `'vi-VN'`/`'en-US'`/undefined `navigator`, `languageAdaptationPrompt('en-US')` is English, `samplePromptGroups` localizes cleanly to both `'en-US'` and `'zh-CN'`, and `pluginStoreTranslation` guesses `'zh-CN'` for target `'en-US'`.
  - `app/src/lib/composerStorage.test.ts`: verifies `loadLocale()` defaults to `'en-US'` even when stale `ultragamestudio.locale.v1 = 'zh-CN'` exists, and round-trips explicit `saveLocale('zh-CN')` / `saveLocale('en-US')` under `ultragamestudio.locale.v2`.
  - `app/src/panels/EnglishDefaultUi.regression.test.tsx`: renders key default-locale (`en-US`) views (`TitleBarLayout`, `Sidebar`, `DownloadsModal`, `MessagePlatformsPanel`, `PluginStorePanel`, `ProjectRunToolbar`, `ImageComparePane`, `ToolCatalogPanel`) and asserts 0 leaked CJK (`[\u4e00-\u9fff]`) or Vietnamese diacritics in rendered textContent and `aria-label`/`title` attributes.
- **Updated tests**: `ImageComparePane.test.tsx`, `reskinCompare.test.ts`, `reskinCostGuard.test.ts`, `tamiSkill.test.ts` (asserting Vietnamese regexes still match), `AgentUsage.test.tsx`, `ModelRankings.test.tsx`, `ProviderUsage.test.tsx`, `MemoryReviewCard.test.tsx`, `SkillLearningPanel.test.tsx`, `TitleBar.test.tsx`, `ProjectRunToolbar.test.tsx`, `MessagePlatformsPanel.test.tsx`, `ToolCatalogPanel.test.tsx`, `DownloadsModal.test.tsx`, `FilePreviewDrawer.test.tsx`, `MainFilePreviewChat.test.tsx`, `MainFilePreviewScroll.test.tsx`, `DetachedFilePreviewWindow.test.tsx`, `messageText.test.ts`, `temporaryChat/*.test.*`, and `useStore.{image,music,threeD,worldModel}-generation.test.ts`.
- **Live desktop UI check**: Not required by default per `D-015` (deterministic Vitest + `cargo test` gates); optional manual Tauri launch smoke test only if requested by owner.

---

## What We Will NOT Do

- Do NOT modify Group A already-localized files (`GameTeamPanel.tsx`, `VisionModelSettings.tsx`, `controls.tsx`, etc.) or strip `'zh-CN'` support from Settings / `i18n.ts`.
- Do NOT remove or alter Vietnamese intent detection regexes in `app/src/lib/tamiSkill.ts:10-13` or Chinese slash-command regexes in `AIDock.tsx:6775-7534`.
- Do NOT rewrite Group B2 internal non-UI CJK files (48 non-UI Rust backend modules, internal AI prompt templates like `studioPrompt.ts`/`dynamicHarness.ts`, or non-image generation catalogs).
- Do NOT touch lockfiles (`app/package-lock.json`, `app/src-tauri/Cargo.lock`), `.env*`, `tami`, `flow-router`, or run Docker/local backend services.

---

## Execution Mode & Slices

- **Wave 1**: Execute **Slice 1** first (`neon-slice`), because Slices 2 & 3 import `DEFAULT_LOCALE = 'en-US'` and rely on complete `UI_FULL['en-US']`.
- **Wave 2 (Early-Start Parallelizable)**: Once Slice 1 passes `<TEST_CMD>`, **Slice 2** and **Slice 3** have 100% disjoint `Files Touched` and can execute in parallel via `neon-teamwork` (or sequentially via `neon-slice`).

### Slice 1 Brief — Core i18n Default, 34 Keys, `locale.v2` & PR #1 Vietnamese → English
- **owns**: The 31 files under `Files Touched -> Slice 1` (locale core, persistence, `index.html`/`main.tsx`, `DEFAULT_LOCALE` semantic fixes, default `locale` props, PR #1 Vietnamese copy, and their unit tests).
- **MUST NOT TOUCH**: Any Slice 2/3 files (`TitleBar.tsx`, `SidebarToggleButton.tsx`, `Sidebar.tsx`, `AIDock.tsx`, `DownloadsModal.tsx`, `FilePreviewDrawer.tsx`, `useStore.ts`, `app/src-tauri/**`), `app/src/lib/tamiSkill.ts` regexes, lockfiles.
- **DONE WHEN**: `cd app && node check-i18n.cjs` shows 0 missing `en-US` keys (1642/1642), `npm run typecheck`, `npm run test`, `npm run lint`, `npm run check:prompt-lock`, `npm run check:built-in-workflows` all pass with pasted output, and `i18n.test.ts` + `composerStorage.test.ts` + PR #1 tests pass.

### Slice 2 Brief — Main Shell, Chat Dock, Settings, Panels & Image Provider Catalog
- **owns**: The 30 files under `Files Touched -> Slice 2` (`App.tsx`, `TitleBar`, `SidebarToggleButton`, `Sidebar`, `AIDock`, `WorkspaceMainSurface`, `ProjectRunToolbar`, `ProjectFileTree`, `SettingsModal`, `ProjectSettingsModal`, `PluginStorePanel`, `MessagePlatformsPanel`/`messagePlatforms.ts`, `MemorySettings`/`MemoryLegacyConfirmation`, `UserMessageEditor`, `ChatRevisionControls`, `GeneratedArtifactsCard`, `MessageReferences`, `ToolCatalog*`, `ErrorBoundary`, `DetailsBlock`, `BrowserOpenButton`, `PreviewFloatingTools`, `imageGeneration.ts`, and their tests).
- **MUST NOT TOUCH**: Any Slice 1/3 files (`i18n.ts`, `DownloadsModal.tsx`, `AssetDetails.tsx`, `FilePreview*`, `temporaryChat/*`, `useStore.ts`, `generationActions.ts`, `app/src-tauri/**`), lockfiles.
- **DONE WHEN**: All 26 touched UI/catalog source files render clean English when `locale === 'en-US'` while keeping `locale === 'zh-CN'` branches working; `npm run typecheck`, `npm run test`, `npm run lint`, `npm run check:prompt-lock`, `npm run check:built-in-workflows` all pass with pasted output.

### Slice 3 Brief — Asset Hub, File Preview, Quick Chat, Store Visible Messages & Rust Tray/Windows
- **owns**: The 44 files under `Files Touched -> Slice 3` (`assetHubModel.ts`, `DownloadsModal`, `AssetDetails`, `FilePreview*`, `DetachedFilePreviewWindow`, `ImagePreviewPane`, `PreviewZoomControls`, `HtmlPreviewPane`, `PdfPreview`, `ModelViewer`, `Markdown`, `SmartLink`, `messageText`, `StatusBar`, `BrowserPane`, `temporaryChat/*`, `useStore.ts`, `generationActions.ts`, `app/src-tauri/src/{lib,preview_window,temporary_chat}.rs`, their tests, and `EnglishDefaultUi.regression.test.tsx`).
- **MUST NOT TOUCH**: Any Slice 1/2 files, non-UI Rust files outside the 3 listed `.rs` files, lockfiles.
- **DONE WHEN**: Asset Hub, File Preview, Quick Chat, visible store/generation notices, and Rust tray/window titles default to clean English; `EnglishDefaultUi.regression.test.tsx` proves 0 CJK/Vietnamese leakage under default `en-US`; `cd app && npm run typecheck && npm run test && npm run lint && npm run check:prompt-lock && npm run check:built-in-workflows` and `cd app/src-tauri && cargo check && cargo test` all pass with pasted output.

---

## Command Runbook

- **Wave 1 (Slice 1)**: `Use neon-slice to execute Slice 1 from docs/specs/2026-12-16-english-default-ui/SPEC.md.`
- **Wave 2 (Slices 2 & 3 in parallel)**: `Use neon-teamwork to execute Slices 2 and 3 from docs/specs/2026-12-16-english-default-ui/SPEC.md.` (or sequentially: `Use neon-slice to execute Slice 2 from docs/specs/2026-12-16-english-default-ui/SPEC.md.` then `Slice 3`).
- **Review (cross-model, fresh thread)**: `Use neon-review to audit the combined diff against docs/specs/2026-12-16-english-default-ui/SPEC.md and DECISIONS.md (verify with cd app && node check-i18n.cjs && npm run typecheck && npm run test && npm run lint && npm run check:prompt-lock && npm run check:built-in-workflows && cd src-tauri && cargo test).`
- **Fix (if Severity 1–2 > 0)**: `Use neon-fix to resolve the Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-16-english-default-ui/SPEC.md (test-first, verify with <TEST_CMD>).`
- **Ship (when Severity 1–2 = 0)**: `Use neon-ship to filter temporary files, update docs, and open a Draft PR.`
- **Merge & Cleanup (after Gate 2 approval)**: `Use neon-merge to merge into main, sync local, and clean up the worktree.`
