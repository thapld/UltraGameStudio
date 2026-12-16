# SPEC: Fix Remaining CJK UI Leaks, Auto-Title Prompt, Legacy History Display & Unassigned Skill Origin

- **Date**: 2026-12-16 | **Status**: Approved (Direct Owner Bugfix — 2026-12-16)
- **Decisions**: `DECISIONS.md` (`D-021`..`D-025`)
- **Spec Audit**: `Spec audit: NOT RUN (worker constraint — no subagents permitted in this dispatch)`

## Goal

Eliminate all remaining CJK leaks visible under default `en-US` in `thapld/UltraGameStudio` — specifically unassigned/default workspace display names (`未指定工作区`/`默认工作区`), Chinese-biased session auto-titling (`sessionTitleNaming.ts`), unguarded remote/runtime/runner status messages, and legacy stored Chinese status/timing lines rendered in English sessions — while fixing the Rust `"project origin requires frozen cwd"` error for unbound (`__unassigned__`) workspaces without breaking on-disk history compatibility or explicit `zh-CN` switching.

---

## Codebase Map & Top 3 Riskiest Files

1. `app/src/store/history/constants.ts:11-17` + `paths.ts:352,356,374` + `store.ts:358-368,739-741` — Persisted workspace buckets (`__default__`, `__unassigned__`) and Chinese fallback names (`默认工作区`, `未指定工作区`) kept intact on disk for path compatibility.
2. `app/src/lib/workspaceHistory.ts:1-55` — Pure workspace path helper module already imported by `WorkspaceListSelect`, `ProjectTabBar`, `Sidebar`, `ProjectFileTree`, `ProjectSettingsModal`; host for `formatWorkspaceDisplayName(name, locale)`.
3. `app/src/components/WorkspaceListSelect.tsx:65,151,182` + `ProjectTabBar.tsx:65,121,148` + `panels/Sidebar.tsx:334,1300,2341,2358,2366-2367,2646` + `ProjectFileTree.tsx:2199` + `ProjectSettingsModal.tsx:3592-3593,5585` + `MessagePlatformsPanel.tsx:148,152` + `MemoryLegacyConfirmation.tsx:39` + `SettingsModal.tsx:791-792` — Complete audited set of `workspace.name` render sites (`TitleBar.tsx`, `WorkspaceSelect.tsx`, `KnowledgeBaseSettings.tsx` verified not rendering `workspace.name`).
4. `app/src/store/sessionTitleNaming.ts:61-110` — Session auto-title system/user prompt builders currently written in Chinese even when `locale === 'en-US'`.
5. `app/src/components/ai/lib/messageText.ts:8-87` + `LazyMessageContent.tsx:79-80` + `MessageContent.tsx:60-62` + `AIDock.tsx:1914,8398` — Transcript header parsing, `turnTimingFromMessage`, and rich/plain message render pipeline for non-destructive legacy status normalization.
6. `app/src/store/remoteChatTurn.ts:108-129,165-179,367,523-525,806-809,861-1061` — Remote job route/timing/status/error messages currently unguarded against `options.locale`.
7. `app/src/runtime/types.ts:324-427` + `runtime/run-node.ts:49,72-74,86-90,100-104` + `runtime/failure.ts:182-207` + `store/useStore.ts:6741,13099-13135` — Pure workflow node lifecycle logs and `RunContext` locale propagation.
8. `app/src/components/MessagePlatformRunner.tsx:39,60` + `SkillLearningRecovery.tsx:37` — Only two remaining unguarded CJK `.tsx` components found in repo-wide scan of `app/src/components/` & `app/src/panels/`.
9. `app/src-tauri/src/skills/host.rs:318,346` + `service.rs:76-77` — Skill origin validation currently exempting only `"__default__"` (omitting `"__unassigned__"`), causing `"project origin requires frozen cwd"` when no workspace is selected.
10. `app/src/store/generationActions.ts` & `app/src/store/useStore.ts:8472,11883-11885,13325-13342,1946-1975` — Verified already guarded by `isZh` / `locale === 'zh-CN'` from PR #2 (`generationActions.ts:1482-1484,1817-1819,2007-2029,2109-2111,2611-2613,2644-2650,2873-2875,2896-2910,3183-3185,3485-3487`); no edits needed in `generationActions.ts`.

