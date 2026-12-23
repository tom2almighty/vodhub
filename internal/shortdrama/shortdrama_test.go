package shortdrama

import (
	"context"
	"encoding/json"
	"errors"
	"html"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestNormalizeCoverURL(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "fqnovelpic heic rewritten",
			in:   "https://p6-novel.fqnovelpic.com/novel-pic/abc123~tplv-noop.heic",
			want: "https://p3-novel.byteimg.com/novel-pic/abc123~tplv-shrink:640:0.image",
		},
		{
			name: "signed reading-sign rewritten",
			in:   "https://p3-reading-sign.fqnovelpic.com/novel-pic/xyz789~tplv-resize:300:0.image?rk3s=1",
			want: "https://p3-novel.byteimg.com/novel-pic/xyz789~tplv-shrink:640:0.image",
		},
		{
			name: "normal byteimg preserved",
			in:   "https://p3-novel.byteimg.com/novel-pic/keep.jpg",
			want: "https://p3-novel.byteimg.com/novel-pic/keep.jpg",
		},
		{
			name: "protocol-relative upgraded",
			in:   "//p3-novel.byteimg.com/novel-pic/rel.jpg",
			want: "https://p3-novel.byteimg.com/novel-pic/rel.jpg",
		},
		{
			name: "unknown host heic dropped",
			in:   "https://other.example/img.heic",
			want: "",
		},
		{
			name: "invalid scheme dropped",
			in:   "javascript:alert(1)",
			want: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := normalizeCoverURL(tc.in); got != tc.want {
				t.Fatalf("normalizeCoverURL(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestParseCategoryHTML(t *testing.T) {
	fixture := `<!doctype html><html><body><script>
window._ROUTER_DATA = {
  "loaderData": {
    "category_real-drama/page": {
      "isSuccess": true,
      "categoryRoute": { "contentType": "real-drama" },
      "recommendList": [
        {
          "series_id": "12345678",
          "series_name": "测试短剧 {第一季}",
          "series_cover": "https://p6-novel.fqnovelpic.com/novel-pic/cover1~tplv-noop.heic",
          "episode_cnt": 80,
          "episode_right_text": "全80集",
          "tags": ["都市", "逆袭", "甜宠", "豪门", "多余"]
        },
        {
          "series_id": "12345678",
          "series_name": "重复条目",
          "series_cover": "https://p3-novel.byteimg.com/dup.jpg"
        },
        {
          "series_id": "99",
          "series_name": "ID过短应过滤"
        }
      ],
      "selectorList": [
        {
          "items": [
            { "selector_item_id": "urban", "show_name": "都市" },
            { "selector_item_id": "INVALID!", "show_name": "非法" },
            { "selector_item_id": "ancient", "show_name": "古装" }
          ]
        }
      ],
      "pagination": { "pageNum": 1, "total": 120, "totalPages": 6 }
    }
  }
};
</script></body></html>`

	res, err := parseCategoryHTML(fixture, "real-drama", "", 1)
	if err != nil {
		t.Fatalf("parseCategoryHTML failed: %v", err)
	}
	if len(res.Items) != 1 {
		t.Fatalf("expected 1 deduplicated item, got %d: %+v", len(res.Items), res.Items)
	}
	it := res.Items[0]
	if it.ID != "12345678" || it.Title != "测试短剧 {第一季}" || it.EpisodeCount != 80 || it.EpisodeText != "全80集" {
		t.Fatalf("unexpected item: %+v", it)
	}
	if it.Poster != "https://p3-novel.byteimg.com/novel-pic/cover1~tplv-shrink:640:0.image" {
		t.Fatalf("expected HEIC cover rewrite, got %q", it.Poster)
	}
	if len(it.Tags) != 4 {
		t.Fatalf("expected tags capped at 4, got %+v", it.Tags)
	}
	if len(res.Genres) != 2 || res.Genres[0].Slug != "urban" || res.Genres[1].Slug != "ancient" {
		t.Fatalf("unexpected genres: %+v", res.Genres)
	}
	if res.Page != 1 || res.Total != 120 || res.TotalPages != 6 {
		t.Fatalf("unexpected pagination: page=%d total=%d totalPages=%d", res.Page, res.Total, res.TotalPages)
	}
}

func TestParseRankingHTMLMergeLoaderData(t *testing.T) {
	inner, _ := json.Marshal(map[string]any{
		"isSuccess": true,
		"rankList": []map[string]any{
			{
				"seriesId":           "70000123",
				"title":              "榜首短剧",
				"rank":               1,
				"heatText":           "8739万热度",
				"cover":              "https://p3-novel.byteimg.com/novel-pic/rank1.jpg",
				"episodeVids":        []string{"a", "b", "c"},
				"episode_right_text": "全3集",
				"tags":               []string{"爽剧", "反转"},
			},
		},
		"pagination": map[string]any{"pageNum": 2, "totalPages": 5},
	})
	args, _ := json.Marshal([]any{
		"rank_hot-drama/page",
		[]map[string]any{
			{
				"key":              "content",
				"routerDataFnName": "p",
				"routerDataFnArgs": []string{string(inner)},
			},
		},
	})
	rawHTML := `<script data-fn-name="mergeLoaderData" data-fn-args="` + html.EscapeString(string(args)) + `"></script>`

	res, err := parseRankingHTML(rawHTML, "hot-drama", 2)
	if err != nil {
		t.Fatalf("parseRankingHTML failed: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].Rank != 1 || res.Items[0].Heat != "8739万热度" || res.Items[0].EpisodeCount != 3 {
		t.Fatalf("unexpected ranking item: %+v", res.Items)
	}
	if res.Page != 2 || res.TotalPages != 5 {
		t.Fatalf("unexpected pagination: page=%d totalPages=%d", res.Page, res.TotalPages)
	}
}

func TestParseRankingHTMLArticleFallback(t *testing.T) {
	rawHTML := `
	<article>
		<span>3</span>
		<img src="https://p3-novel.byteimg.com/novel-pic/art3.jpg" />
		<a href="/detail?series_id=88888888">
			<h2 id="rank-title-88888888">回退短剧标题</h2>
		</a>
		<p>3210万热度</p>
		<p class="pc-categories-abc"><span>重生</span><span>都市</span></p>
	</article>
	<nav aria-label="榜单分页">
		<a href="/rank/hot-real-drama?page=1">1</a>
		<a href="/rank/hot-real-drama?page=4">4</a>
	</nav>`

	res, err := parseRankingHTML(rawHTML, "hot-real-drama", 1)
	if err != nil {
		t.Fatalf("fallback parseRankingHTML failed: %v", err)
	}
	if len(res.Items) != 1 {
		t.Fatalf("expected 1 fallback item, got %d", len(res.Items))
	}
	it := res.Items[0]
	if it.ID != "88888888" || it.Rank != 3 || it.Title != "回退短剧标题" || it.Heat != "3210万热度" {
		t.Fatalf("unexpected fallback item: %+v", it)
	}
	if len(it.Tags) != 2 || it.Tags[0] != "重生" {
		t.Fatalf("unexpected fallback tags: %+v", it.Tags)
	}
	if res.TotalPages != 4 {
		t.Fatalf("expected totalPages=4 from nav, got %d", res.TotalPages)
	}
}

func TestServiceBrowseCacheValidationAndProxyFallback(t *testing.T) {
	var proxyHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyHits.Add(1)
		inner := `{"isSuccess":true,"rankList":[{"seriesId":"99999999","title":"缓存测试","rank":1,"heatText":"500万热度","cover":"https://p3-novel.byteimg.com/c.jpg","episodeVids":["1"],"tags":["都市"]}],"pagination":{"pageNum":1,"totalPages":2}}`
		args, _ := json.Marshal([]any{
			"rank_hot-drama/page",
			[]map[string]any{
				{"key": "content", "routerDataFnName": "p", "routerDataFnArgs": []string{inner}},
			},
		})
		_, _ = w.Write([]byte(`<script data-fn-name="mergeLoaderData" data-fn-args="` + html.EscapeString(string(args)) + `"></script>`))
	}))
	defer srv.Close()

	badDirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer badDirect.Close()

	// Use a direct client that fails (transport returning error) and a proxy client hitting srv.
	failingClient := &http.Client{Transport: roundTripFunc(func(_ *http.Request) (*http.Response, error) {
		return nil, errors.New("network unreachable")
	})}
	svc := NewService(failingClient, srv.Client())
	svc.baseURL = srv.URL

	if _, err := svc.Browse(context.Background(), "unknown", "", 1); !errors.Is(err, ErrInvalidChannel) {
		t.Fatalf("expected ErrInvalidChannel, got %v", err)
	}
	if _, err := svc.Browse(context.Background(), "real-drama", "../bad", 1); !errors.Is(err, ErrInvalidGenre) {
		t.Fatalf("expected ErrInvalidGenre, got %v", err)
	}

	res1, err := svc.Browse(context.Background(), "hot-drama", "", 1)
	if err != nil {
		t.Fatalf("Browse failed: %v", err)
	}
	if len(res1.Items) != 1 || res1.Items[0].Title != "缓存测试" {
		t.Fatalf("unexpected browse result: %+v", res1)
	}

	res2, err := svc.Browse(context.Background(), "hot-drama", "", 1)
	if err != nil || len(res2.Items) != 1 {
		t.Fatalf("second Browse failed: %v", err)
	}
	if proxyHits.Load() != 1 {
		t.Fatalf("expected cached response (1 hit), got %d hits", proxyHits.Load())
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}
