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
	}, 0, 18)
	if err != nil {
		t.Fatalf("FetchPlaylist failed: %v", err)
	}
	if res.Total != 250 || len(res.Items) != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}
	it := res.Items[0]
	if it.ID != "1292052" || it.Rank != 1 || it.Year != "1994" || it.Rating != "9.7" || it.Poster != "https://img3.doubanio.com/a.jpg" {
		t.Fatalf("unexpected item: %+v", it)
	}
}

func TestFetchPlaylistCelebrityFiltersRoleAndUnreleased(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rexxar/api/v2/celebrity/1054524/works" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{
			"total": 3,
			"works": [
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

	res, err := svc.FetchPlaylist(context.Background(), store.PlaylistConfig{
		ID:         "dir_nolan",
		SourceType: "celebrity",
		TargetID:   "1054524",
		RoleFilter: "导演",
	}, 0, 18)
	if err != nil {
		t.Fatalf("FetchPlaylist celebrity failed: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].ID != "1889243" || res.Items[0].Poster != "https://img3.doubanio.com/interstellar.jpg" {
		t.Fatalf("expected only released directed work, got %+v", res.Items)
	}
}
