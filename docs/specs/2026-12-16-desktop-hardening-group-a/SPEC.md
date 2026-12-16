# SPEC: Group A Desktop Hardening — Release Observability, SQLite WAL/Schema Versioning & Zero-Plaintext `secureStorage`

- **Date**: 2026-12-16 | **Status**: Approved (Gate 1 — 2026-12-16)
- **Decisions**: `DECISIONS.md` (`D-002`, `D-004`, `D-005`, `D-007`, `D-015`, `D-026`..`D-029`)
- **Spec Audit**: `Spec audit: NOT RUN (worker constraint — no subagents permitted in this dispatch)`

---

## Goal

Harden the Tauri desktop shell of `thapld/UltraGameStudio` (Option B) across three 100% file-disjoint slices: (1) enable rotated, secret-redacted file logging on release builds with end-to-end `trace_id` correlation across `tamiClient` / `imageGeneration` / `openaiCompatible` ↔ `tauriFetch` ↔ Rust `proxy_http`; (2) upgrade `skills/state.rs` `index.sqlite` to WAL mode with composite query indexes and idempotent `PRAGMA user_version` migrations; and (3) eliminate plaintext `localStorage` secret fallback on Tauri desktop while keeping browser fallback and deterministic recovery tests green.

---

## Codebase Map & Top 3 Riskiest Files

1. `app/src-tauri/src/lib.rs:40,26488-26494,26698` — Tauri plugin setup gates `tauri_plugin_log` behind `cfg!(debug_assertions)` with default 40 KB / `KeepOne` and no secret redaction; registers `proxy_http::proxy_http`.
2. `app/src-tauri/src/proxy_http.rs:37-68,191-288` — Blocking `ureq` CORS-bypass proxy (`ProxyHttpRequest` / `ProxyHttpResponse`); lacks `trace_id` and structured request/error logging.
3. `app/src/lib/tauri.ts:2901-2904,3010-3068` & `app/src/lib/tauriFetch.budget.test.ts:58-63` — `tauriFetch(input, init, options)` IPC bridge to `proxy_http`; strict budget test asserts exact IPC payload keys when optional options are omitted.
4. `app/src/lib/tamiClient.ts:80-110,263-275,332-454`, `app/src/lib/imageGeneration.ts:1270-1552,2223-2237`, `app/src/lib/modelGateway/adapters/openaiCompatible.ts:58-133` — Tami CMS, `flow-router`/image, and Vision LLM clients calling `tauriFetch`; `imageGeneration.test.ts:503,571` strictly assert upstream `init.headers`.
5. `app/src-tauri/src/skills/state.rs:15-38,138-147` — Opens `.state/index.sqlite` with `busy_timeout(30s)` and `PRAGMA synchronous=FULL`, runs unversioned `CREATE TABLE IF NOT EXISTS` before `BEGIN IMMEDIATE;`, without WAL or secondary indexes.
6. `app/src-tauri/src/skills/api.rs:145,191` — Unindexed queries: `receipts WHERE origin=?1 AND skill_id=?2 AND file_path='SKILL.md' AND revision=?3 AND full_read=1` (`145`) and `batches WHERE origin=?1` (`191`).
7. `app/src-tauri/src/memory_transactions.rs:57-74` & `app/src-tauri/src/cc_switch_import.rs:230` — Other audited SQLite sites: `gate.sqlite` is a tableless cross-process mutex; `cc_switch_import.rs` opens an external DB `SQLITE_OPEN_READ_ONLY` — both untouched.
8. `app/src/lib/secureStorage.ts:23-41,92-151,922-1145` — Manages 8 `SECRET_NAMES`; `flushSecretsToLocalStorageFallback()` (`1059-1145`, called by `quitFlush.ts:63,111`) writes 4 legacy secret buckets plaintext to `localStorage` even on Tauri, and `loadSecureStorage()` (`1026-1029`) logs `"keeping localStorage fallback"`.
9. `app/src/lib/tamiSettings.ts:163-223`, `app/src/lib/generationSettingsStore.ts:499-531`, `app/src/lib/apiConfig.ts:692-719`, `app/src/lib/gatewayConfig.ts:536-615`, `app/src/lib/freeChannels.ts:571-592,899-918` — Tami/generation/apiConfig/gateway fail closed on Tauri keychain errors; `freeChannels.ts:575-587,903-911` still fall through to plaintext `localStorage` when `isTauri() && !secureStorageAvailable()`.
10. `app/src/lib/secureStorage.persistence.test.ts`, `app/src/lib/secureStorage.recovery.test.ts:534-610`, `app/src/lib/apiConfig.diskStore.test.ts:109-143`, `app/src/lib/apiConfig.secureMerge.test.ts:108-130` — Persistence/recovery suites; 4 tests invoke `flushSecretsToLocalStorageFallback()` under Tauri mock to seed legacy stale mirrors.

