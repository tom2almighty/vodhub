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

func TestFilterCatalogCategoriesAllKinds(t *testing.T) {
	all := []CatalogCategory{
		{ID: "1", Name: "电影片"},
		{ID: "11", PID: "1", Name: "欧美"},
		{ID: "12", PID: "1", Name: "动画电影"},
		{ID: "13", PID: "1", Name: "伦理片"},
		{ID: "2", Name: "连续剧"},
		{ID: "21", PID: "2", Name: "国产剧"},
		{ID: "22", PID: "2", Name: "爽文短剧"},
		{ID: "3", Name: "综艺"},
		{ID: "31", PID: "3", Name: "大陆综艺"},
		{ID: "4", Name: "动漫"},
		{ID: "41", PID: "4", Name: "日漫"},
		{ID: "5", Name: "纪录片"},
		{ID: "6", Name: "体育赛事"},
		{ID: "7", Name: "福利视频"},
	}

	// Movie: empty parent 1 (电影片) pruned; includes 欧美 (via PID) and 动画电影, excludes 伦理片.
	_, movieCats := FilterCatalogCategories("movie", "综合站", all)
	if len(movieCats) != 2 || movieCats[0].ID != "11" || movieCats[1].ID != "12" {
		t.Fatalf("unexpected movie categories: %+v", movieCats)
	}

	// TV: empty parents 2 (连续剧) and 4 (动漫) pruned; keeps leaf 5 (纪录片), 21 (国产剧), 41 (日漫); excludes 爽文短剧 and 动画电影.
	_, tvCats := FilterCatalogCategories("tv", "综合站", all)
	wantTV := []string{"21", "41", "5"}
	if len(tvCats) != len(wantTV) {
		t.Fatalf("unexpected tv categories count: %+v", tvCats)
	}
	for i, id := range wantTV {
		if tvCats[i].ID != id {
			t.Fatalf("tvCats[%d]: want %s, got %s (%+v)", i, id, tvCats[i].ID, tvCats)
		}
	}

	// Show: empty parent 3 (综艺) pruned; keeps 大陆综艺.
	_, showCats := FilterCatalogCategories("show", "综合站", all)
	if len(showCats) != 1 || showCats[0].ID != "31" {
		t.Fatalf("unexpected show categories: %+v", showCats)
	}

	// Short: only 爽文短剧 (not leaked into tv).
	_, shortCats := FilterCatalogCategories("short", "综合站", all)
	if len(shortCats) != 1 || shortCats[0].ID != "22" {
		t.Fatalf("unexpected short categories: %+v", shortCats)
	}

	// All: returns non-empty groups with pruned parent shells.
	_, allGroups := FilterCatalogGroups("all", "综合站", all)
	if len(allGroups) != 5 {
		t.Fatalf("expected 5 groups for kind=all, got %+v", allGroups)
	}
	if allGroups[0].ID != "1" || len(allGroups[0].Categories) != 2 {
		t.Fatalf("unexpected movie group: %+v", allGroups[0])
	}
	if allGroups[1].ID != "2" || len(allGroups[1].Categories) != 2 {
		t.Fatalf("unexpected tv group: %+v", allGroups[1])
	}

	// Dedicated short-drama source must not leak into movie/tv/show.
	dedAll := []CatalogCategory{
		{ID: "1", Name: "现代都市"},
		{ID: "2", Name: "古装仙侠"},
		{ID: "3", Name: "反转爽剧"},
	}
	if _, mc := FilterCatalogCategories("movie", "旺旺短剧", dedAll); len(mc) != 0 {
		t.Fatalf("dedicated short source leaked into movie: %+v", mc)
	}
	if isDed, sc := FilterCatalogCategories("short", "旺旺短剧", dedAll); !isDed || len(sc) != 3 {
		t.Fatalf("expected dedicated short source intact, got %v %+v", isDed, sc)
	}
}

