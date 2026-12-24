package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"vodhub/internal/cms"
	"vodhub/internal/douban"
	"vodhub/internal/shortdrama"
)

func (s *Server) handleRecommendations(w http.ResponseWriter, r *http.Request) {
	data, err := s.douban.Recommendations(r.Context())
	if err != nil {
		s.logger.Error("douban recommendations failed", "error", err)
		writeError(w, http.StatusBadGateway, "DOUBAN_ERROR", "获取推荐内容失败")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=604800, s-maxage=604800")
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleDoubanCategories(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=86400, s-maxage=86400")
	writeJSON(w, http.StatusOK, s.douban.Categories())
}

func (s *Server) handleDoubanCategory(w http.ResponseWriter, r *http.Request) {
	kind := r.URL.Query().Get("kind")
	if kind == "" {
		kind = "movie"
	}
	typ := r.URL.Query().Get("type")
	start, _ := strconv.Atoi(r.URL.Query().Get("start"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))

	data, err := s.douban.Category(r.Context(), kind, typ, start, limit)
	if err != nil {
		if err.Error() == "无效的 kind" {
			writeError(w, http.StatusBadRequest, "INVALID_KIND", "无效的 kind")
			return
		}
		s.logger.Error("douban category failed", "error", err)
		writeError(w, http.StatusBadGateway, "DOUBAN_ERROR", "获取分类列表失败")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=1800, s-maxage=1800")
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleListPlaylists(w http.ResponseWriter, r *http.Request) {
	summaries := s.douban.ResolvePlaylistsMeta(r.Context(), s.settings.Get().Playlists)
	w.Header().Set("Cache-Control", "public, max-age=300, s-maxage=300")
	writeJSON(w, http.StatusOK, map[string]any{
		"items": summaries,
	})
}

func (s *Server) handlePlaylistItems(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	pl, ok := s.settings.FindPlaylist(id)
	if !ok {
		writeError(w, http.StatusNotFound, "PLAYLIST_NOT_FOUND", "片单不存在")
		return
	}
	sortBy := strings.TrimSpace(r.URL.Query().Get("sort"))
	roleExplicit := r.URL.Query().Has("role")
	role := strings.TrimSpace(r.URL.Query().Get("role"))
	mediaType := strings.TrimSpace(r.URL.Query().Get("mediaType"))
	start, _ := strconv.Atoi(r.URL.Query().Get("start"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))

	data, err := s.douban.FetchPlaylist(r.Context(), pl, douban.PlaylistQuery{
		SortBy:       sortBy,
		Role:         role,
		RoleExplicit: roleExplicit,
		MediaType:    mediaType,
		Start:        start,
		Limit:        limit,
	})
	if err != nil {
		s.logger.Error("douban playlist failed", "id", id, "sourceType", pl.SourceType, "targetId", pl.TargetID, "error", err)
		writeError(w, http.StatusBadGateway, "DOUBAN_ERROR", "获取片单内容失败，请稍后重试")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=1800, s-maxage=1800")
	resp := map[string]any{
		"playlist":  pl,
		"items":     data.Items,
		"total":     data.Total,
		"hasMore":   data.HasMore,
		"nextStart": data.NextStart,
	}
	if len(data.AvailableRoles) > 0 {
		resp["availableRoles"] = data.AvailableRoles
	}
	if len(data.AvailableMediaTypes) > 0 {
		resp["availableMediaTypes"] = data.AvailableMediaTypes
	}
	if data.ActiveRole != "" {
		resp["activeRole"] = data.ActiveRole
	}
	if data.ActiveMediaType != "" {
		resp["activeMediaType"] = data.ActiveMediaType
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleShortDramaChannels(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=86400, s-maxage=86400")
	writeJSON(w, http.StatusOK, map[string]any{
		"channels": s.shortDrama.Channels(),
	})
}

func (s *Server) handleShortDramaList(w http.ResponseWriter, r *http.Request) {
	channel := strings.TrimSpace(r.URL.Query().Get("channel"))
	if channel == "" {
		channel = "hot-drama"
	}
	genre := strings.TrimSpace(r.URL.Query().Get("genre"))
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}

	data, err := s.shortDrama.Browse(r.Context(), channel, genre, page)
	if err != nil {
		switch {
		case errors.Is(err, shortdrama.ErrInvalidChannel):
			writeError(w, http.StatusBadRequest, "INVALID_CHANNEL", err.Error())
		case errors.Is(err, shortdrama.ErrInvalidGenre):
			writeError(w, http.StatusBadRequest, "INVALID_GENRE", err.Error())
		default:
			s.logger.Error("short drama list failed", "channel", channel, "genre", genre, "page", page, "error", err)
			writeError(w, http.StatusBadGateway, "SHORT_DRAMA_ERROR", "获取短剧榜单失败，可切换至站内片库")
		}
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=1800, s-maxage=1800")
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleCMSCatalogSources(w http.ResponseWriter, r *http.Request) {
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	if kind == "" {
		kind = "all"
	}
	if !cms.IsValidCatalogKind(kind) {
		writeError(w, http.StatusBadRequest, "INVALID_KIND", "无效的频道类型")
		return
	}
	refreshRaw := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("refresh")))
	forceRefresh := refreshRaw == "1" || refreshRaw == "true"

	discovered := s.cms.DiscoverCatalogSources(r.Context(), s.selectActiveSources(), kind, forceRefresh)
	writeJSON(w, http.StatusOK, map[string]any{
		"sources": discovered,
	})
}

func (s *Server) handleCMSCatalogItems(w http.ResponseWriter, r *http.Request) {
	sourceID := strings.TrimSpace(r.URL.Query().Get("source"))
	if sourceID == "" {
		writeError(w, http.StatusBadRequest, "MISSING_SOURCE", "缺少 source 参数")
		return
	}
	src, ok := s.store.Find(sourceID)
	if !ok {
		writeError(w, http.StatusNotFound, "SOURCE_NOT_FOUND", "视频源不存在")
		return
	}
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}

	data, err := s.cms.FetchCatalogPage(r.Context(), src, category, page)
	if err != nil {
		s.logger.Error("cms catalog items failed", "source", sourceID, "category", category, "page", page, "error", err)
		writeError(w, http.StatusBadGateway, "UPSTREAM_ERROR", "获取站内片库列表失败，请稍后重试")
		return
	}
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleCMSShortDramaSources(w http.ResponseWriter, r *http.Request) {
	refreshRaw := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("refresh")))
	forceRefresh := refreshRaw == "1" || refreshRaw == "true"
	discovered := s.cms.DiscoverCatalogSources(r.Context(), s.selectActiveSources(), "short", forceRefresh)
	writeJSON(w, http.StatusOK, map[string]any{
		"sources": discovered,
	})
}

func (s *Server) handleCMSShortDramaItems(w http.ResponseWriter, r *http.Request) {
	s.handleCMSCatalogItems(w, r)
}

func (s *Server) handleImageProxy(w http.ResponseWriter, r *http.Request) {
	s.imgProxy.ServeHTTP(w, r)
}