**Top 3 Riskiest Files (`path:line`)**:
1. `app/src-tauri/src/skills/host.rs:318-366` & `app/src-tauri/src/skills/service.rs:67-78` — Relaxing `cwd` checks too broadly would violate project-workspace skill isolation; MUST exempt ONLY `matches!(origin.workspace_id.as_str(), "__default__" | "__unassigned__")` when `origin.cwd.is_none()`, keeping `history_session` verification (`host.rs:356-366`) and mandatory frozen `cwd` for all real project workspaces intact.
2. `app/src/components/ai/lib/messageText.ts:40-87` & `LazyMessageContent.tsx:79-80` & `MessageContent.tsx:60-62` — `AIDock.derivations.test.tsx:13` wraps `renderMessageText(text)` with a 1-arg spy, and `MessageContent` / `SkillLearningRecovery` tests use partial `useStore` mocks without `getState` or `locale`; normalization MUST keep `renderMessageText`'s 1-arg compatibility, use `useLocale()`, anchor replacements strictly to line starts, and never mutate persisted history JSON.
3. `app/src/runtime/failure.ts:182-207` & `app/src/store/remoteChatTurn.ts:165-179` — `app/src/runtime/failure.test.ts:11,22,30,43` calls `failureTitle(failure)` with no `locale` arg expecting Chinese strings, and `remoteChatTurn.test.ts:53-88` tests `buildRemoteRouteLabel`; preserve `failureTitle`'s no-arg backward compatibility while explicitly testing both `en-US` and `zh-CN` in `run-node.test.ts` and `remoteChatTurn.test.ts`.

---

## Design Contracts & Exact Changes

### 1. Workspace Display Mapping (`D-021`)
- **Do NOT modify** `app/src/store/history/constants.ts`, `paths.ts`, or `store.ts` (disk paths and legacy persisted records stay 100% compatible).
- Add `formatWorkspaceDisplayName(name: string, locale: Locale = DEFAULT_LOCALE): string` in `app/src/lib/workspaceHistory.ts`:
  - If `locale === 'zh-CN'`, return `name`.
  - If `name === UNASSIGNED_WORKSPACE_NAME` (`'未指定工作区'`), return `'No workspace'`.
  - If `name === DEFAULT_WORKSPACE_NAME` (`'默认工作区'`), return `'Default workspace'`.
  - Otherwise return `name` unchanged.
- Wire `formatWorkspaceDisplayName(..., locale)` across all verified `workspace.name` display sites:
  - `app/src/components/WorkspaceListSelect.tsx:65,151,182` — trigger `label`, option `title`, option text.
  - `app/src/panels/Sidebar.tsx:334,1300,2341,2366-2367,2646` — `sessionMatchesSearch` (match both raw `workspace.name` and formatted display name so searching `"No workspace"` matches), `alreadyExists` alert, group header `title` & text, remove-history confirm dialog `{name}`. Also fix full-width colon at `Sidebar.tsx:2358` (`${projectState.label}${isZh ? '：' : ': '}${projectState.detail}`).
  - `app/src/components/ProjectTabBar.tsx:65,121,148` — `alreadyExists` alert, tab `title`, tab label.
  - `app/src/panels/ProjectFileTree.tsx:2199` — active workspace header label.
  - `app/src/panels/ProjectSettingsModal.tsx:3592-3593,5585` — read-only primary workspace name display & modal heading (keep `setProjectNameDraft` at `3600` & rename comparison at `2270` on raw `record?.name ?? workspace.name` so opening settings does not spuriously rename sentinel workspaces).
  - `app/src/panels/MessagePlatformsPanel.tsx:148,152` — notification/message project `<option>` labels.
  - `app/src/panels/settings/MemoryLegacyConfirmation.tsx:39` — original project `<option>` label.
  - `app/src/panels/SettingsModal.tsx:791-792` — remote project banner name.

