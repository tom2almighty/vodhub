package server

import (
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"vodhub/internal/douban"
	"vodhub/internal/store"
)

var digitsOnlyRe = regexp.MustCompile(`^[0-9]+$`)

func (s *Server) handleAdminGetSettings(w http.ResponseWriter, _ *http.Request) {
	settings := s.settings.Get()
	writeJSON(w, http.StatusOK, map[string]any{
		"siteName":               settings.SiteName,
		"announcementTitle":      settings.AnnouncementTitle,
		"announcement":           settings.Announcement,
		"accessPassword":         settings.AccessPassword,
		"searchConcurrency":      settings.SearchConcurrency,
		"searchTimeoutSeconds":   settings.SearchTimeoutSeconds,
		"upstreamProxy":          settings.UpstreamProxy,
		"imageProxyAllowedHosts": settings.ImageProxyAllowedHosts,
		"hasUpstreamProxy":       s.cms.HasUpstreamProxy(),
	})
}

func (s *Server) handleAdminSaveSettings(w http.ResponseWriter, r *http.Request) {
	var patch store.GeneralSettingsPatch
	if err := decodeJSONBody(r, 64*1024, &patch); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体格式无效")
		return
	}

	saved, err := s.settings.SaveGeneral(patch)
	if err != nil {
		s.logger.Error("save settings failed", "error", err)
		writeError(w, http.StatusInternalServerError, "SAVE_FAILED", "保存系统设置失败")
		return
	}

	// Hot-apply runtime settings across services immediately.
	s.auth.SetAccessPassword(saved.AccessPassword)
	s.cms.ApplySettings(
		saved.SearchConcurrency,
		time.Duration(saved.SearchTimeoutSeconds)*time.Second,
		saved.UpstreamProxy,
	)
	s.shortDrama.SetProxyClient(s.cms.ProxyHTTPClient())
	s.imgProxy.SetAllowedHosts(saved.ImageProxyAllowedHosts)

	writeJSON(w, http.StatusOK, map[string]any{
		"siteName":               saved.SiteName,
		"announcementTitle":      saved.AnnouncementTitle,
		"announcement":           saved.Announcement,
		"accessPassword":         saved.AccessPassword,
		"searchConcurrency":      saved.SearchConcurrency,
		"searchTimeoutSeconds":   saved.SearchTimeoutSeconds,
		"upstreamProxy":          saved.UpstreamProxy,
		"imageProxyAllowedHosts": saved.ImageProxyAllowedHosts,
		"hasUpstreamProxy":       s.cms.HasUpstreamProxy(),
	})
}

func (s *Server) handleAdminListPlaylists(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"items": s.settings.Get().Playlists,
	})
}

func (s *Server) handleAdminSearchPlaylists(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeError(w, http.StatusBadRequest, "MISSING_QUERY", "请输入搜索关键词")
		return
	}
	hits, err := s.douban.SearchPlaylists(r.Context(), q)
	if err != nil {
		s.logger.Error("search douban playlists failed", "query", q, "error", err)
		writeError(w, http.StatusBadGateway, "DOUBAN_ERROR", "搜索豆瓣片单失败，请稍后重试")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": hits,
	})
}

func (s *Server) handleAdminResolvePersonage(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if !digitsOnlyRe.MatchString(id) {
		writeError(w, http.StatusBadRequest, "INVALID_ID", "无效的 personage ID")
		return
	}
	info, err := s.douban.ResolvePersonage(r.Context(), id)
	if err != nil {
		if errors.Is(err, douban.ErrNoCelebrityProfile) {
			writeError(w, http.StatusNotFound, "NO_CELEBRITY_PROFILE", err.Error())
			return
		}
		s.logger.Error("resolve douban personage failed", "id", id, "error", err)
		writeError(w, http.StatusBadGateway, "DOUBAN_ERROR", "解析豆瓣人物 ID 失败，请稍后重试")
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleAdminSavePlaylists(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []store.PlaylistConfig `json:"items"`
	}
	if err := decodeJSONBody(r, 256*1024, &body); err != nil || body.Items == nil {
		writeError(w, http.StatusBadRequest, "INVALID_BODY", "请求体必须包含 items 数组")
		return
	}

	saved, err := s.settings.SavePlaylists(body.Items)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_PLAYLIST", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": saved,
	})
}

func (s *Server) handleAdminResetPlaylists(w http.ResponseWriter, _ *http.Request) {
	saved, err := s.settings.ResetPlaylists()
	if err != nil {
		s.logger.Error("reset playlists failed", "error", err)
		writeError(w, http.StatusInternalServerError, "RESET_FAILED", "恢复默认片单失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": saved,
	})
}
