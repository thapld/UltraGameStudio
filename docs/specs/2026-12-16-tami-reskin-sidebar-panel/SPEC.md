# SPEC: Visual `Tami Reskin` Sidebar Panel

- **Status:** `Approved (Gate 1 — 2026-12-16)`
- **Date:** `2026-12-16`
- **Branch:** `feat/tami-reskin-panel`
- **Owner Decisions Referenced:** `D-001`–`D-038` (locked)
- **Strict Scope:** `thapld/UltraGameStudio` only (`D-002`); zero local containers/services; zero edits to `tami` or `flow-router`.

---

## 1. Goal

Add a dedicated, visual **`Tami Reskin`** entry to the UltraGameStudio Sidebar that opens a full-height studio panel for end-to-end Tami Art Set reskinning—browsing games and Art Sets, pulling original slots into `.tami-reskin/`, configuring style prompts/reference images/extract-style/provider, running single-slot Pilot with inline `ImageComparePane` inspection, executing Cost-Guarded cancellable Batch reskin with Vision Auto-QA, and publishing safely to a Tami **Draft** Art Set with Diff Preview.

---

## 2. Codebase Map (`≤ 10` lines) & Top 3 Riskiest Files

```text
app/src/components/MainSurface.tsx          Surface union & MainSurfaceContext (shared by Sidebar + WorkspaceMainSurface)
app/src/panels/Sidebar.tsx                  Primary left <nav> buttons + SettingsModal host (:601-602, :2093-2132, :2556-2558)
app/src/components/WorkspaceMainSurface.tsx Full-height surface switcher preserving hidden chat draft (:24-82)
app/src/panels/SettingsModal.tsx            Global settings modal with tab='tami'|'imageGeneration'|'visionModel' (:501-555, :673)
app/src/lib/tamiClient.ts                   Native Tami REST client (listGames, listArtSets, listArtSlotsWithReport, clone/create/upload/preview)
app/src/lib/tamiSettings.ts                 OS-keychain Tami config (loadTamiSettings, tamiSettingsReady, no plaintext key)
app/src/lib/tamiReskinOrchestrator.ts       ReskinFsAdapter + pull/extractStyle/pilot/batch/publish pipeline (:37-1002)
app/src/lib/reskinCostGuard.ts              Mandatory batch Cost Guard (estimateReskinCost, assertReskinCostGuard)
app/src/components/ai/ImageComparePane.tsx  Before/After slider, Onion-Skin 0/50/100%, Side-by-Side, Pixel-Grid >=4x, WxH badge
app/src-tauri/src/lib.rs                    Tauri IPC invoke_handler registration (:26660-26816) + module declarations (:15-47)
```

### Top 3 Riskiest Files
1. `app/src-tauri/src/tami_reskin_fs.rs` *(Create, wired in `app/src-tauri/src/lib.rs:47,26815`)* — New desktop filesystem IPC surface; any path-canonicalization, symlink, or size-cap bug could allow read/write outside `<rootDir>/.tami-reskin/`.
2. `app/src/lib/tamiReskinOrchestrator.ts:592-854` — Core generation/QA/batch loop shared with `ugs tami` CLI; adding `onProgress`, `signal`, `referenceImageDataUrls`, and `continueOnError` must preserve CLI backward compatibility, `removeBackground: false` (`D-003`), and Cost Guard enforcement (`reskinCostGuard.ts:133-170`).
3. `app/src/panels/Sidebar.tsx:2093-2132,2556-2558` & `app/src/panels/SettingsModal.tsx:673-674` — High-traffic shell components tested by `EnglishDefaultUi.regression.test.tsx`, `WorkspaceMainSurface.test.tsx`, and 6+ `SettingsModal.*.test.tsx` suites; changes must remain strictly backward-compatible and emit 0 CJK under `en-US`.

---

## 3. Architecture & Security Model

