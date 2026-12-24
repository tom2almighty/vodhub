[English](README.en.md)

# vodhub

## 项目简介

基于 Go 与 React 构建的单二进制自托管 Mac CMS（苹果CMS）视频聚合与播放服务，内置统一管理后台、并发流式搜索、HLS/MP4 直链解析、豆瓣国内推荐与片单（官方榜单与导演片单）、源站原生分类片库浏览及按源可选的 API 请求代理。

观看历史与搜索历史仅保存在各自浏览器 `localStorage`，权限保持单管理员（`ADMIN_PASSWORD`）与后台可配置的访客密码。

## 开发环境配置

环境要求：Go 1.26+、Node.js 22+、pnpm 12+。

1. 准备环境变量：

```bash
cp .env.example .env
```

环境变量仅保留启动与安全项：必填 `ADMIN_PASSWORD`（管理员密码）、`AUTH_SECRET`（32 位以上随机密钥），可选 `PORT`、`DATA_DIR`、`AUTH_TOKEN_TTL` 与首次启动种子 `SOURCES_URL` / `SOURCES_JSON`。站点名称、公告、访客密码、搜索并发与超时、上游 API 代理、图片代理域名及推荐片单均在管理员后台 `/admin` 中在线配置并持久化到 `DATA_DIR/settings.json`，修改后立即热生效。

2. 启动后端（默认监听 `:3000`）：

```bash
go run ./cmd/vodhub
```

3. 启动前端开发服务器（默认监听 `:5173`，自动将 `/api` 代理至 `:3000`）：

```bash
cd web
pnpm install
pnpm dev
```

## 构建与部署

构建单二进制可执行文件（前端产物自动嵌入二进制）：

```bash
cd web && pnpm install && pnpm build && cd ..
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/vodhub ./cmd/vodhub
./bin/vodhub
```

Docker Compose 部署（编辑 `compose.yaml` 后启动）：

```bash
docker compose up -d
```

容器使用绑定挂载 `./data:/app/data` 持久化视频源配置（`sources.json`）、运行设置与片单（`settings.json`）及分类缓存（`catalog-cache.json`），默认服务端口 `3000`。

## 开源许可证

本项目采用 [AGPL-3.0](LICENSE) 许可证。
