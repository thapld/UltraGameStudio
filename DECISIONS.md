# Decisions Log (`thapld/UltraGameStudio`)

> Rolling-window log (target `<= 15 KB / <= 60 lines`; above `20 KB`, archive older entries to `docs/decisions-archive/YYYY-MM.md`).
> Baseline Status: **Locked by Owner** (Phương án B — `2026-12-15`).

- 2026-12-15 [D-001] [Locked]: Chọn Phương án B, tùy biến trực tiếp fork `thapld/UltraGameStudio` làm desktop app reskin art game Tami end-to-end (dừng `asset-studio`) — tận dụng sẵn Tauri + workflow/canvas/AI pipeline.
- 2026-12-15 [D-002] [Locked]: Cấm chạy Docker/container/dịch vụ backend cục bộ trên Mac; mọi dịch vụ (`flow-router`, Tami `https://tami.demover.site`) nối VPS/production; chỉ sửa repo `thapld/UltraGameStudio`, không sửa `tami` hay `flow-router`.
- 2026-12-15 [D-003] [Locked]: Luật `flow-router` & Sprite/Atlas: reskin bắt buộc gửi ảnh gốc làm reference (`images[]`) để khóa bố cục và `W×H`, tuyệt đối không bật tách nền tự động cho art game Tami.
- 2026-12-15 [D-004] [Locked]: Luật Tami CMS: mặc định `https://tami.demover.site`, auth `Authorization: Bearer tami_sk_...` (bỏ `X-Tenant`); luôn tạo Draft Art Set mới (`POST /api/v1/admin/art/sets` hoặc `/:setId/clone`), cấm ghi đè/activate live khi user chưa xác nhận; backup cục bộ trước khi sửa `item_art`; lọc slot rỗng (`present === false` / `bytes === 0`) và không gửi `Authorization` khi tải ảnh public `/a/` hoặc CDN.
- 2026-12-15 [D-005] [Locked]: Luật Custom OpenAI-compatible Vision LLM: test key & gọi API đi thẳng custom Base URL (không check key trên OpenAI); nén ảnh/contact sheet JPEG `<= 160 KB`/ảnh và tổng JSON body `<= 700 KB` (đẩy ảnh vòng cũ khi multi-turn tool); chuẩn hóa schema OpenAI (`role: "tool"` bỏ `name`, `assistant` `tool_calls` dùng `content: ""`, bỏ `image_url.detail`, lọc unpaired UTF-16 surrogates, retry bỏ `response_format` nếu gặp 400/422).
- 2026-12-15 [D-006]: Cài native Tami REST client (`tamiClient.ts`) + `ugs tami` trong repo thay vì `@tami/cli` — gói `@tami/cli` đang `private: true` chưa publish npm.
- 2026-12-15 [D-007]: Lưu token `flow-router` và `tami_sk_...` trong OS keychain qua `secureStorage.ts` (`generation.providerKeys.v1`, `tami.credentials.v1`) — cấm ghi plaintext vào JSON.
- 2026-12-15 [D-008]: Mặc định publish reskin dùng CoW clone (`POST /api/v1/admin/art/sets/:setId/clone`) tạo Draft mới, chỉ tạo set rỗng khi chưa có active set — giữ nguyên mọi slot không đổi.
- 2026-12-15 [D-009]: Dùng 1 React component `ImageComparePane.tsx` cho Asset Hub & `FilePreviewDrawer` — tự chạy trong cửa sổ tách rời `preview_window.rs` mà không viết lại UI Rust.
- 2026-12-15 [D-010]: Đóng gói `tami-reskin/SKILL.md` vào `resources/skills/` + tự nạp ngầm trong `useStore.ts`/`agent_access.rs` — không bắt chọn skill thủ công, không phá `check:*`.
- 2026-12-15 [D-011]: Sửa `free_proxy.rs:2172` và `temporary_chat_tools.rs:269` phát `content: ""` thay `null` cho assistant `tool_calls` — tuân thủ đồng nhất `D-005`.
- 2026-12-15 [D-012] [Locked — Gate 1]: Mở track `/AGENTS.md` và `!/docs/specs/` + `!/docs/specs/**` trong `.gitignore` (vẫn ignore các thư mục con khác dưới `/docs/`) để PR chứa đủ `AGENTS.md`, `DECISIONS.md` và `SPEC.md`.
- 2026-12-15 [D-013] [Locked — Gate 1]: Đọc `tami.credentials.v1` và `generation.providerKeys.v1` từ OS keychain ở Rust rồi bơm env (`TAMI_API_KEY`, `TAMI_BASE_URL`, `FLOW_ROUTER_API_KEY`, `FLOW_ROUTER_BASE_URL`) vào tiến trình `ugs tami` CLI agent — không ghi vào prompt hay log.
- 2026-12-15 [D-014] [Locked — Gate 1]: `flow-router` `POST /v1/images/edits` gửi JSON `{ model, prompt, images: [...], size, n }` theo `D-003` và tự động fallback sang `multipart/form-data` khi nhận HTTP `415`.
- 2026-12-15 [D-015] [Locked — Gate 1]: Lấy deterministic mocked unit/integration tests + `npm run cli:build` + `cargo test` làm cổng kiểm tra mặc định; live desktop UI smoke test chỉ chạy khi Chủ sở hữu yêu cầu thêm.
- 2026-12-15: Approved allowlist widening for `app/src/panels/SettingsModal.gameExperts.test.tsx`, `app/src/main.tsx`, `.gitignore`, `AGENTS.md`, `app/src/components/ai/FilePreviewDrawer.test.tsx`, and `app/src/lib/assetHub.test.ts` — `neon-fix` Round 1 (`#4`, `#5`, `#9`).
