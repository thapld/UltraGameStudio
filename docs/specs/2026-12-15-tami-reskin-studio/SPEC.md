# SPEC: Tami Reskin Studio (Phương án B — `thapld/UltraGameStudio`)

- **Date**: 2026-12-15 | **Status**: Approved (Gate 1 — 2026-12-15)
- **Decisions**: `DECISIONS.md` (`D-001`..`D-015`)
- **Spec Audit**: `Spec audit: NOT RUN (worker constraint — no subagents permitted in this dispatch)`

## Goal

Biến fork `thapld/UltraGameStudio` thành desktop studio reskin art game Tami end-to-end từ chat tự nhiên (không cần chọn skill thủ công): pull art thật từ `https://tami.demover.site`, trích style bằng custom OpenAI-compatible Vision LLM an toàn payload, pilot 1 ảnh qua VPS `flow-router` khóa bố cục/`W×H` (cấm tách nền tự động), batch có Cost Guard + Vision Auto-QA, review Before/After & Onion-Skin trong Asset Hub/Preview, và publish an toàn lên Draft Art Set mới.

---

## Codebase Map & Top 3 Riskiest Files

1. `app/src/lib/imageGeneration.ts` + `videoGeneration.ts` + `spriteGeneration.ts` — Provider catalogs (`IMAGE_PROVIDERS`, `VIDEO_PROVIDERS`) và dispatch HTTP qua `tauriFetch`.
2. `app/src/lib/secureStorage.ts` + `app/src-tauri/src/secure_store.rs` — OS keychain (`SECRET_NAMES`); cần tách key `flow-router` & `tami_sk_...` khỏi JSON settings.
3. `app/src/lib/modelGateway/adapters/openaiCompatible.ts` + `visionModel.ts` + `assetVerify.ts` — Direct Vision LLM gateway và vòng lặp visual QA (`verifyAsset`).
4. `app/src-tauri/src/free_proxy.rs` + `temporary_chat_tools.rs` — Đường OpenAI `tool_calls` ở Rust (cả 2 đang phát `content: null`).
5. `app/src/components/ai/ImagePreviewPane.tsx` + `FilePreviewDrawer.tsx` + `DetachedFilePreviewWindow.tsx` — Zoom/pan preview ảnh; cửa sổ tách rời `preview_window.rs` mount trực tiếp `FilePreviewDrawer`.
6. `app/src/panels/DownloadsModal.tsx` + `AssetDetails.tsx` + `downloadRegistry.ts` — Asset Hub và metadata từng asset (`AssetEntry.meta`).
7. `app/src/store/useStore.ts` + `app/src/runtime/skills/context.ts` — Lắp `chatSystem` cho simple-chat và nạp `<UGS_SKILL_CONTEXT>`.
8. `app/src-tauri/src/tools/agent_access.rs` + `app/src-tauri/src/lib.rs` — Bơm `UGS_TOOLS_CLI` (`cli/dist/ugs.mjs`) và guidance tự động vào agent run.
9. `app/cli/bin/ugs.ts` + `cli/build.mjs` + `app/src-tauri/tauri.conf.json` — Đóng gói self-contained CLI `ugs.mjs` thành Tauri resource.
10. `app/scripts/prompt-entry-lock-check.ts` + `check-built-in-workflows.mjs` — Integrity checks (`composerEntryPolicy.ts` và `resources/workflows/*/WORKFLOW.md`).

**Top 3 Riskiest Files (`path:line`)**:
1. `app/src/lib/secureStorage.ts:8-22,497-540` — Sai migration/strip có thể làm mất hoặc lộ key `flow-router` / `tami_sk_...` xuống plaintext disk/localStorage.
2. `app/src/store/useStore.ts:7527-7612,7739-7773` — File lớn (`12.8k` lines); chèn sai khối skill/capability dễ tràn argv `dsh`/`zcode` hoặc kích hoạt nhầm ở chat thường.
3. `app/src/lib/modelGateway/adapters/openaiCompatible.ts:12-119` — Gọi `fetch()` trực tiếp (dễ dính CORS trên `api-cdn.*`) và chưa nén ảnh/giới hạn body `<= 700 KB`.

