package cms

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"vodhub/internal/store"
)

func TestBuildCatalogURLs(t *testing.T) {
	if got := BuildCatalogListURL("https://example.com/api.php/provide/vod"); got != "https://example.com/api.php/provide/vod?ac=list" {
		t.Fatalf("unexpected list URL: %s", got)
	}
	if got := BuildCatalogListURL("https://jyzyapi.com/provide/vod/from/jinyingyun/at/json"); got != "https://jyzyapi.com/provide/vod/from/jinyingyun/at/json?ac=list" {
		t.Fatalf("unexpected custom list URL: %s", got)
	}
	if got := BuildCatalogPageURL("https://example.com/api.php/provide/vod", "42", 3); got != "https://example.com/api.php/provide/vod?ac=videolist&t=42&pg=3" {
		t.Fatalf("unexpected page URL: %s", got)
	}
	if got := BuildCatalogPageURL("https://example.com/api.php/provide/vod", "", 1); got != "https://example.com/api.php/provide/vod?ac=videolist" {
		t.Fatalf("unexpected root page URL: %s", got)
	}
}

func TestBuildCatalogGroupsDirectSourceCategories(t *testing.T) {
	// Hierarchical source keeps ALL categories including adult/sports without filtering.
	hier := []CatalogCategory{
		{ID: "1", Name: "电影"},
		{ID: "11", PID: "1", Name: "动作片"},
		{ID: "12", PID: "1", Name: "伦理片"},
		{ID: "2", Name: "体育"},
		{ID: "21", PID: "2", Name: "足球"},
		{ID: "3", Name: "AI漫剧"},
	}
	isDed, groups := BuildCatalogGroups("综合站", hier)
	if isDed {
		t.Fatal("expected non-dedicated")
	}
	if len(groups) != 3 {
		t.Fatalf("expected 3 groups, got %+v", groups)
	}
	if len(groups[0].Categories) != 2 || groups[0].Categories[1].ID != "12" {
		t.Fatalf("expected all child categories preserved unfiltered, got %+v", groups[0])
	}
	if groups[1].ID != "2" || len(groups[1].Categories) != 1 || groups[1].Categories[0].ID != "21" {
		t.Fatalf("expected sports group preserved, got %+v", groups[1])
	}
	if groups[2].ID != "3" || len(groups[2].Categories) != 1 || groups[2].Categories[0].ID != "3" {
		t.Fatalf("expected top-level leaf preserved, got %+v", groups[2])
	}

	// Flat source without type_pid is returned verbatim in a single "全部" group.
	flat := []CatalogCategory{
		{ID: "1", Name: "动作片"},
		{ID: "2", Name: "伦理片"},
		{ID: "2", Name: "重复"},
		{ID: "3", Name: "足球"},
		{ID: "4", Name: "爽文短剧"},
	}
	_, flatGroups := BuildCatalogGroups("扁平源", flat)
	if len(flatGroups) != 1 || flatGroups[0].ID != "all" || len(flatGroups[0].Categories) != 4 {
		t.Fatalf("expected single flat group with 4 deduped categories, got %+v", flatGroups)
	}

	// Short-drama fallback matches dedicated source name or short-drama core keywords.
	dedFlag, dedCats := FilterShortDramaCategories("旺旺短剧", []CatalogCategory{
		{ID: "1", Name: "综合"},
		{ID: "2", Name: "古装"},
	})
	if !dedFlag || len(dedCats) != 2 {
		t.Fatalf("expected dedicated short source, got %v %+v", dedFlag, dedCats)
	}
	genFlag, genCats := FilterShortDramaCategories("扁平源", flat)
	if genFlag || len(genCats) != 1 || genCats[0].ID != "4" {
		t.Fatalf("expected only 爽文短剧 matched, got %v %+v", genFlag, genCats)
	}
}

func TestDiscoverAndFetchCatalogPage(t *testing.T) {
	var listHits atomic.Int32
	var pageHits atomic.Int32

	generalSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("ac") == "list" {
			listHits.Add(1)
			_, _ = w.Write([]byte(`{"class":[{"type_id":1,"type_name":"动作片"},{"type_id":2,"type_name":"国产剧"},{"type_id":36,"type_name":"爽文短剧"}]}`))
			return
		}
		pageHits.Add(1)
		_, _ = w.Write([]byte(`{
			"page": "2",
			"pagecount": 5,
			"total": 90,
			"list": [{"vod_id":101,"vod_name":"短剧示例","vod_pic":"https://img.example/1.jpg","vod_remarks":"全60集","vod_play_from":"m3u8","vod_play_url":"第1集$https://cdn.example/1.m3u8"}]
		}`))
	}))
	defer generalSrv.Close()

	dedicatedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"class":[{"type_id":"10","type_name":"反转"},{"type_id":"11","type_name":"女频"}]}`))
	}))
	defer dedicatedSrv.Close()

	cachePath := filepath.Join(t.TempDir(), "catalog-cache.json")
	client := NewClient(4, 5*time.Second, "")
	client.LoadCatalogCache(cachePath)
	sources := []store.VideoSource{
		{ID: "general", Name: "综合源", API: generalSrv.URL + "/api.php/provide/vod", Enabled: true},
		{ID: "dedicated", Name: "旺旺短剧", API: dedicatedSrv.URL + "/api.php/provide/vod", Enabled: true},
	}

	discovered := client.DiscoverShortDramaSources(context.Background(), sources)
	if len(discovered) != 2 {
		t.Fatalf("expected 2 discovered sources, got %+v", discovered)
	}
	if discovered[0].ID != "dedicated" || !discovered[0].IsDedicated {
		t.Fatalf("expected dedicated source first, got %+v", discovered)
	}
	if discovered[1].ID != "general" || discovered[1].IsDedicated || len(discovered[1].Categories) != 1 {
		t.Fatalf("unexpected general source: %+v", discovered[1])
	}

	// Second discovery hits memory cache for generalSrv.
	_ = client.DiscoverShortDramaSources(context.Background(), sources)
	if listHits.Load() != 1 {
		t.Fatalf("expected category list cached (1 hit), got %d", listHits.Load())
	}

	// Fresh client loading the persisted snapshot hits 0 network requests.
	reloaded := NewClient(4, 5*time.Second, "")
	reloaded.LoadCatalogCache(cachePath)
	fromDisk := reloaded.DiscoverCatalogSources(context.Background(), sources, "all", false)
	if len(fromDisk) != 2 || listHits.Load() != 1 {
		t.Fatalf("expected disk cache preload with 0 extra hits, got %+v hits=%d", fromDisk, listHits.Load())
	}

	// forceRefresh must bypass cache and hit upstream again.
	_ = reloaded.DiscoverCatalogSources(context.Background(), sources[:1], "all", true)
	if listHits.Load() != 2 {
		t.Fatalf("expected forceRefresh to bypass cache (2 hits), got %d", listHits.Load())
	}

	page, err := client.FetchCatalogPage(context.Background(), sources[0], "36", 2)
	if err != nil {
		t.Fatalf("FetchCatalogPage failed: %v", err)
	}
	if page.Page != 2 || page.PageCount != 5 || page.Total != 90 || len(page.Items) != 1 || page.Items[0].Remark != "全60集" {
		t.Fatalf("unexpected catalog page: %+v", page)
	}

	_, err = client.FetchCatalogPage(context.Background(), sources[0], "36", 2)
	if err != nil || pageHits.Load() != 1 {
		t.Fatalf("expected catalog page cached (1 hit), got %d err=%v", pageHits.Load(), err)
	}
}
