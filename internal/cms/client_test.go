package cms

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"vodhub/internal/store"
)

func TestParsePlayURLPrefersM3U8(t *testing.T) {
	raw := "第1集$https://a.example/1.html#第2集$https://a.example/2.html$$$第1集$https://b.example/1.m3u8#第2集$https://b.example/2.m3u8"
	urls, names := ParsePlayURL(raw, "web$$$bfm3u8")
	if len(urls) != 2 || urls[0] != "https://b.example/1.m3u8" || names[1] != "第2集" {
		t.Fatalf("unexpected parse result: urls=%v names=%v", urls, names)
	}
}

func TestParseDirectPlayLinesFiltersIframePages(t *testing.T) {
	raw := strings.Join([]string{
		"第1集$https://share.example/share/abc123",
		"第1集$https://mp4.example/v/ep1.mp4#第2集$https://mp4.example/v/ep2.mp4",
		"第1集$https://player.example/index.html?url=https://x.example/1.m3u8",
		"第1集$https://hls.example/1/index.m3u8",
	}, "$$$")
	from := "iframe$$$directmp4$$$wrapped$$$lzm3u8"

	lines := ParseDirectPlayLines(raw, from)
	if len(lines) != 2 {
		t.Fatalf("expected 2 direct lines, got %d: %+v", len(lines), lines)
	}
	if lines[0].PlayFrom != "lzm3u8" || lines[0].StreamType != "hls" {
		t.Fatalf("expected HLS first, got %+v", lines[0])
	}
	if lines[1].PlayFrom != "directmp4" || lines[1].StreamType != "mp4" || len(lines[1].Episodes) != 2 {
		t.Fatalf("expected MP4 second, got %+v", lines[1])
	}

	if onlyShare := ParsePlayURLString("第1集$https://cdn.example/share/xyz", "liangzi"); onlyShare != 0 {
		t.Fatalf("expected share page rejected, got %d episodes", onlyShare)
	}
}

func ParsePlayURLString(raw, from string) int {
	urls, _ := ParsePlayURL(raw, from)
	return len(urls)
}

func TestApplySettingsUpdatesProxyAndConcurrency(t *testing.T) {
	c := NewClient(2, 5*defaultSourceTimeout, "")
	if c.HasUpstreamProxy() {
		t.Fatal("expected proxy disabled initially")
	}
	c.ApplySettings(8, 3*defaultSourceTimeout, "http://127.0.0.1:7890")
	if !c.HasUpstreamProxy() || c.getConcurrency() != 8 {
		t.Fatalf("expected proxy enabled and concurrency=8, got proxy=%v conc=%d", c.HasUpstreamProxy(), c.getConcurrency())
	}
	c.ApplySettings(4, 2*defaultSourceTimeout, "")
	if c.HasUpstreamProxy() || c.getConcurrency() != 4 {
		t.Fatalf("expected proxy disabled and concurrency=4, got proxy=%v conc=%d", c.HasUpstreamProxy(), c.getConcurrency())
	}
}

func TestRelevanceScoringAndFiltering(t *testing.T) {
	items := []SearchResult{
		{ID: "1", Title: "无关电影"},
		{ID: "2", Title: "庆余年 第二季"},
		{ID: "3", Title: "庆余年"},
		{ID: "4", Title: "张若昀合集", Actors: "张若昀,李沁"},
	}
	filtered := SortByRelevance(FilterRelevant(items, "庆余年"), "庆余年")
	if len(filtered) != 2 {
		t.Fatalf("expected 2 relevant items, got %d: %+v", len(filtered), filtered)
	}
	if filtered[0].ID != "3" || filtered[1].ID != "2" {
		t.Fatalf("expected exact match first, got order %s, %s", filtered[0].ID, filtered[1].ID)
	}
}

func TestSortByRelevanceAndPriority(t *testing.T) {
	sources := []store.VideoSource{
		{ID: "first", Weight: 0},
		{ID: "second", Weight: 0},
		{ID: "boosted", Weight: 10},
		{ID: "demoted", Weight: -5},
	}
	items := []SearchResult{
		{ID: "d", Title: "庆余年", Source: "demoted"},
		{ID: "s", Title: "庆余年", Source: "second"},
		{ID: "f", Title: "庆余年", Source: "first"},
		{ID: "b", Title: "庆余年", Source: "boosted"},
		{ID: "p", Title: "庆余年 第二季", Source: "boosted"},
	}
	sorted := SortByRelevanceAndPriority(items, "庆余年", sources)
	want := []string{"b", "f", "s", "d", "p"}
	for i, id := range want {
		if sorted[i].ID != id {
			t.Fatalf("pos %d: want %s, got %s (full: %+v)", i, id, sorted[i].ID, sorted)
		}
	}
}