**Top 3 Riskiest Files (`path:line`)**:
1. `app/src/lib/secureStorage.ts:1023-1145` (+ `app/src/lib/freeChannels.ts:571-592,899-918`) — Disabling desktop plaintext fallback must keep browser dev (`!isTauri()`), legacy one-time migration (`migrateLocalStorageSecrets()`), and all recovery non-resurrection invariants intact without loosening assertions.
2. `app/src/lib/tauri.ts:2901-3068` & `app/src-tauri/src/proxy_http.rs:37-68,191-288` — Mutating `init.headers` would break `imageGeneration.test.ts:571` and risk third-party CORS errors; unconditionally sending `traceId` would break `tauriFetch.budget.test.ts:58-63`. Passing optional `TauriFetchOptions.traceId` → `ProxyHttpRequest.trace_id` preserves both.
3. `app/src-tauri/src/skills/state.rs:16-38,143-147` — `PRAGMA journal_mode=WAL` fails inside a transaction, and DDL inside the caller's `RootGuard` transaction rolls back on drop; WAL pragmas must run pre-transaction, migrations must run in an isolated double-checked `BEGIN IMMEDIATE ... COMMIT`, and `-wal`/`-shm` sidecars must pass `safe_chain`.

---

## Design Contracts & Exact Changes

### Slice 1 — Release Observability, Log Redaction & `trace_id` (`#4`, `D-026`)
- **`app/src-tauri/src/log_redact.rs` (Create)**: Zero new crates (`Cargo.lock` untouched). Export:
  - `pub fn redact_secrets(input: &str) -> String`: deterministic scanner redacting `tami_sk_[A-Za-z0-9._-]+`, `Bearer <token>` (→ `Bearer [REDACTED]`), and key/value pairs for `api_key`, `apiKey`, `x-api-key`, `authorization`, `token`, `FLOW_ROUTER_API_KEY`, `TAMI_API_KEY` across JSON, query-string, header, and env syntax.
  - `pub fn sanitize_url_for_log(raw_url: &str) -> String`: parses via `url::Url` (`Cargo.toml:42`), keeps `scheme://host[:port]/path`, strips userinfo and replaces non-empty query/fragment with `?<redacted>`.
- **`app/src-tauri/src/lib.rs:40,26488-26494` (Modify)**:
  - Add `mod log_redact;` at `lib.rs:40`.
  - Remove `if cfg!(debug_assertions)` gate at `lib.rs:26488-26494` so `tauri_plugin_log` runs on **both** debug and release:
    - `max_file_size(5 * 1024 * 1024)` (5 MB) + `rotation_strategy(RotationStrategy::KeepSome(5))` (5 archived + 1 active ≈ 30 MB cap; `>= 1` avoids `KeepSome(0)` underflow in `tauri-plugin-log 2.8.0`).
    - Targets: `TargetKind::LogDir { file_name: Some("ultragamestudio".into()) }` always (`com.ultragamestudio.desktop`), plus `TargetKind::Stdout` only under `cfg!(debug_assertions)`.
    - Centralized `.format(...)` (invoked last, never overwritten by `.timezone_strategy`) emitting UTC timestamp, level, target, and `log_redact::redact_secrets(&message.to_string())`.
    - Level: `Info` in debug; release level per Gate 1 Decision #3 (recommended `Info` with `ureq`, `reqwest`, `hyper`, `hyper_util`, `rustls`, `tao`, `wry` capped at `Warn` via `.level_for`).
