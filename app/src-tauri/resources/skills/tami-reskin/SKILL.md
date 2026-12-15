---
name: tami-reskin
description: End-to-end workflow for reskinning Tami Art CMS game assets (pull -> extract style -> pilot -> Cost Guard batch + Vision Auto-QA -> Before/After & Onion-Skin review -> CoW Draft publish & verified item_art backup).
---

# Tami Reskin Studio Workflow

Follow this 6-step pipeline whenever the user asks to pull, inspect, reskin, preview, or publish Tami game art or item art. Credentials (`TAMI_API_KEY`, `TAMI_BASE_URL`, `FLOW_ROUTER_API_KEY`, `FLOW_ROUTER_BASE_URL`) are injected automatically via environment variables — never print or log secret tokens.

## CLI Entry Point

Run `node "$UGS_TOOLS_CLI" tami <action> ... --json`:
- `games` — list games
- `sets <gameSlug>` — list art sets & active set
- `pull <gameSlug> [--set <setId>] [--out <dir>]` — pull present slots into `.tami-reskin/manifest.json`
- `pilot <gameSlug> [--slot <key>] [--prompt <text>] [--out <dir>]` — reskin 1 pilot slot via `flow-router`
- `batch <gameSlug> --prompt <text> --yes [--out <dir>]` — batch reskin (only pass `--yes` AFTER user confirms Cost Guard summary!)
- `publish <gameSlug> [--name <draftName>] [--out <dir>]` — CoW clone active set (or create Draft) and upload reskinned files (never activates)
- `preview <setId> <gameSlug>` — diff preview for a Draft set
- `item-upload <itemId> <gameSlug> <filePath> [--slot <slot>]` — backup existing item art (>0 bytes) then upload

## Mandatory Safety Rules

1. **Tami Auth & Public Assets**: Default server is `https://tami.demover.site`. Admin calls use `Authorization: Bearer tami_sk_...` and MUST NEVER send `X-Tenant`. Public `/a/*` and CDN downloads MUST NOT send `Authorization`.
2. **Trap #1 (Empty Slots)**: Read `slot.key` (not `logicalKey`) and skip any slot where `present !== true`, `bytes <= 0`, or `previewUrl` is empty. Never fabricate URLs from `key`.
3. **Layout & Dimension Lock**: Keep `removeBackground: false` (`reskinMode: true`), pass original image in `images[]`, and lock exact `W×H` (required slots: `icon` `512x512`, `logo` `1024x512`, `splash` `1080x1920`, `banner_home` `1200x630`, `maintenance_art` `800x600`).
4. **Vision Payload Limits**: Compress contact sheets and `[before, after]` QA images to JPEG `<= 160 KB` and total JSON body `<= 700 KB`.
5. **Cost Guard Before Batch**: Always present the Cost Guard summary (`slotCount`, `verifyMaxRetries`, `maxApiCalls`, provider/model, price estimate) and wait for explicit user confirmation before running `batch`.
6. **Draft-Only Publish & Backup**: Default publish uses CoW clone to a new Draft Art Set. NEVER auto-activate live (`activate` requires explicit owner approval + `--confirm-live-activate`). Always verify a `> 0 bytes` backup at `.tami-reskin/backups/items/<gameSlug>/<itemId>/<slot>-<ts>.<ext>` before overwriting `item_art`.
7. **Review Before/After**: Link `compareBeforePath` in `.tami-reskin/manifest.json` / Asset Hub so the user can inspect Before/After Slider, Onion-Skin, and Pixel-Grid before publishing.