### 3.1 Tami CMS & Desktop Hardening Invariants (Non-Negotiable)
- **Auth & Headers (`D-004`, `D-007`, `D-028`):** Use existing `TamiClient` (`Authorization: Bearer tami_sk_...`, never send `X-Tenant`, never send `Authorization` on `/a/*` or CDN image downloads). Credentials stay exclusively in OS keychain (`tami.credentials.v1`, `generation.providerKeys.v1`); never persist secrets to `manifest.json`, `localStorage`, or logs (`redactTamiSecrets` on all displayed errors).
- **Trap #1 Empty Slot Filtering (`D-004`):** Pull uses `listArtSlotsWithReport(setId)` and keeps only slots with non-empty `slot.key`, `present === true`, `bytes > 0`, and non-empty `previewUrl`; UI displays `pulled N slots (skipped M empty)`.
- **Layout, Size & No-BG-Removal Lock (`D-003`):** Every Pilot and Batch generation call hard-locks `removeBackground: false`, `reskinMode: true`, `size: "${wantW||actualW}x${wantH||actualH}"`, and places the pulled original slot image at `referenceImages[0]` (`[originalSlotDataUrl, ...styleRefDataUrls]`).
- **Mandatory Cost Guard:** UI NEVER calls `orchestrator.batch(...)` directly for `slotCount > 1`. Clicking **Apply to All / Selected** always opens `TamiCostGuardModal` powered by `estimateReskinCost(...)`. Only explicit user confirmation passes `confirmed: true` to `orchestrator.batch(...)` (which independently re-asserts `assertReskinCostGuard`).
- **Safe Draft Publish Only (`D-004`, `D-008`, Gate 2):** Publish defaults to CoW clone (`cloneArtSet` when a source/active set exists, otherwise `createDraftArtSet`), uploads only reskinned slots, fetches `previewArtSet`, and renders a **Diff Preview** with an `Activated: No (Draft Only)` badge. **Zero live-activation buttons or `activateArtSet` calls exist in this panel.**
- **Local Image Preview Without Scope 403s:** Slot thumbnails and `ImageComparePane` (`beforeSrc`, `afterSrc`) load local `.tami-reskin/` files via `ReskinFsAdapter.readBinary` → `data:image/<mime>;base64,...` (using `orchestrator.readSlotDataUrl`), avoiding Tauri asset-protocol scope 403s and keeping jsdom tests deterministic.
- **User-Picked Style Reference Images:** Picked via existing `pickFile()` (`app/src/lib/folderPicker.ts:56`) + `readLocalFileForUpload(path)` (`app/src/lib/tauri.ts:1997`, which enforces `LOCAL_FILE_UPLOAD_LIMIT` in Rust), with `<input type="file" accept="image/*" />` fallback in non-Tauri browser dev mode. Capped at **4 reference images** per run.

### 3.2 Rust `.tami-reskin` Filesystem Sandbox (`tami_reskin_fs.rs`)
All 5 commands run on `tauri::async_runtime::spawn_blocking` and independently enforce containment (never trusting JS):
1. **Path Rejection:** Reject empty `root_dir`, NUL bytes, or `Component::ParentDir` (`..`) in `root_dir`/`rel_path`; reject `RootDir`/`Prefix`/`ParentDir` in `rel_path` (subpath inside `.tami-reskin/` only; empty `rel_path` allowed only for `mkdir`).
2. **Symlink Escape Prevention:** Canonicalize `root_dir` (creating missing leaf dirs only under a verified non-symlink ancestor for `mkdir`/`write_*`); verify `<canonical_root>/.tami-reskin` is not a symlink (`symlink_metadata`) before canonicalizing `base`; walk every existing `rel_path` segment rejecting `is_symlink()`; assert resolved canonical target/parent `starts_with(&base)`.
3. **Payload Caps:** `MAX_RESKIN_TEXT_BYTES = 4 MB` (`manifest.json`); `MAX_RESKIN_BINARY_BYTES = 24 MB` (`tamiClient.ts:5`). Enforced before read (`metadata.len()`) and before base64 decode/write.
4. **Atomic Writes:** Write sibling temp file (`.ugs-tmp-<pid>-<seq>`) and rename into place so crashes/cancels never corrupt files.
5. **English IPC Error Codes (`D-033`):** `TAMI_RESKIN_FS_PATH_ESCAPE`, `TAMI_RESKIN_FS_SYMLINK_BLOCKED`, `TAMI_RESKIN_FS_SIZE_LIMIT`, `TAMI_RESKIN_FS_INVALID_BASE64`, `TAMI_RESKIN_FS_IO`.

