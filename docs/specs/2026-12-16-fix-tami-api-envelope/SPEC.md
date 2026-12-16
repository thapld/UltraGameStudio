# SPEC: Fix Tami Live API Envelope Parsing & Optimize High-Slot Pull/Render

Status: `Approved (Direct Owner Bugfix — 2026-12-16)`

## Problem Statement

Live verification against `https://tami.demover.site` (2026-12-16) revealed 3 response-envelope mismatches and 1 performance bottleneck on high-slot games (e.g., `clawmaster` with 743 present slots):

1. `GET /api/v1/admin/games` returns `{ success: true, data: { items: [...] } }` — `listGames()` only checked `Array.isArray(data)` and `data.games`, returning `[]`.
2. `GET /api/v1/admin/art/sets?game=...` returns `{ success: true, data: { items: [...] } }` — `listArtSets()` only checked `Array.isArray(data)` and `data.sets`, returning `[]`.
3. `GET /api/v1/admin/art/active?game=...` returns `{ success: true, data: { setId, baseUrl, manifest, ... } }` without a `status` field — `normalizeArtSetRecord()` defaulted `status` to `'draft'` even for `getActiveArtSet()`.
4. `GET /api/v1/admin/art/sets/{setId}/slots` returns slots with `present: true, bytes > 0, url: "https://...", previewUrl: null` — `filterPresentArtSlotsWithReport()` only read `item.previewUrl`, discarding all 743 valid slots.
5. `TamiReskinOrchestrator.pull()` downloads slots sequentially 1-by-1 with no progress or abort support, and `TamiSlotGrid` renders all slots and requests thumbnails for all 743 slots simultaneously.

## Scope & Exact Files Touched

1. `docs/specs/2026-12-16-fix-tami-api-envelope/SPEC.md` (Create)
2. `DECISIONS.md` (Modify — add `D-039`)
3. `app/src/lib/tamiClient.ts` (Modify)
4. `app/src/lib/tamiClient.test.ts` (Modify)
5. `app/src/lib/tamiReskinOrchestrator.ts` (Modify)
6. `app/src/lib/tamiReskinOrchestrator.test.ts` (Modify)
7. `app/src/panels/tamiReskin/tamiReskinI18n.ts` (Modify)
8. `app/src/panels/tamiReskin/TamiSlotGrid.tsx` (Modify)
9. `app/src/panels/tamiReskin/TamiReskinPanel.tsx` (Modify)
10. `app/src/panels/tamiReskin/TamiReskinPanel.test.tsx` (Modify)

## Technical Design

1. **`tamiClient.ts`**:
   - `listGames()`: extract array in order `Array.isArray(data)` -> `data.items` -> `data.games` -> `[]`.
   - `listArtSets(gameSlug)`: extract array in order `Array.isArray(data)` -> `data.items` -> `data.sets` -> `[]`.
   - `normalizeArtSetRecord(raw, defaultStatus = 'draft')`: unwrap `raw.artSet ?? raw.set ?? raw`; resolve `status` from `rec.status` (non-empty trimmed string), else `'active'` if `rec.activeForTenant === true || rec.activeForPlatform === true || defaultStatus === 'active'`, else `'draft'`. Pass `'active'` from `getActiveArtSet()`.
   - `filterPresentArtSlotsWithReport(rawSlots)`: resolve `previewUrl` from `(typeof item.previewUrl === 'string' && item.previewUrl.trim()) || (typeof item.url === 'string' && item.url.trim()) || ''`, strictly enforcing Trap #1 (`key`, `present === true`, `Number.isFinite(bytes) && bytes > 0`, non-empty `previewUrl`; never synthesize URLs).
2. **`tamiReskinOrchestrator.ts`**:
   - Extend `pull()` options (`PullReskinOptions`, backward-compatible) with `concurrency?: number` (default `6`, clamped `1..12`), `onProgress?: (event: { completed: number; total: number; slotKey: string }) => void`, and `signal?: AbortSignal`.
   - Download slots using a bounded worker pool, emit `onProgress` per completed slot, preserve original `slots` order in `manifest.slots` and `pulledSlots`, and abort cleanly on `signal?.aborted` without writing partial `manifest.json`. Keep `downloadPublicAsset` header rules unchanged.
3. **`TamiSlotGrid.tsx` + `TamiReskinPanel.tsx` + `tamiReskinI18n.ts`**:
   - Add slot search input (by `slot.key`) and quick filter pills (`All`, `Core`, `Custom`, `Reskinned`) with counts in `TamiSlotGrid`.
   - Paginate rendered slot cards at `SLOT_PAGE_SIZE = 48` (resetting to 48 when game/filter/search/`thumbGeneration` changes) with a `Show more (+N)` button.
   - Request thumbnails in `TamiSlotGrid` only for `visibleSlots`, preserving all `#10`–`#13` race guards.
   - Wire `AbortController` (`activeAbortRef`) and `onProgress` into `TamiReskinPanel.handlePull` with a `Cancel` button while pulling, preserving `#14` stale-pull guard.
   - Add all new i18n keys to both `en-US` and `zh-CN` in `tamiReskinI18n.ts` with 100% parity and 0 CJK in `en-US`.

## Verification Criteria

- `cd app && node check-i18n.cjs && npm run typecheck && npm run cli:build && npm run check:prompt-lock && npm run check:built-in-workflows`
- `cd app && npx eslint src/lib/tamiClient.ts src/lib/tamiClient.test.ts src/lib/tamiReskinOrchestrator.ts src/lib/tamiReskinOrchestrator.test.ts src/panels/tamiReskin/`
- `cd app && NODE_OPTIONS=--no-experimental-webstorage npx vitest run src/lib/tamiClient.test.ts src/lib/tamiReskinOrchestrator.test.ts src/lib/tamiReskinDesktopFs.test.ts cli/commands/tami.test.ts src/panels/tamiReskin/TamiReskinPanel.test.tsx src/components/WorkspaceMainSurface.test.tsx src/panels/EnglishDefaultUi.regression.test.tsx`
- `cd app && npm run build`