---

## Files Touched

### Slice 1 — `flow-router` Preset, Image-Edit API, Secure Keys & Cost Guard
- `app/src/lib/secureStorage.ts` — Modify
- `app/src/lib/generationSettingsStore.ts` — Modify
- `app/src/lib/imageGeneration.ts` — Modify
- `app/src/lib/imageGeneration.test.ts` — Modify
- `app/src/lib/videoGeneration.ts` — Modify
- `app/src/lib/videoGeneration.test.ts` — Modify
- `app/src/lib/spriteGeneration.ts` — Modify
- `app/src/lib/spriteGeneration.test.ts` — Modify
- `app/src/lib/reskinCostGuard.ts` — Create
- `app/src/lib/reskinCostGuard.test.ts` — Create
- `app/src/lib/secureStorage.persistence.test.ts` — Modify
- `app/src/lib/secureStorage.recovery.test.ts` — Modify
- `app/src/panels/SettingsModal.gameExperts.test.tsx` — Modify

### Slice 2 — Custom OpenAI-Compatible Vision LLM Hardening & Auto-QA
- `app/src/lib/openaiPayloadGuard.ts` — Create
- `app/src/lib/openaiPayloadGuard.test.ts` — Create
- `app/src/lib/modelGateway/types.ts` — Modify
- `app/src/lib/modelGateway/adapters/openaiCompatible.ts` — Modify
- `app/src/lib/modelGateway/adapters/openaiCompatible.test.ts` — Modify
- `app/src/lib/modelLists.ts` — Modify
- `app/src/lib/modelLists.test.ts` — Modify
- `app/src/lib/visionModel.ts` — Modify
- `app/src/lib/visionModel.test.ts` — Modify
- `app/src/panels/settings/VisionModelSettings.tsx` — Modify
- `app/src/lib/assetVerify.ts` — Modify
- `app/src/lib/assetVerify.test.ts` — Modify
- `app/src-tauri/src/free_proxy.rs` — Modify
- `app/src-tauri/src/temporary_chat_tools.rs` — Modify

### Slice 3 — Review Before/After & Onion-Skin (Asset Hub + File Preview)
- `app/src/components/ai/ImageComparePane.tsx` — Create
- `app/src/components/ai/ImageComparePane.test.tsx` — Create
- `app/src/lib/reskinCompare.ts` — Create
- `app/src/lib/reskinCompare.test.ts` — Create
- `app/src/lib/downloadRegistry.ts` — Modify
- `app/src/lib/assetHubModel.ts` — Modify
- `app/src/lib/assetHub.test.ts` — Modify
- `app/src/components/ai/AssetDetails.tsx` — Modify
- `app/src/components/ai/FilePreviewDrawer.tsx` — Modify
- `app/src/components/ai/FilePreviewDrawer.test.tsx` — Modify
- `app/src/panels/DownloadsModal.tsx` — Modify
- `app/src/lib/previewWindow.ts` — Modify
- `app/src-tauri/src/preview_window.rs` — Modify

### Slice 4 — Native Tami REST Client, `ugs tami` CLI, Auto-Loaded Skill & Orchestrator
- `app/src/lib/tamiClient.ts` — Create
- `app/src/lib/tamiClient.test.ts` — Create
- `app/src/lib/tamiSettings.ts` — Create
- `app/src/lib/tamiSettings.test.ts` — Create
- `app/src/lib/tamiReskinOrchestrator.ts` — Create
- `app/src/lib/tamiReskinOrchestrator.test.ts` — Create
- `app/src/lib/tamiSkill.ts` — Create
- `app/src/lib/tamiSkill.test.ts` — Create
- `app/src/panels/settings/TamiSettings.tsx` — Create
- `app/src/panels/SettingsModal.tsx` — Modify
- `app/src/lib/i18n.ts` — Modify
- `app/src/store/useStore.ts` — Modify
- `app/src/main.tsx` — Modify
- `app/cli/commands/tami.ts` — Create
- `app/cli/commands/tami.test.ts` — Create
- `app/cli/bin/ugs.ts` — Modify
- `app/src-tauri/resources/skills/tami-reskin/SKILL.md` — Create
- `app/src-tauri/tauri.conf.json` — Modify
- `app/src-tauri/src/tools/agent_access.rs` — Modify
- `app/src-tauri/src/lib.rs` — Modify
- `.gitignore` — Modify
- `AGENTS.md` — Create

