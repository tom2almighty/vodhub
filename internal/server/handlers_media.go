package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"vodhub/internal/cms"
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
		kind = "movie"
	}
	if !cms.IsValidCatalogKind(kind) {
		writeError(w, http.StatusBadRequest, "INVALID_KIND", "无效的频道类型")
		return
	}
	refreshRaw := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("refresh")))
	forceRefresh := refreshRaw == "1" || refreshRaw == "true"

	active := s.selectActiveSources(
		parseIDSet(r.URL.Query().Get("exclude")),
		parseIDSet(r.URL.Query().Get("include")),
	)
	discovered := s.cms.DiscoverCatalogSources(r.Context(), active, kind, forceRefresh)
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
	active := s.selectActiveSources(
		parseIDSet(r.URL.Query().Get("exclude")),
		parseIDSet(r.URL.Query().Get("include")),
	)
	discovered := s.cms.DiscoverCatalogSources(r.Context(), active, "short", forceRefresh)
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