- **`app/src-tauri/src/proxy_http.rs:37-68,191-288` (Modify)**:
  - Add `#[serde(default)] pub trace_id: Option<String>` to `ProxyHttpRequest`.
  - `resolve_trace_id(incoming: Option<&str>) -> String`: keeps `[A-Za-z0-9._-]` up to 64 chars, else generates `px-<pid>-<AtomicU64>`.
  - Log structured single lines (NEVER headers/bodies): `log::info!` on `2xx`/`3xx` (`trace_id`, `method`, `url=safe_url`, `status`, `elapsed_ms`, `bytes`); `log::warn!` on `4xx`/`5xx` or transport/timeout/size errors (with `redact_secrets` applied to error text and returned `Err`).
- **Frontend `trace_id` (`traceId.ts`, `tauri.ts`, `tamiClient.ts`, `imageGeneration.ts`, `openaiCompatible.ts`)**:
  - `app/src/lib/traceId.ts` (Create — zero Tauri/DOM imports for `tsconfig.cli.json`): export `createTraceId(prefix)` (`<prefix>-<base36>-<rand6>`) and `redactLogSecrets(input, extraSecrets)`.
  - `app/src/lib/tauri.ts:2901-2904,3061-3067`: add `traceId?: string` to `TauriFetchOptions`; include `...(options?.traceId ? { traceId: options.traceId } : {})` in `proxy_http` invoke payload (`tauriFetch.budget.test.ts:58-63` unchanged).
  - `app/src/lib/tamiClient.ts:80-90,263-275,332-454`: add `readonly traceId?: string` to `TamiClientError`; pass `{ traceId: createTraceId('tami') }` via `resolveDefaultFetch` → `tauriFetch` (custom `options.fetchFn` signature & `init.headers` unchanged); include redacted `[trace=...]` on network/HTTP errors.
  - `app/src/lib/imageGeneration.ts:1270-1552,2223-2237`: create `traceId = createTraceId('img')` in `generateImage`, pass `{ traceId }` as 3rd arg to `tauriFetch` in `generateOpenAiImages` (never mutating `init.headers`, preserving `imageGeneration.test.ts:503,571`), and attach redacted `[trace=...]` to `imagesFromResponse` errors.
  - `app/src/lib/modelGateway/adapters/openaiCompatible.ts:18-133`: create `traceId = createTraceId('llm')`, pass `{ traceId }` to `tauriFetch` at `lines 68,81`, and throw `HTTP ${res.status}: ${redactLogSecrets(detail, [apiKey])} [trace=${traceId}]` at `line 129` (preserves `openaiCompatible.test.ts:128`).

