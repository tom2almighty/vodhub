package cms

import (
	"context"
	"net/http"
	"net/http/httptest"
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

func TestFilterShortDramaCategories(t *testing.T) {
	dedicatedByName, cats := FilterShortDramaCategories("旺旺短剧", []CatalogCategory{
		{ID: "1", Name: "综合"},
		{ID: "2", Name: "古装"},
		{ID: "2", Name: "重复"},
	})
	if !dedicatedByName || len(cats) != 2 {
		t.Fatalf("expected dedicated by name with 2 deduped categories, got %v %+v", dedicatedByName, cats)
	}

	dedicatedByRatio, cats := FilterShortDramaCategories("综合采集", []CatalogCategory{
		{ID: "1", Name: "女频恋爱"},
		{ID: "2", Name: "反转爽剧"},
		{ID: "3", Name: "古装仙侠"},
		{ID: "4", Name: "电影"},
	})
	if !dedicatedByRatio || len(cats) != 4 {
		t.Fatalf("expected dedicated by majority hints, got %v %+v", dedicatedByRatio, cats)
	}

	generalFlag, cats := FilterShortDramaCategories("量子资源", []CatalogCategory{
		{ID: "1", Name: "动作片"},
		{ID: "2", Name: "国产剧"},
		{ID: "3", Name: "爽文短剧"},
		{ID: "4", Name: "综艺"},
	})
	if generalFlag || len(cats) != 1 || cats[0].ID != "3" {
		t.Fatalf("expected general source matching only 短剧 category, got %v %+v", generalFlag, cats)
	}

	noneFlag, cats := FilterShortDramaCategories("电影站", []CatalogCategory{
		{ID: "1", Name: "动作片"},
		{ID: "2", Name: "喜剧片"},
	})
	if noneFlag || len(cats) != 0 {
		t.Fatalf("expected non-short-drama source to return empty, got %v %+v", noneFlag, cats)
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
		_, _ = w.Write([]byte(`{"class":[{"type_id":"10","type_name":"反转爽剧"},{"type_id":"11","type_name":"女频恋爱"}]}`))
	}))
	defer dedicatedSrv.Close()

	client := NewClient(4, 5*time.Second, "")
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

	// Second discovery hits 12h cache for generalSrv.
	_ = client.DiscoverShortDramaSources(context.Background(), sources)
	if listHits.Load() != 1 {
		t.Fatalf("expected category list cached (1 hit), got %d", listHits.Load())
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