### 2. Session Auto-Title Prompts (`D-022`)
- `app/src/store/sessionTitleNaming.ts:61-110`:
  - Export `sessionTitleNamingSystem(locale: Locale, hasAssistantText: boolean): string` and `sessionTitleNamingPrompt(args: { userText: string; assistantText?: string; userImageCount?: number; locale?: Locale }): string`.
  - When `locale === 'zh-CN'`, preserve the exact existing Chinese system and user prompts.
  - When `locale !== 'zh-CN'`, emit 100% English prompts (0 CJK characters):
    - System prompt instructs: concise plain title (at most 10 words), ignore file/screenshot paths and logs, no punctuation/quotes/Markdown/explanation, output only the title, write in the same language as the user input (e.g., Vietnamese for `"Xin chào"`, English for English) or English if unclear, and **never** translate non-Chinese input into Chinese.
    - User prompt uses English labels (`User input:`, `Attached user images: N image(s) or screenshot(s).`, `(The user uploaded images or screenshots without text)`, `Infer the user intent and output a short title:`, `First user message:`, `First assistant reply:`, `Output a short title:`).
  - `generateSessionTitle` (`line 126`) passes `args` (which includes `locale`) to `sessionTitleNamingPrompt(args)`.

### 3. Legacy Stored History Display & Remaining New-Message Emitters (`D-023`, `D-024`)
- **Legacy Stored History Display (render-only, zero disk writes)**:
  - `app/src/components/ai/lib/messageText.ts`:
    - Export `normalizeTimingLine(line: string, locale: Locale = DEFAULT_LOCALE): string`: returns `line` when `locale === 'zh-CN'`; otherwise replaces ` · 耗时 ` → ` · Elapsed `.
    - Update `turnTimingFromMessage(message, locale = DEFAULT_LOCALE)` (`lines 71-72`): return `normalizeTimingLine(fromText, locale)` when `fromText` is non-empty.
    - Export `normalizeLegacyStatusText(text: string, locale: Locale = DEFAULT_LOCALE): string`: returns `text` verbatim when `locale === 'zh-CN'` or `!text`; otherwise applies line-anchored replacements only:
      - `/^⟳\s*生成中(?:\.{3}|…)/gm` → `'⟳ Generating…'`
      - `/^[✗×]\s*调用失败\s*[:：]/gm` → `'✗ Call failed:'`
      - `/^⚙\s*路由：/gm` → `'⚙ Route: '`, `/^⚙\s*模型：/gm` → `'⚙ Model: '`, and ` · 模型：` → `' · Model: '` on lines starting with `⚙ `
      - `/^(⏱[^\n]*?) · 耗时 /gm` → `'$1 · Elapsed '`
  - `app/src/components/ai/LazyMessageContent.tsx:79-80`: read `const locale = useLocale();` and apply `normalizeLegacyStatusText(..., locale)` to both `body` and `plain` (keeping `renderMessageText(text)` 1-arg call unchanged).
  - `app/src/components/ai/MessageContent.tsx:60-62`: read `const locale = useLocale();` and normalize `text` with `normalizeLegacyStatusText(text, locale)` before `segmentMessage` and `answerActionText` (idempotent when already normalized by `LazyMessageContent`; also covers direct `MessageContent` callers like `ScheduledTasksPanel.tsx`).
  - `app/src/panels/AIDock.tsx:1914`: localize upload error separator `${prefix}${locale.startsWith("zh") ? "：" : ": "}${detail}`.