### Slice 2 — SQLite WAL, Composite Indexes & `PRAGMA user_version` (`#3`, `D-027`)
- **`app/src-tauri/src/skills/state.rs:15-38` (Modify)**:
  - Validate `index.sqlite`, `index.sqlite-wal`, and `index.sqlite-shm` with `super::validation::safe_chain` (`validation.rs:240` allows `NotFound`).
  - After `conn.busy_timeout(Duration::from_secs(30))`, execute outside any transaction:
    - `PRAGMA journal_mode=WAL` (via `query_row`, accepting `"wal"` case-insensitively).
    - `PRAGMA synchronous=FULL` (or `NORMAL` per Gate 1 Decision #2; recommended `FULL`).
  - Add `const CURRENT_SCHEMA_VERSION: i64 = 1;` and `ensure_schema(conn: &Connection) -> Result<(), String>`:
    - `version == 1`: fast-path `Ok(())` (zero DDL writes).
    - `version > 1`: fail closed (`Err("unsupported skills index schema version ...")`).
    - `version < 1`: run dedicated `BEGIN IMMEDIATE`, re-check `PRAGMA user_version` under write lock, execute existing 4 `CREATE TABLE IF NOT EXISTS` statements + `CREATE INDEX IF NOT EXISTS idx_receipts_lookup ON receipts(origin, skill_id, file_path, revision, full_read);` (`api.rs:145`) + `CREATE INDEX IF NOT EXISTS idx_batches_origin ON batches(origin);` (`api.rs:191`) + `PRAGMA user_version = 1;` + `COMMIT;` (rollback on error).
  - Then begin caller's `BEGIN IMMEDIATE;` gate (`state.rs:31`) and `transactions::recover(&guard)?` unchanged.
- **Audited Non-Target SQLite Sites (`MUST NOT TOUCH`)**: `memory_transactions.rs:61-69` (`gate.sqlite`, tableless lock), `cc_switch_import.rs:230` (read-only external DB), `skills/api.rs` (queries accelerated transparently).

### Slice 3 — Desktop `secureStorage.ts` Plaintext Fallback Lock (`#7`, `D-028`)
- **Option A (Recommended — Block ALL 8 secrets on Tauri desktop, subject to Gate 1 Decision #1)**:
  - `app/src/lib/secureStorage.ts`:
    - Export `DESKTOP_NO_PLAINTEXT_SECRETS` (all 8 `SECRET_NAMES` under Option A; or `[TAMI_CREDENTIALS_SECRET, GENERATION_PROVIDER_KEYS_SECRET, REMOTE_WORKSPACE_SECRET, REMOTE_RUNNER_CONNECTION_SECRET]` under Option B) and `isDesktopPlaintextFallbackBlocked(secretName?: string): boolean`.
    - Guard `flushSecretsToLocalStorageFallback()` (`1059`): under Option A, early-return `if (isTauri() || !hasWindow()) return;` — zero plaintext writes to `localStorage` on desktop quit/beforeunload (durability uses awaited `flushSecureStorage()` at `quitFlush.ts:117`). Browser/dev (`!isTauri()`) unchanged.
    - Update `loadSecureStorage()` catch warning (`1026-1029`): state desktop plaintext fallback is disabled when `isTauri()`. Keep `migrateLocalStorageSecrets()` (`922-989`) intact for legacy one-time migration/strip.
  - `app/src/lib/freeChannels.ts` *(Option A only)*: using existing `isTauri` import (`line 3`), fail closed when `isTauri() && !secureStorageAvailable()` in `writeRecord` (`575-587`, return `false`) and `setCachedFreeProxyToken` (`903-911`, return early) instead of writing plaintext to `localStorage`.
  - **Tests (Zero Assertion Loosening)**:
    - `app/src/lib/secureStorage.persistence.test.ts`: add desktop (`isTauri() === true`) negative tests proving `flushSecretsToLocalStorageFallback()`, keychain init failure, keychain write failure, and `freeChannels` writes NEVER store plaintext secrets in `localStorage`, plus browser (`!isTauri()`) positive test.
    - `app/src/lib/secureStorage.recovery.test.ts:542-544,582-584`, `app/src/lib/apiConfig.diskStore.test.ts:118,128`, `app/src/lib/apiConfig.secureMerge.test.ts:116` *(Option A only)*: seed pre-existing legacy inline `localStorage` directly instead of calling desktop `flushSecretsToLocalStorageFallback()` to create the stale mirror fixture, preserving 100% of non-resurrection assertions.

---

## Files Touched (0 Overlap Across Slices)

### Slice 1 — Release Observability, Redaction & `trace_id` (13 files: 3 Create, 10 Modify)
- `app/src-tauri/src/log_redact.rs` — Create
- `app/src-tauri/src/lib.rs` — Modify
- `app/src-tauri/src/proxy_http.rs` — Modify
- `app/src/lib/traceId.ts` — Create
- `app/src/lib/traceId.test.ts` — Create
- `app/src/lib/tauri.ts` — Modify
- `app/src/lib/tauriFetch.budget.test.ts` — Modify
- `app/src/lib/tamiClient.ts` — Modify
- `app/src/lib/tamiClient.test.ts` — Modify
- `app/src/lib/imageGeneration.ts` — Modify
- `app/src/lib/imageGeneration.test.ts` — Modify
- `app/src/lib/modelGateway/adapters/openaiCompatible.ts` — Modify
- `app/src/lib/modelGateway/adapters/openaiCompatible.test.ts` — Modify

### Slice 2 — SQLite WAL, Composite Indexes & Schema Versioning (1 file: 1 Modify)
- `app/src-tauri/src/skills/state.rs` — Modify

### Slice 3 — Desktop `secureStorage.ts` Plaintext Fallback Lock (6 files Option A / 2 files Option B)
- `app/src/lib/secureStorage.ts` — Modify
- `app/src/lib/secureStorage.persistence.test.ts` — Modify
- `app/src/lib/freeChannels.ts` — Modify *(Option A only)*
- `app/src/lib/secureStorage.recovery.test.ts` — Modify *(Option A only)*
- `app/src/lib/apiConfig.diskStore.test.ts` — Modify *(Option A only)*
- `app/src/lib/apiConfig.secureMerge.test.ts` — Modify *(Option A only)*

---

## Risks Ranked

1. **High — Strict existing IPC/header test contracts** (`tauriFetch.budget.test.ts:58-63`, `imageGeneration.test.ts:503,571`, `openaiCompatible.test.ts:128`): *Mitigation* — pass `traceId` only via optional `TauriFetchOptions.traceId` → `ProxyHttpRequest.trace_id` (omitted when undefined), never mutate `init.headers`, append `[trace=...]` at end of error text.
2. **High — Secret leakage via URL query params or dep crate logs** (`lib.rs:26490`, `proxy_http.rs:276`): *Mitigation* — strip queries in `sanitize_url_for_log`, redact globally in `tauri_plugin_log::Builder::format`, cap `ureq`/`reqwest`/`hyper` targets at `Warn`, unit-test all secret patterns.
3. **High — Vacuous/failing stale-mirror tests after blocking desktop flush** (`secureStorage.recovery.test.ts:534-610`, `apiConfig.*.test.ts`): *Mitigation* — seed legacy inline `localStorage` directly in those 4 tests under Option A without loosening assertions, and test both Tauri and browser modes explicitly.
4. **Medium — SQLite WAL transaction ordering & concurrent migration races** (`skills/state.rs:23-38,143-147`): *Mitigation* — run WAL/synchronous pragmas outside transactions after `busy_timeout(30s)`, isolate schema migration in a double-checked `BEGIN IMMEDIATE ... COMMIT`, check `-wal`/`-shm` with `safe_chain`, verify with `EXPLAIN QUERY PLAN` + multi-thread Rust tests.
5. **Low — `tauri-plugin-log 2.8.0` `KeepSome(0)` underflow or `.timezone_strategy()` overwriting `.format()`**: *Mitigation* — hard-code `KeepSome(5)` and register `.format(...)` last.

---

## Test Plan & Focused Toolsets

- **Frontend (`cd app`)**: `npm run typecheck && npm run test && npm run check:prompt-lock && npm run check:built-in-workflows`
  - Slice 1 fast test: `npx vitest run src/lib/traceId.test.ts src/lib/tauriFetch.budget.test.ts src/lib/tamiClient.test.ts src/lib/imageGeneration.test.ts src/lib/modelGateway/adapters/openaiCompatible.test.ts`
  - Slice 3 fast test: `npx vitest run src/lib/secureStorage.persistence.test.ts src/lib/secureStorage.recovery.test.ts src/lib/secureStorage.remote.test.ts src/lib/apiConfig.diskStore.test.ts src/lib/apiConfig.secureMerge.test.ts src/lib/freeChannels.test.ts src/lib/tamiSettings.test.ts src/lib/quitFlush.test.ts`
- **Rust (`cd app/src-tauri`)**: `cargo check && cargo test`
  - Slice 1 fast test: `cargo test log_redact proxy_http`
  - Slice 2 fast test: `cargo test skills::state skills::transactions_tests` (new tests in `skills/state.rs` use `std::env::temp_dir()` for cross-platform macOS/Linux/Windows execution: WAL check, `EXPLAIN QUERY PLAN` index proof, legacy v0→v1 migration, `user_version > 1` fail-closed, concurrent opens, `-wal` symlink rejection).
- **Live UI / Toolsets**: Deterministic tests are the default gate (`D-015`); CLI-only (`npm`, `cargo`, `git`), no browser/e2e MCP.

---

## What We Will NOT Do (Anti-Scope)

- **Group C (`D-002`)**: No edits to `backend/Dockerfile`, `docker-compose*.yml`, `backend/src/server.mjs`, `backend/src/admin.html`; no Docker/local backend runs.
- **Group B (Deferred)**: No Prompt Caching, `free_proxy_stop` shutdown hooks, or Circuit Breaker in this wave.
- **Never-Touch**: `app/package-lock.json`, `app/src-tauri/Cargo.lock`, `.env*`, external repos (`tami`, `flow-router`), `memory_transactions.rs`, `cc_switch_import.rs`, `skills/api.rs`.

---

## Execution Mode & 3-Part Slice Briefs

**Mode**: Parallel disjoint wave (`neon-teamwork` / `/swarm`) — all 3 slices have 0 overlapping files and pass the Early-Start Dependency Test — followed by fresh-thread cross-model `neon-review`.

- **Slice 1 (Release Observability + Redaction + `trace_id`)**:
  - *Owns*: `log_redact.rs` (Create), `lib.rs`, `proxy_http.rs`, `traceId.ts` (Create), `traceId.test.ts` (Create), `tauri.ts`, `tauriFetch.budget.test.ts`, `tamiClient.ts`, `tamiClient.test.ts`, `imageGeneration.ts`, `imageGeneration.test.ts`, `openaiCompatible.ts`, `openaiCompatible.test.ts`.
  - *MUST NOT TOUCH*: `Cargo.toml`, `Cargo.lock`, `package-lock.json`, `skills/*`, `secureStorage.ts`, `freeChannels.ts`, `backend/*`.
  - *DONE WHEN*: Release + debug rotated file logging (`5 MB × KeepSome(5)`) with `log_redact` active; `proxy_http` logs `trace_id` + sanitized URL + status + latency; 3 frontend clients propagate `traceId` via `TauriFetchOptions` without header mutation; `cargo test log_redact proxy_http`, `npm run typecheck`, and `npm run test` pass with new redaction/`trace_id` tests.
- **Slice 2 (SQLite WAL + Indexes + Schema Versioning)**:
  - *Owns*: `app/src-tauri/src/skills/state.rs`.
  - *MUST NOT TOUCH*: `Cargo.lock`, `skills/api.rs`, `memory_transactions.rs`, `cc_switch_import.rs`, `lib.rs`, `proxy_http.rs`, any frontend file.
  - *DONE WHEN*: `RootGuard::open` validates `-wal`/`-shm`, enables WAL + approved `synchronous`, runs double-checked idempotent `PRAGMA user_version = 1` migration with `idx_receipts_lookup` & `idx_batches_origin`, fails closed on `user_version > 1`, and passes `cargo test` including `EXPLAIN QUERY PLAN`, legacy v0 upgrade, concurrency, and symlink tests.
- **Slice 3 (Desktop `secureStorage.ts` Plaintext Fallback Lock)**:
  - *Owns*: `secureStorage.ts`, `secureStorage.persistence.test.ts` (+ Option A: `freeChannels.ts`, `secureStorage.recovery.test.ts`, `apiConfig.diskStore.test.ts`, `apiConfig.secureMerge.test.ts`).
  - *MUST NOT TOUCH*: `app/src-tauri/*`, `tauri.ts`, `tamiClient.ts`, `imageGeneration.ts`, `modelGateway/*`, `quitFlush.ts`, `package-lock.json`.
  - *DONE WHEN*: Desktop (`isTauri()`) never writes approved secret scope plaintext to `localStorage` on quit/beforeunload/keychain failure; browser fallback and legacy one-time migration stay intact; `npm run typecheck` and `npm run test` pass with 0 loosened assertions and new negative desktop tests.

### Command Runbook (Post Gate-1 Approval)
- **Parallel Wave**: `Use neon-teamwork to execute docs/specs/2026-12-16-desktop-hardening-group-a/SPEC.md.`
- **Sequential**: `Use neon-slice to execute Slice <1|2|3> from docs/specs/2026-12-16-desktop-hardening-group-a/SPEC.md.`
- **Review (cross-model, fresh thread)**: `Use neon-review to audit the combined diff against docs/specs/2026-12-16-desktop-hardening-group-a/SPEC.md and DECISIONS.md (verify with cd app && npm run typecheck && npm run test && npm run check:prompt-lock && npm run check:built-in-workflows and cd app/src-tauri && cargo check && cargo test).`
- **Fix (if Sev 1–2 > 0)**: `Use neon-fix to resolve the Severity 1-2 findings in REVIEW.md against docs/specs/2026-12-16-desktop-hardening-group-a/SPEC.md.`
- **Ship & Merge**: `Use neon-ship to filter temporary files, update docs, and open a Draft PR.` → `Use neon-merge to merge into main, sync local, and clean up the worktree.`

---

## Quyết định cần Chủ sở hữu xác nhận tại Gate 1

1. **(#7) Phạm vi chặn `localStorage` plaintext fallback trên Tauri desktop (`secureStorage.ts:1059`, `freeChannels.ts:575,903`)**:
   - **Phương án A (Khuyến nghị)**: Chặn tuyệt đối **toàn bộ 8 secret** khi `isTauri() === true` (vô hiệu hóa `flushSecretsToLocalStorageFallback()` trên desktop — giữ nguyên browser dev; đóng 2 lỗ hổng fail-open trong `freeChannels.ts`; seed fixture legacy trực tiếp ở 4 test trong `secureStorage.recovery.test.ts` & `apiConfig.*.test.ts` mà không làm lỏng assertion).
   - **Phương án B (Thu hẹp)**: Chỉ khóa cứng & test hồi quy cho `TAMI_CREDENTIALS_SECRET` + `GENERATION_PROVIDER_KEYS_SECRET` (+ `REMOTE_*`), giữ nguyên quit-mirror plaintext cho 4 nhóm secret cũ (`providers`, `gateway`, `freeChannels`, `freeProxy`).
2. **(#3) Mức `PRAGMA synchronous` khi bật `PRAGMA journal_mode=WAL` (`skills/state.rs:26`)**:
   - **Phương án A (Khuyến nghị)**: Giữ `PRAGMA synchronous=FULL` cùng WAL (bảo toàn 100% cam kết crash-recovery của `skills/transactions_tests.rs`, vẫn hưởng lợi WAL đọc/ghi song song).
   - **Phương án B**: Hạ xuống `PRAGMA synchronous=NORMAL` (tối ưu ghi burst trên WAL, chấp nhận rủi ro mất transaction cuối nếu mất điện đột ngột).
3. **(#4) Mức log mặc định trên bản Release desktop (`lib.rs:26488-26494`)**:
   - **Phương án A (Khuyến nghị)**: `LevelFilter::Info` trên release (ghi gọn `trace_id` + status + `elapsed_ms` cho mọi `proxy_http`, giới hạn 5 MB × 5 file ≈ 30 MB, ép crate ồn `ureq`/`reqwest`/`hyper` ở mức `Warn`).
   - **Phương án B**: `LevelFilter::Warn` trên release (chỉ ghi 4xx/5xx/lỗi mạng và cảnh báo Rust; file log nhỏ nhất nhưng không có breadcrumb `trace_id` cho các request 2xx trước khi lỗi xảy ra).