### 3.3 Workspace Directory Resolution & Settings Deep-Link
- **Storage Directory (`D-035`):** On panel load, if the user has not chosen a custom folder, resolve default storage per selected game via `resolveDefaultTamiReskinDir(gameSlug)` → `<ensureDefaultWorkspaceDir()>/tami-reskin/<safeGameSlug>` (isolating each game's `.tami-reskin/manifest.json`). Clicking **`Change Folder`** calls `pickFolder()` and binds `<chosenDir>/.tami-reskin/`. In non-Tauri browser dev mode, fall back cleanly to `createMemoryReskinFs()` with an inline *"Session memory only (desktop required to persist files)"* indicator.
- **Settings Deep-Link (`D-038`):** `MainSurfaceContext` adds `pendingSettingsTab`, `openSettings(tab)`, `clearPendingSettingsTab()`, `settingsVersion`, and `notifySettingsClosed()`. `Sidebar.tsx` opens `<SettingsModal initialTab={pendingSettingsTab} ... />` and bumps `settingsVersion` on close; `TamiReskinPanel` receives `onOpenSettings` and `settingsVersion` props and automatically reloads `loadTamiSettings()`, `loadImageGenerationSettings()`, and `resolveVisionModelRoute(...)` when `settingsVersion` increments.

---

## 4. Interfaces & Contracts

### 4.1 Rust Tauri Commands (`app/src-tauri/src/tami_reskin_fs.rs`)
```rust
#[tauri::command] pub async fn tami_reskin_fs_mkdir(root_dir: String, rel_path: String) -> Result<(), String>
#[tauri::command] pub async fn tami_reskin_fs_read_text(root_dir: String, rel_path: String) -> Result<Option<String>, String>
#[tauri::command] pub async fn tami_reskin_fs_write_text(root_dir: String, rel_path: String, content: String) -> Result<(), String>
#[tauri::command] pub async fn tami_reskin_fs_read_binary(root_dir: String, rel_path: String) -> Result<Option<String>, String>
#[tauri::command] pub async fn tami_reskin_fs_write_binary(root_dir: String, rel_path: String, bytes_base64: String) -> Result<usize, String>
```

### 4.2 Desktop FS Adapter (`app/src/lib/tamiReskinDesktopFs.ts`)
```ts
export function extractReskinRelPath(rootDir: string, targetPath: string): string; // throws TAMI_RESKIN_FS_OUT_OF_SCOPE
export function createTauriReskinFs(rootDir: string): ReskinFsAdapter;
export function readReskinFileAsDataUrl(fs: ReskinFsAdapter, filePath: string, ext?: string): Promise<string | null>;
export function resolveDefaultTamiReskinDir(gameSlug: string): Promise<string | null>;
```

### 4.3 Orchestrator Extensions (`app/src/lib/tamiReskinOrchestrator.ts`)
Backward-compatible additions to existing exports:
```ts
export type TamiSlotRunPhase =
  | 'queued' | 'generating' | 'verifying' | 'retrying' | 'done' | 'failed' | 'cancelled';

export interface TamiReskinProgressEvent {
  slotKey: string;
  index: number;
  total: number;
  completed: number;
  attempt: number;
  maxAttempts: number;
  phase: TamiSlotRunPhase;
  verdict?: AssetVerdict | null;
  error?: string;
}

export interface TamiBatchSlotError { slotKey: string; error: string; }

// Added optional fields on TamiManifestSlot:
//   lastQaPass?: boolean; lastQaNotes?: string; lastProviderId?: string; lastModel?: string;
// Added optional options on pilot() & batch():
//   referenceImageDataUrls?: string[]; // max 4; appended AFTER original slot image[0]
//   onProgress?: (event: TamiReskinProgressEvent) => void;
//   signal?: AbortSignal;
// Added optional option on batch():
//   continueOnError?: boolean; // default false (CLI compat); Panel passes true
// Added optional fields on PilotReskinResult / BatchReskinItemResult / BatchReskinResult:
//   beforeDataUrl?: string; afterDataUrl?: string;
//   cancelled?: boolean; failedSlots?: TamiBatchSlotError[];
// Added method on TamiReskinOrchestrator:
//   readSlotDataUrl(slot: TamiManifestSlot, kind: 'before' | 'after'): Promise<string | null>;
```
**Persistence & Cancel Semantics:** Inside `batch()`, `saveManifest(manifest)` runs after **each** completed slot. When `signal?.aborted` triggers before the next slot or retry attempt, `batch()` persists the latest manifest, emits `{ phase: 'cancelled', ... }`, and resolves with `{ ..., cancelled: true, items, failedSlots }` without losing completed slots.

### 4.4 Surface & Panel Props (`MainSurface.tsx`, `SettingsModal.tsx`, `TamiReskinPanel.tsx`)
```ts
// app/src/components/MainSurface.tsx
export type Surface = 'chat' | 'message-platforms' | 'scheduled-tasks' | 'artifacts' | 'tami-reskin';
export type QuickSettingsTab = 'tami' | 'imageGeneration' | 'visionModel';
// MainSurfaceContext adds: pendingSettingsTab, openSettings, clearPendingSettingsTab, settingsVersion, notifySettingsClosed

// app/src/panels/SettingsModal.tsx
export type SettingsTab = /* existing union */;
export default function SettingsModal({ onClose, initialTab = 'general' }: { onClose: () => void; initialTab?: SettingsTab })

// app/src/panels/tamiReskin/TamiReskinPanel.tsx
export interface TamiReskinPanelProps {
  locale: Locale;
  onClose: () => void;
  onOpenSettings?: (tab?: QuickSettingsTab) => void;
  settingsVersion?: number;
}
```

---

## 5. UI Wireframe & User Flow

Uses UltraGameStudio design tokens exclusively (`bg-bg`, `bg-panel`, `bg-panel-2`, `border-border`, `border-border-soft`, `text-fg`, `text-fg-dim`, `text-fg-faint`, `text-accent`, `text-status-error`, `text-status-success`).

```text
+------------------------------------------------------------------------------------------------+
| [<-] Palette  Tami Reskin          Folder: .../tami-reskin/hero-clash [Change]  [Tami Settings]|
+---------------------------+--------------------------------------------------------------------+
| GAMES (search + refresh)  | STYLE & GENERATION BAR                                             |
| [Search games...     ][R] | [Style prompt textarea..........................................]  |
|                           | Style Refs: [+ Add Ref] [thumb1 x] [thumb2 x]  [Extract Style]     |
| > Hero Clash              | Extracted prefix (editable pill, optional)                         |
|   hero-clash              | Provider: [Flow Router (VPS) v] Model: [gpt-image-1]               |
|   Tower Defense           | Vision QA: [x] Enabled (1 retry v)  [Configure Vision]             |
|   tower-defense           | [Run Pilot (icon)] [Apply to All (8)]  [Publish Draft to Tami]     |
|                           | (While running: [=====>      ] 3/8 · logo · Verifying   [Cancel])  |
| ------------------------- +--------------------------------------------------------------------+
| ART SETS (hero-clash)     | SLOTS GRID (8 present · 2 empty skipped)  [Select All] [Unfinished]|
| (o) Live v3      [Active] | +---------------+  +---------------+  +---------------+            |
| ( ) Halloween    [Draft]  | | [x]   [QA Pass]|  | [x]  [Running]|  | [x] [Original]|            |
|                           | |   [thumbnail]  |  |  [thumbnail]  |  |  [thumbnail]  |            |
| [   Pull Art Set   ]      | | icon · 512x512 |  | logo 1024x512 |  | splash 1080.. |            |
|                           | | [Pilot][Compare|  | [Pilot]       |  | [Pilot]       |            |
|                           | +---------------+  +---------------+  +---------------+            |
|                           +--------------------------------------------------------------------+
|                           | COMPARE INSPECTOR (opens inline on Pilot done or [Compare] click)  |
|                           | <ImageComparePane beforeSrc afterSrc slider|onion|side-by-side />  |
|                           | Footer: [Regenerate This Slot]  [Close Compare]                    |
+---------------------------+--------------------------------------------------------------------+
```

**Key UX States:**
1. **Unconfigured / Disabled Tami CMS:** Full-panel empty state with setup guidance and primary **`Open Settings → Tami CMS`** CTA.
2. **Existing Local Manifest Resume:** Selecting a game loads existing `.tami-reskin/manifest.json` and slot previews immediately without re-pulling.
3. **Pilot → Instant Inspection:** `Run Pilot` / card `Pilot` generates 1 slot and opens `ImageComparePane` (Before/After slider, Onion-Skin 0/50/100%, Side-by-Side, Pixel-Grid `>= 4x`, `W×H` badge).
4. **Cost Guard Gate:** `Apply to All` / `Apply to Selected` opens `TamiCostGuardModal` (`slotCount`, `provider`, `model`, `verifyMaxRetries`, `maxApiCalls`, `costEstimateText`); confirming starts sequential batch with `Cancel` (`AbortSignal`).
5. **Safe Draft Publish:** `Publish Draft to Tami` opens `TamiPublishModal` (Draft name, modified vs preserved counts, post-publish Diff Preview with Draft Set ID copy and `Draft Only — Live Unchanged` badge).

---

## 6. Files Touched (100% Disjoint Across Slices)

### Slice 1 — Rust Tauri FS Commands + Desktop Adapter + Orchestrator Hooks
- `app/src-tauri/src/tami_reskin_fs.rs` — Create
- `app/src-tauri/src/lib.rs` — Modify
- `app/src/lib/tauri.ts` — Modify
- `app/src/lib/tamiReskinDesktopFs.ts` — Create
- `app/src/lib/tamiReskinDesktopFs.test.ts` — Create
- `app/src/lib/tamiReskinOrchestrator.ts` — Modify
- `app/src/lib/tamiReskinOrchestrator.test.ts` — Modify

### Slice 2 — `TamiReskinPanel` Studio UI + Modals + Tests
- `app/src/panels/tamiReskin/tamiReskinI18n.ts` — Create
- `app/src/panels/tamiReskin/tamiReskinHelpers.ts` — Create
- `app/src/panels/tamiReskin/TamiSlotGrid.tsx` — Create
- `app/src/panels/tamiReskin/TamiCostGuardModal.tsx` — Create
- `app/src/panels/tamiReskin/TamiPublishModal.tsx` — Create
- `app/src/panels/tamiReskin/TamiReskinPanel.tsx` — Create
- `app/src/panels/tamiReskin/TamiReskinPanel.test.tsx` — Create

### Slice 3 — Sidebar & MainSurface Wiring + Settings Deep-Link + i18n Parity + Regression Tests
- `app/src/components/MainSurface.tsx` — Modify
- `app/src/panels/SettingsModal.tsx` — Modify
- `app/src/panels/Sidebar.tsx` — Modify
- `app/src/components/WorkspaceMainSurface.tsx` — Modify
- `app/src/lib/i18n.ts` — Modify
- `app/src/components/WorkspaceMainSurface.test.tsx` — Modify
- `app/src/panels/EnglishDefaultUi.regression.test.tsx` — Modify

---

## 7. Risks Ranked

| Severity | Risk | Mitigation |
| --- | --- | --- |
| **High** | Path traversal or symlink escape in new Rust `tami_reskin_fs_*` commands allowing read/write outside `.tami-reskin/`. | Reject `..`/absolute/NUL paths; verify `.tami-reskin` and every intermediate component with `symlink_metadata`; canonicalize and assert `starts_with(&base)`; cover all attack vectors in `cargo test`. |
| **High** | Accidental live production overwrite or unconfirmed expensive batch run. | Panel has zero `activateArtSet` UI/calls; `publish()` always creates/clones Draft; `batch()` UI requires `TamiCostGuardModal` confirmation AND `assertReskinCostGuard` backend check. |
| **Medium** | Mid-batch cancel or single-slot API failure loses prior generated slots or crashes batch run. | Save `manifest.json` after each completed slot; support `AbortSignal` and `continueOnError: true` with per-slot error capture and secret redaction. |
| **Medium** | Regression in `SettingsModal`, `Sidebar`, or `en-US` zero-CJK / i18n parity checks (`check-i18n.cjs`). | Keep `SettingsModal` change to optional `initialTab?: SettingsTab` (default `'general'`); place panel strings in `tamiReskinI18n.ts` with parity test; add both `en-US` and `zh-CN` keys in `i18n.ts`; extend `EnglishDefaultUi.regression.test.tsx`. |
| **Low** | Large base64 payloads for many slots cause memory pressure when rendering thumbnails. | Load previews lazily per manifest slot, cap style references to 4 images, and enforce 24 MB binary / 4 MB text Rust limits. |

---

## 8. What We Will NOT Do

- **No Live Production Activation (`D-004`, Gate 2):** No `Activate Live` button or `activateArtSet()` invocation anywhere in the panel.
- **No `item_art` UI tab in v1 (`D-036`):** `item_art` remains supported via chat/CLI (`ugs tami item-upload`); panel v1 focuses 100% on Art Sets.
- **No Local Backend / Containers (`D-002`):** Zero Docker/local Tami/flow-router/ComfyUI launches.
- **Never-Touch Paths:** `app/package-lock.json`, `app/src-tauri/Cargo.lock`, `.env*`, `tami`, `flow-router`, `app/resources/skills/` prompt-lock files, built-in workflow definitions.

---

## 9. Execution Mode, Slice Briefs & Command Runbook

**Execution Mode:** Sequential vertical slices (`Slice 1 → Slice 2 → Slice 3`) via `neon-slice` (or Orca DAG `S1 → S2 → S3`) because Slice 2 consumes Slice 1's `tamiReskinDesktopFs` + orchestrator progress/abort contracts and Slice 3 mounts Slice 2's `TamiReskinPanel`. Every slice leaves `typecheck`, `test`, and `cargo test` green.

### Slice 1 Brief (Rust FS + Desktop Adapter + Orchestrator Hooks)
- **owns:** `app/src-tauri/src/tami_reskin_fs.rs`, `app/src-tauri/src/lib.rs`, `app/src/lib/tauri.ts`, `app/src/lib/tamiReskinDesktopFs.ts`, `app/src/lib/tamiReskinDesktopFs.test.ts`, `app/src/lib/tamiReskinOrchestrator.ts`, `app/src/lib/tamiReskinOrchestrator.test.ts`.
- **MUST NOT TOUCH:** Any file under `app/src/panels/`, `app/src/components/`, `app/src/lib/i18n.ts`, `Cargo.lock`, `package-lock.json`.
- **DONE WHEN:** All 5 `tami_reskin_fs_*` commands enforce `.tami-reskin` containment, symlink rejection, atomic writes, and size caps with passing Rust tests (`cd app/src-tauri && cargo test tami_reskin_fs`); `createTauriReskinFs` and orchestrator `onProgress`/`signal`/`referenceImageDataUrls`/`continueOnError`/`readSlotDataUrl` pass `cd app && npm run typecheck && npm run test -- src/lib/tamiReskinDesktopFs.test.ts src/lib/tamiReskinOrchestrator.test.ts`.

### Slice 2 Brief (`TamiReskinPanel` UI + Modals + Tests)
- **owns:** `app/src/panels/tamiReskin/tamiReskinI18n.ts`, `tamiReskinHelpers.ts`, `TamiSlotGrid.tsx`, `TamiCostGuardModal.tsx`, `TamiPublishModal.tsx`, `TamiReskinPanel.tsx`, `TamiReskinPanel.test.tsx`.
- **MUST NOT TOUCH:** Rust files, `app/src/lib/tamiReskinOrchestrator.ts`, `app/src/lib/i18n.ts`, `Sidebar.tsx`, `MainSurface.tsx`, `WorkspaceMainSurface.tsx`, `SettingsModal.tsx`.
- **DONE WHEN:** Panel implements empty state → game/set browse → pull (Trap #1) → style prompt + refs + extract style + provider/model + Vision QA toggle → Pilot + inline `ImageComparePane` + Regenerate → Cost-Guarded cancellable Batch with live card updates → Draft Publish + Diff Preview (no activate); `cd app && npm run typecheck && npm run test -- src/panels/tamiReskin/TamiReskinPanel.test.tsx` passes with 0 CJK under `en-US` and full `en-US`/`zh-CN` key parity.

### Slice 3 Brief (Sidebar & Surface Wiring + Settings Deep-Link + i18n Parity + Regression)
- **owns:** `app/src/components/MainSurface.tsx`, `app/src/panels/SettingsModal.tsx`, `app/src/panels/Sidebar.tsx`, `app/src/components/WorkspaceMainSurface.tsx`, `app/src/lib/i18n.ts`, `app/src/components/WorkspaceMainSurface.test.tsx`, `app/src/panels/EnglishDefaultUi.regression.test.tsx`.
- **MUST NOT TOUCH:** Slice 1 and Slice 2 files, lockfiles, `tami`/`flow-router`.
- **DONE WHEN:** Sidebar shows `Tami Reskin` button switching `WorkspaceMainSurface` to `TamiReskinPanel`; `Open Settings → Tami CMS` opens `SettingsModal` directly on `'tami'` and refreshes panel on close; `cd app && node check-i18n.cjs` reports `en-US: OK` (0 missing/extra vs `zh-CN`); full frontend + Rust verification suite passes.

### Ready-to-Paste Command Runbook
- **Slice 1:** `Use neon-slice to execute Slice 1 from docs/specs/2026-12-16-tami-reskin-sidebar-panel/SPEC.md.`
- **Slice 2:** `Use neon-slice to execute Slice 2 from docs/specs/2026-12-16-tami-reskin-sidebar-panel/SPEC.md.`
- **Slice 3:** `Use neon-slice to execute Slice 3 from docs/specs/2026-12-16-tami-reskin-sidebar-panel/SPEC.md.`
- **Cross-Model Review (fresh thread, different provider/model family from implementer):** `Use neon-review to audit the combined diff against docs/specs/2026-12-16-tami-reskin-sidebar-panel/SPEC.md and DECISIONS.md (verify with cd app && npm run typecheck && npm run test && npm run lint && npm run build && node check-i18n.cjs && npm run check:prompt-lock && npm run check:built-in-workflows && cd src-tauri && cargo test).`
- **Fix (if Sev 1–2 > 0):** `Use neon-fix to resolve the Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-16-tami-reskin-sidebar-panel/SPEC.md (test-first, verify with <TEST_CMD>).`
- **Ship (when Sev 1–2 = 0):** `Use neon-ship to filter temporary files, update docs, and open a Draft PR.`
- **Merge & Cleanup (after Gate 2):** `Use neon-merge to merge into main, sync local, and clean up the worktree.`

---

## 10. Test Plan & Verification Commands

- **Frontend Typecheck:** `cd app && npm run typecheck`
- **Frontend Unit & Component Tests (`<TEST_CMD>`):** `cd app && npm run test`
- **I18n Parity Check (`zh-CN` ↔ `en-US`):** `cd app && node check-i18n.cjs` (must output `en-US: OK`)
- **Lint & Production Build:** `cd app && npm run lint && npm run build`
- **Integrity Guards:** `cd app && npm run check:prompt-lock && npm run check:built-in-workflows`
- **Rust Check & Tests (`<TEST_CMD>`):** `cd app/src-tauri && cargo check && cargo test`
- **Live UI Smoke Test:** Not required by default (`D-015`); deterministic Vitest/RTL + `cargo test` are the required gates unless Owner explicitly requests a live desktop check.

---

## 11. Open Decisions for Gate 1

1. **Default `.tami-reskin/` Storage Folder when No Workspace Is Selected (`D-035`):**
   - **(Recommended)** Auto-use `<defaultWorkspace>/tami-reskin/<gameSlug>` via `ensureDefaultWorkspaceDir()` (isolating manifests per game so users can browse and pull immediately) with a `Change Folder` button in the panel header to override anytime.
   - *Alternative:* Require the user to pick a folder via `pickFolder` before `Pull` is enabled.
2. **v1 Panel Scope (`D-036`):**
   - **(Recommended)** Focus v1 100% on the complete **Art Set** workflow (game/set selection → pull → style prompt/refs/extract → Pilot + inline `ImageComparePane` → Cost-Guarded cancellable Batch → CoW Draft Publish + Diff Preview); keep `item_art` on chat/CLI for v1 and add an optional sub-tab in v2 if needed.
   - *Alternative:* Add an `Item Art` secondary tab in v1.
3. **Image Generation Provider Selector in Panel (`D-037`):**
   - **(Recommended)** Default to **`Flow Router (VPS)`** whenever configured/ready, and provide a dropdown to pick any ready provider from `Settings → Images` (keeping `removeBackground: false` and `images[0] = originalSlot` locked on all providers).
   - *Alternative:* Lock the panel strictly to `Settings → Images` preferred provider with no in-panel dropdown.