---

## Core Contracts & Technical Guardrails

### 1. Tami Art CMS REST Contract (`tamiClient.ts` & `ugs tami`)
- **Base URL & Auth**: mặc định `https://tami.demover.site`; gửi `Authorization: Bearer tami_sk_...` tới `/api/v1/admin/*`, **bỏ hoàn toàn `X-Tenant`** (`403 TENANT_MISMATCH`). Khi tải ảnh public `/a/*` hoặc CDN, **cấm gửi `Authorization`**.
- **Envelope & Trap #1 (Slot rỗng)**: unwrap `{ success: true, data }`. Tại `GET /api/v1/admin/art/sets/:setId/slots`, định danh slot là **`slot.key`** (KHÔNG phải `logicalKey`). Chỉ pull khi `slot.present === true && Number(slot.bytes) > 0 && Boolean(slot.previewUrl?.trim())`. Lưu `actualW`, `actualH`, `wantW`, `wantH`, `sha256`, `kind`, `custom`. **Cấm tự ghép URL giả** từ `key`/`logicalKey`.
- **Safe Publish & Backup**:
  - Mặc định CoW clone active set: `POST /api/v1/admin/art/sets/:setId/clone` (`{ name? }`) → `201`, `data.setId`, `status: "draft"`; fallback `POST /api/v1/admin/art/sets` (`{ gameSlug, name }`) nếu chưa có active set.
  - Upload file vào Draft (`409` nếu active/archived): `POST /api/v1/admin/art/sets/:setId/files` (`201`, JSON `{ logicalKey, base64, ext? }`, max `24 MB`, không multipart, 9 định dạng `png/jpg/webp/gif/svg/bmp/tiff/avif/ico`; giữ đúng `W×H` cho 5 required slots `icon 512x512`, `logo 1024x512`, `splash 1080x1920`, `banner_home 1200x630`, `maintenance_art 800x600`). Hỗ trợ batch ZIP `POST /api/v1/admin/art/sets/:setId/import-zip?dimensionPolicy=strict_exact` (`200`, max `28 MB`) và diff `GET /api/v1/admin/art/sets/:setId/preview?game=<slug>`.
  - **Cấm auto-activate**: `activateArtSet()` & `ugs tami activate` yêu cầu `confirmLiveActivate: true` / `--confirm-live-activate`. Hỗ trợ `DELETE /api/v1/admin/art/sets/:setId` cho draft.
  - **Item Art**: trước `POST /api/v1/admin/items/:itemId/art/:slot` (JSON `{ gameSlug, contentBase64, ext?: "png"|"jpg" }`, max `5 MB`), bắt buộc gọi `GET /api/v1/admin/items/:itemId/art?game=<slug>`, lưu backup tại `.tami-reskin/backups/items/<gameSlug>/<itemId>/<slot>-<ts>.<ext>` và kiểm tra `size > 0`.