func TestBuildSearchURL(t *testing.T) {
	u1 := BuildSearchURL("https://example.com/api.php/provide/vod", "庆余年", 1)
	if u1 != "https://example.com/api.php/provide/vod?ac=videolist&wd=%E5%BA%86%E4%BD%99%E5%B9%B4" {
		t.Fatalf("unexpected url: %s", u1)
	}
	u2 := BuildSearchURL("https://jyzyapi.com/provide/vod/from/jinyingyun/at/json", "test", 2)
	if u2 != "https://jyzyapi.com/provide/vod/from/jinyingyun/at/json?ac=videolist&wd=test&pg=2" {
		t.Fatalf("unexpected custom path url: %s", u2)
	}
}

func TestGetDetailUsesAPI(t *testing.T) {
	var gotPath, gotAc, gotIDs string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAc = r.URL.Query().Get("ac")
		gotIDs = r.URL.Query().Get("ids")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"list":[{"vod_id":"42","vod_name":"庆余年","vod_play_from":"m3u8","vod_play_url":"第1集$https://cdn.example/1.m3u8"}]}`))
	}))
	defer srv.Close()

	client := NewClient(2, 5*defaultSourceTimeout, "")
	src := store.VideoSource{
		ID:      "demo",
		Name:    "示例源",
		API:     srv.URL + "/api.php/provide/vod",
		Enabled: true,
	}
	detail, err := client.GetDetail(context.Background(), src, "42")
	if err != nil {
		t.Fatalf("GetDetail failed: %v", err)
	}
	if detail == nil || detail.ID != "42" || len(detail.Episodes) != 1 {
		t.Fatalf("unexpected detail: %+v", detail)
	}
	if gotPath != "/api.php/provide/vod" || gotAc != "videolist" || gotIDs != "42" {
		t.Fatalf("unexpected request: path=%q ac=%q ids=%q", gotPath, gotAc, gotIDs)
	}
}

func TestGetDetailUsesDetailWithAPIFallback(t *testing.T) {
	t.Run("prefers custom detail endpoint", func(t *testing.T) {
		apiHits := 0
		detailHits := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path == "/detail/api.php/provide/vod" {
				detailHits++
				_, _ = w.Write([]byte(`{"list":[{"vod_id":"9","vod_name":"自定义详情","vod_play_from":"m3u8","vod_play_url":"第1集$https://cdn.example/9.m3u8"}]}`))
				return
			}
			apiHits++
			_, _ = w.Write([]byte(`{"list":[]}`))
		}))
		defer srv.Close()

		client := NewClient(2, 5*defaultSourceTimeout, "")
		src := store.VideoSource{
			ID:      "custom",
			Name:    "自定义源",
			API:     srv.URL + "/api.php/provide/vod",
			Detail:  srv.URL + "/detail/api.php/provide/vod",
			Enabled: true,
		}
		detail, err := client.GetDetail(context.Background(), src, "9")
		if err != nil {
			t.Fatalf("GetDetail failed: %v", err)
		}
		if detail == nil || detail.Title != "自定义详情" || detailHits != 1 || apiHits != 0 {
			t.Fatalf("expected custom detail hit without api fallback: detail=%+v detailHits=%d apiHits=%d", detail, detailHits, apiHits)
		}
	})

	t.Run("falls back to API when detail returns HTML homepage", func(t *testing.T) {
		apiHits := 0
		detailHits := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/homepage/") {
				detailHits++
				w.Header().Set("Content-Type", "text/html")
				_, _ = w.Write([]byte(`<html><body>homepage</body></html>`))
				return
			}
			apiHits++
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"list":[{"vod_id":"7","vod_name":"回退成功","vod_play_from":"m3u8","vod_play_url":"第1集$https://cdn.example/7.m3u8"}]}`))
		}))
		defer srv.Close()

		client := NewClient(2, 5*defaultSourceTimeout, "")
		src := store.VideoSource{
			ID:      "fallback",
			Name:    "回退源",
			API:     srv.URL + "/api.php/provide/vod",
			Detail:  srv.URL + "/homepage",
			Enabled: true,
		}
		detail, err := client.GetDetail(context.Background(), src, "7")
		if err != nil {
			t.Fatalf("GetDetail fallback failed: %v", err)
		}
		if detail == nil || detail.Title != "回退成功" || detailHits == 0 || apiHits != 1 {
			t.Fatalf("expected API fallback: detail=%+v detailHits=%d apiHits=%d", detail, detailHits, apiHits)
		}
	})
}