- **Remaining Unguarded New-Message Emitters**:
  - `app/src/store/remoteChatTurn.ts`: branch on `isZh = options.locale === 'zh-CN'` for `statusLabel(status, locale)` (`108-129`), `buildRemoteRouteLabel({ ..., locale = DEFAULT_LOCALE })` (`165-179`: `'Remote project'` vs `'云端项目'`), `clipRemoteFinalOutput(text, locale)` (`367`), `remoteErrorTextForJob(job, logs, locale)` (`523-525`), `render(body)` (`806-809`: `· Elapsed ` / `⚙ Route: ` vs `· 耗时 ` / `⚙ 路由：`), and job lifecycle/error notices (`861, 869, 872-873, 904, 932, 941, 944, 1023, 1048, 1061`).
  - `app/src/runtime/types.ts:324+`: add optional `locale?: string` to `RunContext` (keeps `runtime/` pure without importing React/Zustand/i18n).
  - `app/src/runtime/failure.ts:182-207`: add optional `locale?: string` parameter to `failureTitle(failure, locale)` (when `locale === undefined || locale === 'zh-CN'`, keep exact existing Chinese titles so `failure.test.ts` stays compatible; when `locale` is non-Chinese, return English failure titles).
  - `app/src/runtime/run-node.ts:49,72-74,86-90,100-104`: branch on `const isZh = context.locale === 'zh-CN'` (defaulting to English when `'en-US'` or omitted) for Started / Finished / Elapsed / Retrying / Failed log lines, passing `context.locale ?? 'en-US'` to `failureTitle`.
  - `app/src/store/useStore.ts:6741,13106`: localize `chatWorkflow` title for scheduled/messaging sessions (`'Scheduled task'` / `'Messaging session'` when `!isZh`) and pass `locale: state.locale ?? DEFAULT_LOCALE` in `buildGuiRunContext`.
  - `app/src/components/MessagePlatformRunner.tsx:39,60`: localize `'UGS 处理失败：'` → `'UGS request failed: '` and fallback session title `'会话'` → `'Session'` using `(typeof useStore.getState === 'function' ? useStore.getState()?.locale : undefined) ?? DEFAULT_LOCALE`.
  - `app/src/components/SkillLearningRecovery.tsx:37`: localize `'无法核对中断复盘的写入记录，尚未重跑：'` → `'Unable to verify write records from the interrupted skill review; not re-run: '` using the same partial-mock-safe locale lookup.

### 4. Rust Unassigned Workspace Skill Origin Fix (`D-025`)
- `app/src-tauri/src/skills/host.rs:318`: change `if origin.workspace_id == "__default__" && origin.cwd.is_none()` to `if matches!(origin.workspace_id.as_str(), "__default__" | "__unassigned__") && origin.cwd.is_none()`.
- `app/src-tauri/src/skills/service.rs:76`: change `None if origin.workspace_id == "__default__" => None,` to `None if matches!(origin.workspace_id.as_str(), "__default__" | "__unassigned__") => None,`.
- Mirrors `isDefaultWorkspaceAlias` (`app/src/store/history/store.ts:739-741`), keeps global-only skill scope (`cwd: None`), retains persisted session ownership verification (`host.rs:356-366`), and keeps mandatory frozen `cwd` enforcement for all real project workspaces.

---

## Files Touched

### Slice 1 — Workspace Display Mapping & Legacy History Render Normalization (18 files: 1 Create, 17 Modify)
- `app/src/lib/workspaceHistory.ts` — Modify
- `app/src/lib/workspaceHistory.test.ts` — Create
- `app/src/components/WorkspaceListSelect.tsx` — Modify
- `app/src/components/WorkspaceListSelect.test.tsx` — Modify
- `app/src/components/ProjectTabBar.tsx` — Modify
- `app/src/panels/Sidebar.tsx` — Modify
- `app/src/panels/ProjectFileTree.tsx` — Modify
- `app/src/panels/ProjectSettingsModal.tsx` — Modify
- `app/src/panels/MessagePlatformsPanel.tsx` — Modify
- `app/src/panels/settings/MemoryLegacyConfirmation.tsx` — Modify
- `app/src/panels/SettingsModal.tsx` — Modify
- `app/src/panels/AIDock.tsx` — Modify
- `app/src/components/ai/lib/messageText.ts` — Modify
- `app/src/components/ai/lib/messageText.test.ts` — Modify
- `app/src/components/ai/LazyMessageContent.tsx` — Modify
- `app/src/components/ai/MessageContent.tsx` — Modify
- `app/src/components/ai/MessageContent.test.tsx` — Modify
- `app/src/panels/EnglishDefaultUi.regression.test.tsx` — Modify