### 2. `flow-router` Reskin & Cost Guard
- **Presets**: `'flow-router'` trong `IMAGE_PROVIDERS` (`imageGeneration.ts:162-695`) và `'flow-router-video'` trong `VIDEO_PROVIDERS` (`videoGeneration.ts:130-401`) — `SettingsModal.tsx:5494,7036` tự render card + Refresh `/v1/models`. Key lưu trong `secureStorage.ts` (`GENERATION_PROVIDER_KEYS_SECRET`), strip trước khi ghi JSON.
- **Image-Edit Reskin**: khi `referenceImages?.length > 0`, gọi `POST {baseUrl}/images/edits` truyền ảnh gốc trong `images[]` + `size: "${W}x${H}"` + prompt khóa bố cục & tỷ lệ, **khóa cứng `removeBackground: false`** (không tách nền tự động). Tự fallback `multipart/form-data` nếu nhận `415`.
- **Cost Guard (`reskinCostGuard.ts`)**: chặn batch (`slotCount > 1`) trước khi user xác nhận; hiển thị số slot, `verifyMaxRetries`, max calls (`slotCount * (1 + retries)`), provider/model, và ước tính chi phí (nếu chưa cấu hình đơn giá thì ghi rõ `"Chưa cấu hình đơn giá — theo biểu phí flow-router"`, không bịa số).

### 3. Custom OpenAI-Compatible Vision LLM (Trap #2)
- **Direct Custom Base URL**: test key (`testVisionProviderConnection`), `refreshEndpointModels` (`modelLists.ts:379-395` bổ sung `${base}/v1/models`), và `completeOpenAICompatible` đi thẳng vào `baseUrl` cấu hình — tuyệt đối không gọi `api.openai.com`.
- **Payload Guard (`openaiPayloadGuard.ts`)**:
  - Nén ảnh lẻ & contact sheet sang JPEG `<= 160_000` bytes (`<= 160 KB`), kế thừa pattern canvas ở `pastedImage.ts:21-92` (có injectable encoder cho jsdom test).
  - Ép tổng JSON body UTF-8 `<= 700_000` bytes (`<= 700 KB`); khi multi-turn tool vượt ngưỡng, tự đẩy (evict) `image_url` các vòng cũ, giữ ảnh vòng mới nhất.
  - Lọc unpaired UTF-16 surrogates (`\uD800-\uDFFF`), xóa `role: "tool".name`, ép `assistant.tool_calls` dùng `content: ""` (sửa luôn `free_proxy.rs:2172` và `temporary_chat_tools.rs:269`), bỏ `image_url.detail`, retry bỏ `response_format` khi HTTP `400`/`422`.
  - Dùng `tauriFetch` (`proxy_http.rs`) với `stream: false` cho vision/JSON call trong Tauri hoặc khi `fetch` gặp CORS `TypeError` trên `api-cdn.*`.
- **Vision Auto-QA (`assetVerify.ts`)**: thêm `referenceSource` & `expectedSize` vào `VerifyAssetInput` để chấm đồng thời `[ảnh gốc, ảnh reskin]` (đều `<= 160 KB` JPEG) về khóa bố cục, tọa độ sprite/atlas, kích thước và lỗi tách nền/artifact.

### 4. Review Before/After & Onion-Skin (`preview_window.rs` vs Asset Hub)
- `preview_window.rs` chỉ quản lý native window mở `DetachedFilePreviewWindow.tsx:772` → `FilePreviewDrawer.tsx`.
- Xây 1 component dùng chung `ImageComparePane.tsx` (kế thừa zoom/pan của `ImagePreviewPane.tsx:1-98`): **Before/After Slider** (`0–100%`), **Onion-Skin** (opacity `0–100%`, toggle `0%/50%/100%`, pixel-grid ở zoom `>= 400%`), **Side-by-Side** đồng bộ zoom/pan, nền checkerboard alpha, và badge `Gốc W×H vs Mới W×H` (cảnh báo lệch pixel).
- Gắn vào `AssetDetails.tsx` / `DownloadsModal.tsx` (Asset Hub) và `FilePreviewDrawer.tsx` (tự chạy cả trên detached preview window); thêm field tùy chọn `#[serde(default)] pub compare_before_path: Option<String>` vào `DetachedPreviewPayload::File` (`preview_window.rs:38-47`).

