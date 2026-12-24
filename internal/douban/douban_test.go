package douban

import (
	"context"
	"net/http"
	"net/http/httptest"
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
	}, "", 0, 18)
	if err != nil {
		t.Fatalf("FetchPlaylist failed: %v", err)
	}
	if res.Total != 250 || len(res.Items) != 1 || !res.HasMore || res.NextStart != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}
	it := res.Items[0]
	if it.ID != "1292052" || it.Rank != 1 || it.Year != "1994" || it.Rating != "9.7" || it.Poster != "https://img3.doubanio.com/a.jpg" {
		t.Fatalf("unexpected item: %+v", it)
	}
}

func TestFetchPlaylistCelebritySortAndFilter(t *testing.T) {
	var gotSort string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rexxar/api/v2/celebrity/1054524/works" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		gotSort = r.URL.Query().Get("sort")
		_, _ = w.Write([]byte(`{
			"total": 4,
			"works": [
				{
					"roles": ["导演"],
					"work": {
						"id": "100",
						"title": "较低分",
						"year": "2020",
						"is_released": true,
						"rating": {"value": 7.6}
					}
				},
				{
					"roles": ["导演", "编剧"],
					"work": {
						"id": "1889243",
						"title": "星际穿越",
						"year": "2014",
						"is_released": true,
						"cover_url": "https://img3.doubanio.com/interstellar.jpg",
						"rating": {"value": 9.4}
					}
				},
				{
					"roles": ["制片人"],
					"work": {
						"id": "999",
						"title": "仅监制作品",
						"year": "2020",
						"is_released": true
					}
				},
				{
					"roles": ["导演"],
					"work": {
						"id": "888",
						"title": "未上映新片",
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

	resRating, err := svc.FetchPlaylist(context.Background(), pl, "rating", 0, 18)
	if err != nil {
		t.Fatalf("FetchPlaylist rating failed: %v", err)
	}
	if gotSort != "vote" {
		t.Fatalf("expected rating mode to fetch vote from upstream, got %s", gotSort)
	}
	if len(resRating.Items) != 2 || resRating.Items[0].ID != "1889243" || resRating.HasMore || resRating.NextStart != 4 {
		t.Fatalf("unexpected rating sorted result: %+v", resRating)
	}

	if _, err := svc.FetchPlaylist(context.Background(), pl, "time", 0, 18); err != nil {
		t.Fatalf("FetchPlaylist time failed: %v", err)
	}
	if gotSort != "time" {
		t.Fatalf("expected time sort passed upstream, got %s", gotSort)
	}
}

func TestResolvePlaylistMetaAndSearch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rexxar/api/v2/subject_collection/movie_top250/items":
			_, _ = w.Write([]byte(`{"total":250,"subject_collection":{"cover_url":"https://img.doubanio.com/top250.jpg"},"subject_collection_items":[]}`))
		case "/rexxar/api/v2/celebrity/1054524":
			_, _ = w.Write([]byte(`{"cover":{"large":{"url":"https://img.doubanio.com/nolan.jpg"}}}`))
		case "/rexxar/api/v2/search/weixin":
			_, _ = w.Write([]byte(`{
				"items": [
					{
						"layout": "doulist_cards",
						"target": {
							"doulists": [
								{"id":"ECVEEBZ4I","title":"诺兰主要导演电影","card_subtitle":"36516人关注","cover_url":"https://img.doubanio.com/c1.jpg","target_type":"collection","uri":"douban://douban.com/subject_collection/ECVEEBZ4I?category=movie"},
								{"id":"BOOK1","title":"诺兰图书","target_type":"collection","uri":"douban://douban.com/subject_collection/BOOK1?category=book"}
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
	if len(hits) != 1 || hits[0].TargetID != "ECVEEBZ4I" {
		t.Fatalf("expected only movie collection hit, got %+v", hits)
	}
}
