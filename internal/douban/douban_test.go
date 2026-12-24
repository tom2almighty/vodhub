package douban

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"vodhub/internal/store"
)

func TestFetchPlaylistCollection(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rexxar/api/v2/subject_collection/movie_top250/items" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{
			"total": 250,
			"subject_collection_items": [
				{
					"id": "1292052",
					"title": "肖申克的救赎",
					"type": "movie",
					"rank": 1,
					"card_subtitle": "1994 / 美国 / 剧情",
					"pic": {"normal": "https://img3.doubanio.com/a.jpg", "large": "https://img3.doubanio.com/a_l.jpg"},
					"rating": {"value": 9.7}
				}
			]
		}`))
	}))
	defer srv.Close()

	svc := NewService(srv.Client())
	svc.baseURL = srv.URL

	res, err := svc.FetchPlaylist(context.Background(), store.PlaylistConfig{
		ID:         "movie_top250",
		SourceType: "collection",
		TargetID:   "movie_top250",
	}, PlaylistQuery{Start: 0, Limit: 18})
	if err != nil {
		t.Fatalf("FetchPlaylist failed: %v", err)
	}
	if res.Total != 250 || len(res.Items) != 1 || !res.HasMore || res.NextStart != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}
	it := res.Items[0]
	if it.ID != "1292052" || it.Rank != 1 || it.Year != "1994" || it.Rating != "9.7" || it.MediaType != "movie" || it.Poster != "https://img3.doubanio.com/a.jpg" {
		t.Fatalf("unexpected item: %+v", it)
	}
}

func TestFetchPlaylistCelebrityCatalogFilterSortAndPaging(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rexxar/api/v2/celebrity/1054524/works" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if r.URL.Query().Get("sort") != "vote" {
			t.Fatalf("expected catalog loader to always fetch sort=vote, got %s", r.URL.Query().Get("sort"))
		}
		if r.URL.Query().Get("start") == "0" {
			_, _ = w.Write([]byte(`{
				"total": 4,
				"works": [
					{
						"roles": ["导演"],
						"work": {
							"id": "100",
							"title": "较低分新片",
							"type": "movie",
							"year": "2023",
							"pubdate": ["2023-07-21(美国)"],
							"is_released": true,
							"rating": {"value": 7.6}
						}
					},
					{
						"roles": ["导演", "编剧 - 故事"],
						"work": {
							"id": "1889243",
							"title": "星际穿越",
							"type": "movie",
							"year": "2014",
							"pubdate": ["2014-11-12(中国大陆)"],
							"is_released": true,
							"cover_url": "https://img3.doubanio.com/interstellar.jpg",
							"rating": {"value": 9.4}
						}
					}
				]
			}`))
			return
		}
		_, _ = w.Write([]byte(`{
			"total": 4,
			"works": [
				{
					"roles": ["演员 (饰 主角)"],
					"work": {
						"id": "999",
						"title": "出演剧集",
						"type": "tv",
						"year": "2025",
						"release_date": "2025-02-01",
						"is_released": true,
						"rating": {"value": 8.9}
					}
				},
				{
					"roles": ["导演"],
					"work": {
						"id": "888",
						"title": "未上映新片",
						"type": "movie",
						"year": "2028",
						"is_released": false
					}
				}
			]
		}`))
	}))
	defer srv.Close()

	svc := NewService(srv.Client())
	svc.baseURL = srv.URL

	pl := store.PlaylistConfig{
		ID:         "dir_nolan",
		SourceType: "celebrity",
		TargetID:   "1054524",
		RoleFilter: "导演",
	}

	// Default uses pl.RoleFilter ("导演"), global rating sort across multiple upstream pages.
	resRating, err := svc.FetchPlaylist(context.Background(), pl, PlaylistQuery{SortBy: "rating", Start: 0, Limit: 1})
	if err != nil {
		t.Fatalf("FetchPlaylist rating failed: %v", err)
	}
	if resRating.Total != 2 || len(resRating.Items) != 1 || resRating.Items[0].ID != "1889243" || !resRating.HasMore || resRating.NextStart != 1 {
		t.Fatalf("unexpected rating result: %+v", resRating)
	}
	if resRating.ActiveRole != "导演" || !slices.Contains(resRating.AvailableRoles, "演员") || !slices.Contains(resRating.AvailableMediaTypes, "tv") {
		t.Fatalf("unexpected filter metadata: %+v", resRating)
	}

	// Explicit role=all overrides default RoleFilter; sort=time uses full release date descending.
	resAllTime, err := svc.FetchPlaylist(context.Background(), pl, PlaylistQuery{SortBy: "time", Role: "all", RoleExplicit: true, Start: 0, Limit: 10})
	if err != nil {
		t.Fatalf("FetchPlaylist all/time failed: %v", err)
	}
	if resAllTime.Total != 3 || resAllTime.ActiveRole != "" || resAllTime.Items[0].ID != "999" || resAllTime.Items[1].ID != "100" || resAllTime.Items[2].ID != "1889243" {
		t.Fatalf("unexpected all/time result: %+v", resAllTime)
	}

	// Role filter "演员" matches "演员 (饰 主角)", mediaType=tv filters cleanly.
	resActorTV, err := svc.FetchPlaylist(context.Background(), pl, PlaylistQuery{SortBy: "vote", Role: "演员", RoleExplicit: true, MediaType: "tv", Start: 0, Limit: 10})
	if err != nil {
		t.Fatalf("FetchPlaylist actor/tv failed: %v", err)
	}
	if resActorTV.Total != 1 || resActorTV.Items[0].ID != "999" || resActorTV.ActiveMediaType != "tv" {
		t.Fatalf("unexpected actor/tv result: %+v", resActorTV)
	}
}

func TestResolvePersonage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rexxar/api/v2/personage/27260291":
			_, _ = w.Write([]byte(`{"id":"27260291","celebrity_id":"1054524","title":"克里斯托弗·诺兰","avatar":"https://img.doubanio.com/nolan.jpg"}`))
		case "/rexxar/api/v2/personage/12345678":
			_, _ = w.Write([]byte(`{"id":"12345678","celebrity_id":"","title":"纯作家"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewService(srv.Client())
	svc.baseURL = srv.URL

	info, err := svc.ResolvePersonage(context.Background(), "27260291")
	if err != nil {
		t.Fatalf("ResolvePersonage failed: %v", err)
	}
	if info.PersonageID != "27260291" || info.CelebrityID != "1054524" || info.Name != "克里斯托弗·诺兰" {
		t.Fatalf("unexpected personage info: %+v", info)
	}

	if _, err := svc.ResolvePersonage(context.Background(), "12345678"); !errors.Is(err, ErrNoCelebrityProfile) {
		t.Fatalf("expected ErrNoCelebrityProfile, got %v", err)
	}
}