### 5. Auto-Loaded Tami Skill & Integrity Checks
- Bundle `app/src-tauri/resources/skills/tami-reskin/SKILL.md` (khai báo trong `tauri.conf.json:47-51`, ngoài `resources/workflows/` nên `check:built-in-workflows` vẫn PASS; `check:prompt-lock` chỉ kiểm `composerEntryPolicy.ts` nên cũng PASS).
- `tamiSkill.ts` + `useStore.ts:7527-7612`: tự nhận diện intent reskin/Tami (tiếng Việt/Anh hoặc workspace có `.tami-reskin/manifest.json`) để nạp ngầm hướng dẫn workflow end-to-end vào `chatSystem` & `dshChatSystem` mà user không phải bấm chọn skill thủ công.
- `agent_access.rs:5-12` + `lib.rs:18685-18695`: quảng bá `node "$UGS_TOOLS_CLI" tami ...` và bơm env credential đọc từ OS keychain (`secure_store.rs`) khi Tami đã bật; redact tuyệt đối mọi secret trong output/log.

---

## Risks Ranked

1. **[High] Lộ API key (`flow-router` / `tami_sk_...`) vào JSON hoặc log** → Lưu 100% trong `secureStorage.ts`, strip trước ghi đĩa, redact ở CLI/HTTP client, test khẳng định JSON không chứa key.
2. **[High] Ghi đè/activate nhầm live Tami CMS hoặc mất `item_art`** → Mặc định CoW clone Draft, chặn cứng `activate` nếu thiếu cờ xác nhận, bắt buộc backup `> 0 bytes` trước `uploadItemArt`.
3. **[Medium] `api-cdn.*` trả `400 "Received malformed JSON body"`** → `openaiPayloadGuard.ts` ép `<= 160 KB`/ảnh, `<= 700 KB`/body, evict ảnh vòng cũ, strip surrogates, `content: ""` cho `tool_calls`, retry bỏ `response_format`.
4. **[Medium] Phá tọa độ sprite/atlas** → Khóa cứng `removeBackground: false`, truyền nguyên `actualW×actualH`, kiểm khớp bằng Vision Auto-QA + Onion-Skin pixel-grid.
5. **[Low] Lệch key 11 locale trong `i18n.ts`** → Gom mọi sửa đổi `i18n.ts` vào Slice 4 và kiểm bằng `node app/check-i18n.cjs`.

---

## What We Will NOT Do

- Không chạy Docker, container hay local backend (`flow-router`, `tami`, ComfyUI, Ollama) trên máy local (`D-002`).
- Không sửa repo `tami`, `flow-router`, hoặc lockfile (`package-lock.json`, `Cargo.lock`).
- Không thêm dependency npm/Cargo mới; không tự gọi `activate` trên live Tami CMS.

---

## Test Plan & Focused Toolsets

- **Prerequisites**: worktree hiện tại đã có `app/node_modules`; trên worktree trống chạy `cd app && npm install`.
- **Frontend `<TEST_CMD>`**: `cd app && npm run typecheck && npm run test && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && node check-i18n.cjs`
- **Rust `<TEST_CMD>`**: `cd app/src-tauri && cargo test`
- **CLI Toolset (`ugs tami`)**: `games`, `sets`, `pull`, `pilot`, `batch`, `publish`, `preview`, `item-upload`, `activate` (mỗi lệnh `< 5` tham số chính, hỗ trợ `--json`).
- **Automated coverage**: 100% mocked HTTP/FS (không gọi production write/activate, không tốn tiền API). Live UI verification chỉ chạy khi Chủ sở hữu bật thêm sau Gate 1.

---

## Execution Mode & Slices

**Mode**: `neon-teamwork` — **Wave 1** (Slices 1, 2, 3 chạy song song, 100% file rời nhau) → **Wave 2** (Slice 4 tích hợp end-to-end).

