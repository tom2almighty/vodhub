# AGENTS.md

This file provides guidance when working with code in this repository.

## Project

vodhub is a single-binary self-hosted Mac CMS (苹果CMS) video aggregator built with a Go standard-library backend (`cmd/vodhub`, `internal/`) and an embedded React + Vite + Tailwind CSS v4 + Shadcn (`base-nova`) frontend (`web/`). Video sources (`DATA_DIR/sources.json`) and hot-reloadable runtime settings & playlists (`DATA_DIR/settings.json`) are persisted atomically on disk, while watch history and search history stay isolated per browser in `localStorage`. User-facing copy and error messages are Simplified Chinese.

## Commands

### Backend (Go)

| Command | Purpose |
| --- | --- |
| `go run ./cmd/vodhub` | Run Go API + embedded SPA server on `:3000` |
| `go vet ./...` | Static analysis |
| `go test ./...` | Run Go unit tests |
| `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/vodhub ./cmd/vodhub` | Build single self-contained binary (embeds `web/dist`) |

### Frontend (`web/`, pnpm 12+)

| Command | Purpose |
| --- | --- |
| `pnpm --dir web dev` | Vite dev server on `:5173`, proxying `/api` to `http://127.0.0.1:3000` |
| `pnpm --dir web check` | `biome check .` — lint + format check |
| `pnpm --dir web typecheck` | `tsc --noEmit` |
| `pnpm --dir web build` | `tsc --noEmit && vite build` → outputs to `web/dist` |

## Architecture

- `cmd/vodhub/main.go` — entrypoint, `log/slog` JSON logger, source & settings store bootstrap, graceful HTTP shutdown.
- `internal/config/` — minimal bootstrap/security env loader (`PORT`, `DATA_DIR`, `ADMIN_PASSWORD`, `AUTH_SECRET`, `AUTH_TOKEN_TTL`, `SOURCES_URL`, `SOURCES_JSON`).
- `internal/auth/` — HMAC-SHA256 tokens, dual-role password auth (`ADMIN_PASSWORD` → `admin`, hot-reloadable viewer password → `viewer`), IP login rate limiter.
- `internal/store/` — atomic JSON persistence for video sources/subscriptions (`sources.json`) and runtime settings & playlists (`settings.json`).
- `internal/cms/` — native Go MacCMS client (hot-reloadable concurrency/timeout/proxy, concurrent streaming search, relevance scoring/filtering, `ParseDirectPlayLines` keeping only HLS/MP4 direct streams for Video.js 10, persistent `catalog-cache.json`, source-native `?ac=list` grouping with zero noise/keyword filtering, and real/fake-search probing).
- `internal/douban/` — domestic homepage recommendations (`华语` / `国产剧` / `国内`), category proxy, official `subject_collection` rankings, unified celebrity/official-ranking search, `personage/{id}` → `celebrity_id` resolution, and cached full-catalog `celebrity/{id}/works` filtering (role, media type, sort).
- `internal/shortdrama/` — Hongguo public short-drama ranking & category discovery parser with bounded singleflight TTL cache and hot-reloadable proxy client.
- `internal/proxy/` — image proxy with hot-reloadable extra host allowlist (always preserving `doubanio.com` / `douban.com`), DNS-resolved IP blocking, redirect re-validation, and 8 MB cap.
- `internal/server/` — Go 1.22+ `http.ServeMux` routing, role middleware, structured JSON logs, unified `{ code, message }` error envelope, gzip compression (excluding `/api/search-stream` and `/api/image`), and `embed.FS` SPA fallback.
- `web/` — `embed.go` + Vite/React SPA (`src/pages/AdminPage.tsx`, `src/pages/PlaylistsPage.tsx`, `src/components/admin/`, `src/hooks/`, `src/lib/`).

## Key Invariants

- **Dual roles, admin-only source config**: `ADMIN_PASSWORD` grants `admin` access (`/admin` & `/api/admin/*`); the hot-reloadable viewer password grants read-only `viewer` access with no client-side source overrides.
- **Direct streams only**: `ParseDirectPlayLines` keeps only HLS/MP4/WebM direct media URLs and discards `/share/` and HTML wrapper iframe pages.
- **Browser-local user data**: Watch history and search history live in each browser's `localStorage`.
- **API-only proxy**: Upstream API proxy only proxies MacCMS JSON API calls (and optional Hongguo fallback); video streams always play directly from the browser.
- **Shadcn / Base UI**: `web/components.json` uses `style: "base-nova"`. Put `isolate z-50` on Base UI `Positioner`, not `Popup`.