func TestBuildCatalogGroupsRealWorldSources(t *testing.T) {
	// dyttcj.com style: has type_pid, 36:短剧 under 2:连续剧, 1:电影片 shell pruned.
	dytt := []CatalogCategory{
		{ID: "1", Name: "电影片"},
		{ID: "2", Name: "连续剧"},
		{ID: "3", Name: "综艺片"},
		{ID: "4", Name: "动漫片"},
		{ID: "6", PID: "1", Name: "动作片"},
		{ID: "7", PID: "1", Name: "喜剧片"},
		{ID: "20", PID: "1", Name: "记录片"},
		{ID: "34", PID: "1", Name: "伦理片"},
		{ID: "13", PID: "2", Name: "国产剧"},
		{ID: "36", PID: "2", Name: "短剧"},
		{ID: "25", PID: "3", Name: "大陆综艺"},
		{ID: "29", PID: "4", Name: "国产动漫"},
	}
	isDed, dyttGroups := BuildCatalogGroups("电影天堂", dytt)
	if isDed {
		t.Fatal("expected dytt to be non-dedicated")
	}
	if len(dyttGroups) != 4 {
		t.Fatalf("expected 4 groups for dytt, got %+v", dyttGroups)
	}
	for _, cat := range dyttGroups[0].Categories {
		if cat.ID == "1" || cat.ID == "34" {
			t.Fatalf("unexpected pruned/noise cat in dytt movie group: %+v", dyttGroups[0].Categories)
		}
	}
	if len(dyttGroups[0].Categories) != 3 {
		t.Fatalf("expected 3 movie leaves (动作片/喜剧片/记录片), got %+v", dyttGroups[0].Categories)
	}
	_, dyttShort := FilterCatalogCategories("short", "电影天堂", dytt)
	if len(dyttShort) != 1 || dyttShort[0].ID != "36" {
		t.Fatalf("expected dytt short to contain only 36:短剧, got %+v", dyttShort)
	}

	// iqiyizyapi.com style: has type_pid, leaf 43:AI漫剧, 体育/足球 & 里番 filtered.
	iqiyi := []CatalogCategory{
		{ID: "7", Name: "电影"},
		{ID: "10", PID: "7", Name: "动作片"},
		{ID: "11", PID: "7", Name: "喜剧片"},
		{ID: "8", Name: "连续剧"},
		{ID: "26", PID: "8", Name: "国产剧"},
		{ID: "38", PID: "8", Name: "短剧"},
		{ID: "39", Name: "伦理片"},
		{ID: "40", Name: "动漫"},
		{ID: "1", PID: "40", Name: "国产动漫"},
		{ID: "6", PID: "40", Name: "里番动漫"},
		{ID: "41", Name: "体育"},
		{ID: "42", PID: "41", Name: "足球"},
		{ID: "43", Name: "AI漫剧"},
	}
	_, iqiyiGroups := BuildCatalogGroups("爱奇艺资源", iqiyi)
	if len(iqiyiGroups) != 4 {
		t.Fatalf("expected 4 groups (电影/连续剧/动漫/AI漫剧) for iqiyi, got %+v", iqiyiGroups)
	}
	if iqiyiGroups[3].ID != "43" || len(iqiyiGroups[3].Categories) != 1 || iqiyiGroups[3].Categories[0].ID != "43" {
		t.Fatalf("expected leaf 43:AI漫剧 preserved, got %+v", iqiyiGroups[3])
	}
	if len(iqiyiGroups[2].Categories) != 1 || iqiyiGroups[2].Categories[0].ID != "1" {
		t.Fatalf("expected 里番动漫 filtered out, got %+v", iqiyiGroups[2])
	}
	_, iqiyiShort := FilterCatalogCategories("short", "爱奇艺资源", iqiyi)
	if len(iqiyiShort) != 2 || iqiyiShort[0].ID != "38" || iqiyiShort[1].ID != "43" {
		t.Fatalf("expected iqiyi short to contain 38 and 43, got %+v", iqiyiShort)
	}

	// hongniuzy2.com style: flat without type_pid, empty shells 1:电影 and 30:短剧 pruned,
	// 43..49 and 51 grouped under 短剧, 50:擦边短剧 and sports filtered.
	hongniu := []CatalogCategory{
		{ID: "1", Name: "电影"},
		{ID: "2", Name: "连续剧"},
		{ID: "3", Name: "综艺"},
		{ID: "4", Name: "动漫"},
		{ID: "5", Name: "动作片"},
		{ID: "6", Name: "喜剧片"},
		{ID: "12", Name: "国产剧"},
		{ID: "19", Name: "纪录片"},
		{ID: "20", Name: "动漫电影"},
		{ID: "21", Name: "伦理片"},
		{ID: "29", Name: "体育赛事"},
		{ID: "30", Name: "短剧"},
		{ID: "31", Name: "预告片"},
		{ID: "32", Name: "足球"},
		{ID: "33", Name: "篮球"},
		{ID: "34", Name: "台球"},
		{ID: "35", Name: "其他赛事"},
		{ID: "36", Name: "中国动漫"},
		{ID: "39", Name: "大陆综艺"},
		{ID: "43", Name: "古装仙侠"},
		{ID: "44", Name: "现代都市"},
		{ID: "45", Name: "穿越年代"},
		{ID: "46", Name: "言情总裁"},
		{ID: "47", Name: "重生民国"},
		{ID: "48", Name: "反转爽剧"},
		{ID: "49", Name: "脑洞悬疑"},
		{ID: "50", Name: "擦边短剧"},
		{ID: "51", Name: "AI漫剧"},
	}
	isDedH, hnGroups := BuildCatalogGroups("红牛资源", hongniu)
	if isDedH {
		t.Fatal("expected hongniu to be non-dedicated")
	}
	groupByName := make(map[string]CatalogGroup, len(hnGroups))
	for _, g := range hnGroups {
		groupByName[g.Name] = g
	}
	if _, ok := groupByName["其他"]; ok {
		t.Fatalf("unexpected 其他 group in hongniu: %+v", hnGroups)
	}
	movieG := groupByName["电影"]
	if len(movieG.Categories) != 3 {
		t.Fatalf("expected 3 movie leaves (动作片/喜剧片/动漫电影), got %+v", movieG)
	}
	shortG := groupByName["短剧"]
	if shortG.ID != "30" || len(shortG.Categories) != 8 {
		t.Fatalf("expected short group id=30 with 8 leaves (excluding shell 30 and noise 50), got %+v", shortG)
	}
	for _, cat := range shortG.Categories {
		if cat.ID == "30" || cat.ID == "50" {
			t.Fatalf("unexpected shell/noise in short group: %+v", shortG.Categories)
		}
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

	// Fresh client loading the persisted snapshot must hit 0 network requests.
	reloaded := NewClient(4, 5*time.Second, "")
	reloaded.LoadCatalogCache(cachePath)
	fromDisk := reloaded.DiscoverCatalogSources(context.Background(), sources, "movie", false)
	if len(fromDisk) != 1 || fromDisk[0].ID != "general" || listHits.Load() != 1 {
		t.Fatalf("expected disk cache preload with 0 extra hits, got %+v hits=%d", fromDisk, listHits.Load())
	}

	// forceRefresh must bypass cache and hit upstream again.
	_ = reloaded.DiscoverCatalogSources(context.Background(), sources[:1], "movie", true)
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