### Slice 1 — `flow-router` Preset, Image-Edit API, Secure Keys & Cost Guard (Wave 1)
- **Dependencies**: None.
- **Owns**: `secureStorage.ts`, `generationSettingsStore.ts`, `imageGeneration.ts`, `videoGeneration.ts`, `spriteGeneration.ts`, `reskinCostGuard.ts` + tests tương ứng.
- **MUST NOT TOUCH**: `openaiCompatible.ts`, `visionModel.ts`, `assetVerify.ts`, `ImageComparePane.tsx`, `DownloadsModal.tsx`, `AssetDetails.tsx`, `FilePreviewDrawer.tsx`, `tamiClient.ts`, `useStore.ts`, `SettingsModal.tsx`, `i18n.ts`, `app/src-tauri/**`.
- **DONE WHEN**: `flow-router` / `flow-router-video` sẵn trong catalog; key chỉ lưu ở `secureStorage.ts`; `generateImage` gửi `POST /images/edits` kèm `images[]` + `size` và `removeBackground: false`; Cost Guard tính & chặn batch chưa confirm; `cd app && npm run typecheck && npx vitest run src/lib/imageGeneration.test.ts src/lib/videoGeneration.test.ts src/lib/spriteGeneration.test.ts src/lib/reskinCostGuard.test.ts src/lib/secureStorage.persistence.test.ts` PASS.

### Slice 2 — Custom OpenAI-Compatible Vision LLM Hardening & Auto-QA (Wave 1)
- **Dependencies**: None.
- **Owns**: `openaiPayloadGuard.ts`, `modelGateway/types.ts`, `modelGateway/adapters/openaiCompatible.ts`, `modelLists.ts`, `visionModel.ts`, `VisionModelSettings.tsx`, `assetVerify.ts`, `free_proxy.rs:2170-2185`, `temporary_chat_tools.rs:268-270` + tests tương ứng.
- **MUST NOT TOUCH**: `secureStorage.ts`, `imageGeneration.ts`, `videoGeneration.ts`, `DownloadsModal.tsx`, `AssetDetails.tsx`, `FilePreviewDrawer.tsx`, `tamiClient.ts`, `useStore.ts`, `SettingsModal.tsx`, `i18n.ts`.
- **DONE WHEN**: Test key & Vision đi thẳng custom Base URL (0 request sang `api.openai.com`); JPEG `<= 160 KB`/ảnh & body `<= 700 KB` có eviction vòng cũ; lọc surrogates; `content: ""` cho `tool_calls` ở TS & Rust; bỏ `role:"tool".name` & `image_url.detail`; retry bỏ `response_format` khi 400/422; `verifyAsset` hỗ trợ `referenceSource`; `cd app && npm run typecheck && npx vitest run src/lib/openaiPayloadGuard.test.ts src/lib/modelGateway/adapters/openaiCompatible.test.ts src/lib/modelLists.test.ts src/lib/visionModel.test.ts src/lib/assetVerify.test.ts` và `cd app/src-tauri && cargo test free_proxy temporary_chat` PASS.

### Slice 3 — Review Before/After & Onion-Skin (Wave 1)
- **Dependencies**: None.
- **Owns**: `ImageComparePane.tsx`, `reskinCompare.ts`, `downloadRegistry.ts`, `assetHubModel.ts`, `AssetDetails.tsx`, `DownloadsModal.tsx`, `FilePreviewDrawer.tsx`, `previewWindow.ts`, `preview_window.rs` + tests tương ứng.
- **MUST NOT TOUCH**: `secureStorage.ts`, `imageGeneration.ts`, `openaiCompatible.ts`, `visionModel.ts`, `tamiClient.ts`, `useStore.ts`, `SettingsModal.tsx`, `i18n.ts`.
- **DONE WHEN**: Before/After slider, Onion-Skin opacity + pixel-grid, Side-by-Side zoom/pan đồng bộ và cảnh báo lệch `W×H` hoạt động trong Asset Hub và `FilePreviewDrawer`/cửa sổ tách rời; `cd app && npm run typecheck && npx vitest run src/components/ai/ImageComparePane.test.tsx src/lib/reskinCompare.test.ts src/lib/assetHub.test.ts src/components/ai/FilePreviewDrawer.test.tsx` và `cd app/src-tauri && cargo test preview_window` PASS.

