package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"vodhub/internal/store"
)

func (s *Server) handleListPublicSources(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"items": s.store.ListPublic(),
	})
}

func (s *Server) handleAdminListSources(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"sources":          s.store.List(),
		"subscriptions":    s.store.Subscriptions(),
		"hasUpstreamProxy": s.cms.HasUpstreamProxy(),
	})
}

func (s *Server) handleAdminSaveSources(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Sources       []store.VideoSource  `json:"sources"`
		Subscriptions []store.Subscription `json:"subscriptions"`
	}
	if err := decodeJSONBody(r, 2*1024*1024, &body); err != nil || body.Sources == nil {
		writeError(w, http.StatusBadRequest, "INVALID_BODY", "请求体必须包含 sources 数组")
		return
	}

	saved, subs, err := s.store.SaveAll(body.Sources, body.Subscriptions)
	if err != nil {
		s.logger.Error("save sources failed", "error", err)
		writeError(w, http.StatusInternalServerError, "SAVE_FAILED", "保存视频源失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"sources":          saved,
		"subscriptions":    subs,
		"hasUpstreamProxy": s.cms.HasUpstreamProxy(),
	})
}

func (s *Server) handleAdminSyncSources(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL   string `json:"url"`
		Name  string `json:"name"`
		Mode  string `json:"mode"`
		Proxy bool   `json:"proxy"`
		Save  *bool  `json:"save"`
	}
	if err := decodeJSONBody(r, 64*1024, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "请求体格式无效")
		return
	}

	targetURL := strings.TrimSpace(body.URL)
	if targetURL == "" {
		writeError(w, http.StatusBadRequest, "MISSING_URL", "请填写外部配置链接")
		return
	}
	if !store.IsHTTPURL(targetURL) {
		writeError(w, http.StatusBadRequest, "INVALID_URL", "外部链接必须是合法的 http(s) URL")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	incoming, err := store.FetchUpstream(ctx, s.cms.HTTPClient(body.Proxy), targetURL)
	if err != nil {
		writeError(w, http.StatusBadGateway, "UPSTREAM_FETCH_FAILED", err.Error())
		return
	}
	if len(incoming) == 0 {
		writeError(w, http.StatusBadRequest, "EMPTY_UPSTREAM", "外部链接未解析出有效视频源")
		return
	}

	mode := "merge"
	if body.Mode == "append" || body.Mode == "replace" {
		mode = body.Mode
	}

	merged, added, updated := store.MergeSources(s.store.List(), incoming, mode)
	var sub *store.Subscription
	if body.Save == nil || *body.Save {
		sub = &store.Subscription{
			Name:         strings.TrimSpace(body.Name),
			URL:          targetURL,
			Proxy:        body.Proxy,
			LastSyncedAt: time.Now().UTC().Format(time.RFC3339),
			LastCount:    len(incoming),
		}
	}

	saved, subs, err := s.store.SaveSynced(merged, sub)
	if err != nil {
		s.logger.Error("save synced sources failed", "error", err)
		writeError(w, http.StatusInternalServerError, "SAVE_FAILED", "保存同步结果失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"sources":          saved,
		"subscriptions":    subs,
		"added":            added,
		"updated":          updated,
		"fetched":          len(incoming),
		"hasUpstreamProxy": s.cms.HasUpstreamProxy(),
	})
}

func (s *Server) handleAdminDeleteSubscription(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "MISSING_ID", "缺少订阅 ID")
		return
	}

	subs, err := s.store.DeleteSubscription(id)
	if err != nil {
		s.logger.Error("delete subscription failed", "error", err, "id", id)
		writeError(w, http.StatusInternalServerError, "DELETE_FAILED", "删除外部链接失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"subscriptions": subs,
	})
}

func (s *Server) handleAdminImportSources(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Raw     string          `json:"raw"`
		Payload json.RawMessage `json:"payload"`
		Mode    string          `json:"mode"`
	}
	if err := decodeJSONBody(r, 4*1024*1024, &body); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_BODY", "请求体格式无效")
		return
	}

	var rawBytes []byte
	if strings.TrimSpace(body.Raw) != "" {
		rawBytes = []byte(body.Raw)
	} else if len(body.Payload) > 0 {
		var str string
		if json.Unmarshal(body.Payload, &str) == nil {
			rawBytes = []byte(str)
		} else {
			rawBytes = body.Payload
		}
	}
	if len(rawBytes) == 0 {
		writeError(w, http.StatusBadRequest, "INVALID_BODY", "缺少导入数据")
		return
	}

	incoming, err := store.ParseSourcesPayload(rawBytes)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_SOURCES", err.Error())
		return
	}

	mode := "merge"
	if body.Mode == "append" || body.Mode == "replace" {
		mode = body.Mode
	}

	merged, added, updated := store.MergeSources(s.store.List(), incoming, mode)
	saved, _, err := s.store.SaveAll(merged, nil)
	if err != nil {
		s.logger.Error("save imported sources failed", "error", err)
		writeError(w, http.StatusInternalServerError, "SAVE_FAILED", "保存导入结果失败")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"sources": saved,
		"added":   added,
		"updated": updated,
	})
}

func (s *Server) handleAdminProbeSource(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Source store.VideoSource `json:"source"`
	}
	if err := decodeJSONBody(r, 64*1024, &body); err != nil || body.Source.API == "" {
		writeError(w, http.StatusBadRequest, "INVALID_BODY", "缺少 source 参数")
		return
	}

	probe := s.cms.Probe(r.Context(), body.Source)
	if body.Source.ID != "" {
		_ = s.store.UpdateProbe(body.Source.ID, probe)
	}
	writeJSON(w, http.StatusOK, map[string]any{"probe": probe})
}
