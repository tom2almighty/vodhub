[中文](README.md)

# vodhub

## Overview

A single-binary, self-hosted Mac CMS video aggregator and player built with Go and React, featuring a unified admin console, concurrent streaming search, direct HLS/MP4 stream parsing, domestic Douban recommendations and curated playlists (official rankings and celebrity filmographies), source-native catalog browsing, and optional per-source API request proxying.

Watch history and search history stay isolated per browser in `localStorage`. Authentication keeps a single admin password (`ADMIN_PASSWORD`) and an optional admin-managed viewer password.

## Development Setup

Requirements: Go 1.26+, Node.js 22+, pnpm 12+.

1. Prepare environment variables:

```bash
cp .env.example .env
```

Environment variables only cover bootstrap and security settings: required `ADMIN_PASSWORD` and `AUTH_SECRET` (32+ random characters), plus optional `PORT`, `DATA_DIR`, `AUTH_TOKEN_TTL`, and one-time seed `SOURCES_URL` / `SOURCES_JSON`. Site name, announcement, viewer password, search concurrency/timeout, upstream API proxy, extra image proxy hosts, and curated playlists are configured in `/admin`, persisted to `DATA_DIR/settings.json`, and hot-applied immediately.

2. Start the Go backend (default `:3000`):

```bash
go run ./cmd/vodhub
```

3. Start the Vite frontend dev server (default `:5173`, proxying `/api` to `:3000`):

```bash
cd web
pnpm install
pnpm dev
```

## Build & Deployment

Build the self-contained single binary with embedded frontend assets:

```bash
cd web && pnpm install && pnpm build && cd ..
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/vodhub ./cmd/vodhub
./bin/vodhub
```

Docker Compose deployment (configure `compose.yaml` first):

```bash
docker compose up -d
```

Video sources (`sources.json`), runtime settings & playlists (`settings.json`), and category cache (`catalog-cache.json`) are persisted via the bind mount `./data:/app/data`. Default listening port is `3000`.

## License

Licensed under [AGPL-3.0](LICENSE).