func TestResolvePlaylistMetaAndUnifiedSearch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rexxar/api/v2/subject_collection/movie_top250/items":
			_, _ = w.Write([]byte(`{"total":250,"subject_collection":{"cover_url":"https://img.doubanio.com/top250.jpg"},"subject_collection_items":[]}`))
		case "/rexxar/api/v2/celebrity/1054524":
			_, _ = w.Write([]byte(`{"cover":{"large":{"url":"https://img.doubanio.com/nolan.jpg"}}}`))
		case "/j/subject_suggest":
			_, _ = w.Write([]byte(`[
				{"id":"1054524","title":"克里斯托弗·诺兰","sub_title":"Christopher Nolan","img":"https://img.doubanio.com/cel.jpg","type":"celebrity"},
				{"id":"1889243","title":"星际穿越","type":"movie"}
			]`))
		case "/rexxar/api/v2/search/weixin":
			_, _ = w.Write([]byte(`{
				"items": [
					{
						"layout": "doulist_cards",
						"target": {
							"doulists": [
								{"id":"ECVEEBZ4I","title":"诺兰主要导演电影","card_subtitle":"36516人关注","cover_url":"https://img.doubanio.com/c1.jpg","target_type":"collection","uri":"douban://douban.com/subject_collection/ECVEEBZ4I?category=movie"},
								{"id":"BOOK1","title":"诺兰图书","target_type":"collection","uri":"douban://douban.com/subject_collection/BOOK1?category=book"},
								{"id":"GAME1","title":"诺兰游戏","target_type":"collection","uri":"douban://douban.com/subject_collection/GAME1?category=common"}
							]
						}
					}
				]
			}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewService(srv.Client())
	svc.baseURL = srv.URL
	svc.movieBaseURL = srv.URL

	summaries := svc.ResolvePlaylistsMeta(context.Background(), []store.PlaylistConfig{
		{ID: "top250", Name: "Top 250", SourceType: "collection", TargetID: "movie_top250"},
		{ID: "nolan", Name: "诺兰", SourceType: "celebrity", TargetID: "1054524"},
	})
	if summaries[0].ResolvedCover != "https://img.doubanio.com/top250.jpg" || summaries[0].Total != 250 {
		t.Fatalf("unexpected collection summary: %+v", summaries[0])
	}
	if summaries[1].ResolvedCover != "https://img.doubanio.com/nolan.jpg" {
		t.Fatalf("unexpected celebrity summary: %+v", summaries[1])
	}

	hits, err := svc.SearchPlaylists(context.Background(), "诺兰")
	if err != nil {
		t.Fatalf("SearchPlaylists failed: %v", err)
	}
	if len(hits) != 2 {
		t.Fatalf("expected celebrity + movie collection hits, got %+v", hits)
	}
	if hits[0].SourceType != "celebrity" || hits[0].TargetID != "1054524" {
		t.Fatalf("expected celebrity hit first, got %+v", hits[0])
	}
	if hits[1].SourceType != "collection" || hits[1].TargetID != "ECVEEBZ4I" {
		t.Fatalf("expected movie collection hit second, got %+v", hits[1])
	}
}