### Slice 2 — Auto-Title Prompts, Runtime/Remote/Runner Status Localization & Rust Unassigned Skill Origin (15 files: 2 Create, 13 Modify)
- `app/src/store/sessionTitleNaming.ts` — Modify
- `app/src/store/sessionTitleNaming.test.ts` — Create
- `app/src/store/remoteChatTurn.ts` — Modify
- `app/src/store/remoteChatTurn.test.ts` — Modify
- `app/src/runtime/types.ts` — Modify
- `app/src/runtime/failure.ts` — Modify
- `app/src/runtime/run-node.ts` — Modify
- `app/src/runtime/run-node.test.ts` — Create
- `app/src/store/useStore.ts` — Modify
- `app/src/components/MessagePlatformRunner.tsx` — Modify
- `app/src/components/MessagePlatformRunner.test.ts` — Modify
- `app/src/components/SkillLearningRecovery.tsx` — Modify
- `app/src/components/SkillLearningRecovery.test.tsx` — Modify
- `app/src-tauri/src/skills/host.rs` — Modify
- `app/src-tauri/src/skills/service.rs` — Modify

*(Total: 33 files across 2 strictly disjoint slices: 3 Create, 30 Modify; 0 file overlap.)*

---

## Risks Ranked

1. **High — Security regression in Rust skill origin validation (`host.rs:318`, `service.rs:76`)**: Over-broadly waiving `cwd` would allow a real project workspace to bypass frozen-path validation. **Mitigation**: Restrict exemption strictly to `matches!(origin.workspace_id.as_str(), "__default__" | "__unassigned__") && origin.cwd.is_none()`, keep `history_session` checks intact, and add negative Rust tests proving real project workspaces with `cwd: None` are still rejected.
2. **High — Partial `useStore` mocks crashing in `SkillLearningRecovery.test.tsx` or `MessageContent` tests**: `SkillLearningRecovery.test.tsx:9-12` mocks `useStore` as a plain function without `getState`. **Mitigation**: Guard `typeof useStore.getState === 'function'` in `SkillLearningRecovery.tsx` / `MessagePlatformRunner.tsx` and use `useLocale()` in `MessageContent.tsx` / `LazyMessageContent.tsx`.
3. **Medium — Over-eager legacy status replacement corrupting user prose**: Replacing `生成中` or `耗时` mid-sentence could alter user quotes or translations. **Mitigation**: Anchor all regexes in `normalizeLegacyStatusText` to line-start system markers (`^⟳\s*生成中`, `^[✗×]\s*调用失败`, `^⚙\s*路由：`, `^⏱[^\n]* · 耗时 `) and skip completely when `locale === 'zh-CN'`.
4. **Medium — Breaking existing `zh-CN` or spy-based tests (`AIDock.derivations.test.tsx:13`, `failure.test.ts`, `WorkspaceListSelect.test.tsx`)**: **Mitigation**: Keep `renderMessageText(text)` 1-arg signature intact, keep `failureTitle(failure)` no-arg default backward-compatible, and preserve `zh-CN` branches everywhere.
5. **Low — Renaming sentinel workspaces in `ProjectSettingsModal`**: Pre-filling rename draft with `'No workspace'` could trigger an unintended rename save. **Mitigation**: Apply `formatWorkspaceDisplayName` only to read-only display headings/labels (`3592-3593`, `5585`), keeping raw `record?.name ?? workspace.name` for draft initialization (`3600`) and equality checks (`2270`).

---

## Test Plan & Focused Toolsets

- **Verification commands (`<TEST_CMD>` & integrity gates)**:
  - `cd app && node check-i18n.cjs`
  - `cd app && npm run typecheck`
  - `cd app && npm run cli:build`
  - `cd app && npm run check:prompt-lock`
  - `cd app && npm run check:built-in-workflows`
  - `cd app && npx eslint <modified-ts-tsx-files>` *(targeted ESLint; also run `npm run lint` if baseline is clean)*
  - `cd app && npm run test`
  - `cd app/src-tauri && cargo check && cargo test skills::` *(and full `cargo test`)*