### Slice 4 — Native Tami REST Client, `ugs tami` CLI, Auto-Loaded Skill & Orchestrator (Wave 2)
- **Dependencies**: Slices 1, 2, 3.
- **Owns**: `tamiClient.ts`, `tamiSettings.ts`, `TamiSettings.tsx`, `SettingsModal.tsx`, `i18n.ts`, `tamiReskinOrchestrator.ts`, `tamiSkill.ts`, `useStore.ts`, `cli/commands/tami.ts`, `cli/bin/ugs.ts`, `resources/skills/tami-reskin/SKILL.md`, `tauri.conf.json`, `agent_access.rs`, `lib.rs` + tests tương ứng.
- **MUST NOT TOUCH**: repo `tami`, `flow-router`, `package-lock.json`, `Cargo.lock`.
- **DONE WHEN**: Luồng mock end-to-end (`pull` lọc slot rỗng dùng `key` → `contact sheet <= 160 KB` → `pilot` → `Cost Guard` → `batch + Auto-QA` → `Asset Hub Compare` → `CoW clone Draft + upload`, chặn `activate`, backup `item_art`, tự nạp skill không cần chọn thủ công) PASS; full `<TEST_CMD>` Frontend + CLI build + Rust `cargo test` PASS toàn bộ.

---

## Command Runbook

```sh
# Wave 1 (Slices 1, 2, 3 song song):
Use neon-teamwork to execute Wave 1 (Slices 1, 2, 3) of docs/specs/2026-12-15-tami-reskin-studio/SPEC.md.

# Wave 2 (Slice 4 sau khi Wave 1 xanh):
Use neon-slice to execute Slice 4 from docs/specs/2026-12-15-tami-reskin-studio/SPEC.md.

# Cross-model Review (fresh thread, khác model family với implementer):
Use neon-review to audit the combined diff against docs/specs/2026-12-15-tami-reskin-studio/SPEC.md and DECISIONS.md (verify with `cd app && npm run typecheck && npm run test && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows && node check-i18n.cjs` and `cd app/src-tauri && cargo test`).

# Fix (nếu Severity 1-2 > 0) / Ship (khi = 0):
Use neon-fix to resolve the Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-15-tami-reskin-studio/SPEC.md.
Use neon-ship to filter temporary files, update docs, and open a Draft PR.
```

---

## Quyết định cần Chủ sở hữu xác nhận tại Gate 1

1. **Un-ignore `AGENTS.md` và `docs/specs/` trong `.gitignore`**: Hiện `.gitignore:39` bỏ qua `/docs/` và `.gitignore:42` bỏ qua `/AGENTS.md`. **(Đề xuất)**: mở track `/AGENTS.md` và `!/docs/specs/` ở đầu Wave 1 để PR chứa đủ `AGENTS.md`, `DECISIONS.md` và `SPEC.md`.
2. **Truyền credential cho `ugs tami` CLI**: **(Đề xuất)** Tauri Rust (`lib.rs`) đọc `tami.credentials.v1` / `generation.providerKeys.v1` từ OS keychain và bơm vào env của tiến trình CLI agent (`TAMI_API_KEY`, `TAMI_BASE_URL`, `FLOW_ROUTER_API_KEY`, `FLOW_ROUTER_BASE_URL`), không đưa vào prompt/log. *(Lựa chọn khác: chỉ chạy Tami/flow-router qua Tauri IPC UI, không bơm env vào agent shell.)*
3. **Body `POST /v1/images/edits` của VPS `flow-router`**: **(Đề xuất)** Gửi JSON `{ model, prompt, images: [dataUri], size: "WxH", n: 1 }` theo `D-003`, tự fallback `multipart/form-data` nếu gặp HTTP `415`. Xác nhận nếu `flow-router` chỉ nhận 1 định dạng cố định.
4. **Live Desktop UI Smoke Test**: **(Đề xuất)** Lấy deterministic unit/integration tests + `cli:build` + `cargo test` làm cổng mặc định; chỉ bật live UI smoke test khi Chủ sở hữu yêu cầu thêm sau Gate 1.