- **New & expanded tests**:
  - `app/src/lib/workspaceHistory.test.ts` (Create): `formatWorkspaceDisplayName` for `'未指定工作区'` → `'No workspace'`, `'默认工作区'` → `'Default workspace'`, passthrough for custom project names, and verbatim Chinese preservation under `'zh-CN'`.
  - `app/src/components/WorkspaceListSelect.test.tsx` (Modify): renders `'No workspace'` / `'Default workspace'` under `'en-US'` and preserves `'未指定工作区'` under `'zh-CN'`.
  - `app/src/components/ai/lib/messageText.test.ts` (Modify): `turnTimingFromMessage` normalizes `· 耗时 ` → `· Elapsed ` under `'en-US'` and preserves `· 耗时 ` under `'zh-CN'`; `normalizeLegacyStatusText` normalizes all 4 legacy prefix families under `'en-US'`, leaves mid-sentence Chinese prose untouched, and returns input verbatim under `'zh-CN'`.
  - `app/src/components/ai/MessageContent.test.tsx` (Modify): renders legacy Chinese status lines (`⟳ 生成中…`, `× 调用失败: ...`, `⚙ 路由：... · 模型：...`) in English under `'en-US'` and Chinese under `'zh-CN'` without mutating input strings.
  - `app/src/panels/EnglishDefaultUi.regression.test.tsx` (Modify): adds `WorkspaceListSelect` & `Sidebar` with `'未指定工作区'` / `'默认工作区'` AND `MessageContent` / `turnTimingFromMessage` with stored legacy Chinese history, asserting 0 CJK leaks under `en-US`.
  - `app/src/store/sessionTitleNaming.test.ts` (Create): verifies `sessionTitleNamingSystem`, `sessionTitleNamingPrompt`, and `generateSessionTitle` emit 0 CJK chars in `en-US` (including `"Xin chào"` prompt, with/without assistant reply, with images) and preserve Chinese prompts in `zh-CN`.
  - `app/src/store/remoteChatTurn.test.ts` (Modify): verifies `buildRemoteRouteLabel` and `startRemoteChatTurn` timing/route/status lines in `en-US` vs `zh-CN`.
  - `app/src/runtime/run-node.test.ts` (Create): verifies `runSingleNode` emits English Started/Finished/Elapsed/Retrying/Failed logs in `en-US` (and omitted locale) and Chinese logs in `zh-CN`.
  - `app/src/components/MessagePlatformRunner.test.ts` & `SkillLearningRecovery.test.tsx` (Modify): verifies localized English default vs `zh-CN` failure/fallback messages.
  - `app/src-tauri/src/skills/host.rs` & `service.rs` (Modify): Rust unit tests proving `"__unassigned__"` with `cwd: None` succeeds against a persisted session (global-only scope) while non-alias project workspaces with `cwd: None` still fail with `"project origin requires frozen cwd"` / `"workspace requires a frozen cwd"`.
- **Live desktop UI check**: Not required by default per `D-015`; deterministic Vitest + `cargo test` gates are the primary acceptance barrier.

---

## What We Will NOT Do

- Do NOT modify on-disk workspace sentinel constants or path generation (`app/src/store/history/constants.ts`, `paths.ts`, `store.ts`) or rewrite stored history JSON files on disk.
- Do NOT touch `app/src/store/generationActions.ts` (all visible status lines verified already guarded by `isZh` in PR #2) or internal non-UI AI system prompts (`studioPrompt.ts`, `dynamicHarness.ts`, `gameExperts.ts`) per `D-020`.
- Do NOT remove `'zh-CN'` support or loosen any existing test assertions.
- Do NOT touch lockfiles (`app/package-lock.json`, `app/src-tauri/Cargo.lock`), `.env*`, external repos (`tami`, `flow-router`), or run Docker/local backend services.

---

## Execution Mode & Slices

- **Early-Start Parallelizable (Wave 1)**: **Slice 1** and **Slice 2** have 100% disjoint `Files Touched` and zero cross-slice build or type dependencies. They can execute in parallel via `neon-teamwork` or sequentially via `neon-slice`.

### Slice 1 Brief — Workspace Display Mapping & Legacy History Render Normalization
- **owns**: The 18 files listed under `Files Touched -> Slice 1` (`workspaceHistory.{ts,test.ts}`, `WorkspaceListSelect.{tsx,test.tsx}`, `ProjectTabBar.tsx`, `Sidebar.tsx`, `ProjectFileTree.tsx`, `ProjectSettingsModal.tsx`, `MessagePlatformsPanel.tsx`, `MemoryLegacyConfirmation.tsx`, `SettingsModal.tsx`, `AIDock.tsx`, `messageText.{ts,test.ts}`, `LazyMessageContent.tsx`, `MessageContent.{tsx,test.tsx}`, `EnglishDefaultUi.regression.test.tsx`).
- **MUST NOT TOUCH**: Any Slice 2 files (`sessionTitleNaming.ts`, `remoteChatTurn.ts`, `runtime/*`, `useStore.ts`, `MessagePlatformRunner.tsx`, `SkillLearningRecovery.tsx`, `app/src-tauri/**`), `app/src/store/history/{constants,paths,store}.ts`, `generationActions.ts`, lockfiles.
- **DONE WHEN**: `formatWorkspaceDisplayName` maps `未指定工作区`/`默认工作区` to English across all 8 UI files without breaking `zh-CN`; `turnTimingFromMessage` and `LazyMessageContent`/`MessageContent` normalize legacy Chinese status/timing prefixes in `en-US` without mutating history; `EnglishDefaultUi.regression.test.tsx` + all new/updated Slice 1 unit tests, `cd app && node check-i18n.cjs && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && npm run test` and targeted ESLint pass with pasted output.

### Slice 2 Brief — Auto-Title Prompts, Runtime/Remote/Runner Status Localization & Rust Unassigned Skill Origin
- **owns**: The 15 files listed under `Files Touched -> Slice 2` (`sessionTitleNaming.{ts,test.ts}`, `remoteChatTurn.{ts,test.ts}`, `runtime/{types,failure,run-node,run-node.test}.ts`, `useStore.ts`, `MessagePlatformRunner.{tsx,test.ts}`, `SkillLearningRecovery.{tsx,test.tsx}`, `app/src-tauri/src/skills/{host,service}.rs`).
- **MUST NOT TOUCH**: Any Slice 1 files, `app/src/store/history/*`, `generationActions.ts`, other Rust files outside `skills/{host,service}.rs`, lockfiles.
- **DONE WHEN**: `sessionTitleNaming.ts` emits 0 CJK in `en-US` prompts (verified for `"Xin chào"`); `remoteChatTurn.ts`, `run-node.ts`, `useStore.ts`, `MessagePlatformRunner.tsx`, and `SkillLearningRecovery.tsx` localize status/error outputs for `en-US` while preserving `zh-CN`; `skills/{host,service}.rs` accept `"__unassigned__"` with `cwd: None` while still rejecting real project workspaces without `cwd`; `cd app && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && npm run test`, targeted ESLint, and `cd app/src-tauri && cargo check && cargo test` all pass with pasted output.

---

## Command Runbook

- **Wave 1 (Parallel Disjoint)**: `Use neon-teamwork to execute Slices 1 and 2 from docs/specs/2026-12-16-fix-remaining-cjk-ui/SPEC.md.` (or sequentially: `Use neon-slice to execute Slice 1 from docs/specs/2026-12-16-fix-remaining-cjk-ui/SPEC.md.` then `Slice 2`).
- **Review (cross-model, fresh thread)**: `Use neon-review to audit the combined diff against docs/specs/2026-12-16-fix-remaining-cjk-ui/SPEC.md and DECISIONS.md (verify with cd app && node check-i18n.cjs && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && npm run test && cd src-tauri && cargo test).`
- **Fix (if Severity 1–2 > 0)**: `Use neon-fix to resolve the Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-16-fix-remaining-cjk-ui/SPEC.md (test-first, verify with <TEST_CMD>).`
- **Ship (when Severity 1–2 = 0)**: `Use neon-ship to filter temporary files, update docs, and open a Draft PR.`
- **Merge & Cleanup (after Gate 2 approval)**: `Use neon-merge to merge into main, sync local, and clean up the worktree.`
