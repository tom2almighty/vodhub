package cms

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"vodhub/internal/store"
)

func TestProbe(t *testing.T) {
	makeItems := func(prefix string, n int) []rawCMSItem {
		items := make([]rawCMSItem, 0, n)
		for i := 1; i <= n; i++ {
			items = append(items, rawCMSItem{
				VodID:   FlexString(fmt.Sprintf("%s-%d", prefix, i)),
				VodName: FlexString(fmt.Sprintf("%s片名%d", prefix, i)),
			})
		}
		return items
	}

	matchedItems := []rawCMSItem{
		{VodID: "101", VodName: "庆余年 第一季"},
		{VodID: "102", VodName: "庆余年 第二季"},
	}

	defaultWithHit := append([]rawCMSItem{
		{VodID: "101", VodName: "庆余年 第一季"},
	}, makeItems("default", 5)...)

	tests := []struct {
		name       string
		realList   []rawCMSItem
		randList   []rawCMSItem
		wantStatus store.ProbeStatus
	}{
		{
			name:       "normal working source",
			realList:   matchedItems,
			randList:   []rawCMSItem{},
			wantStatus: store.ProbeOK,
		},
		{
			name:       "working source with zero-hit recommendation fallback",
			realList:   matchedItems,
			randList:   makeItems("rec", 6),
			wantStatus: store.ProbeOK,
		},
		{
			name:       "classic fake-search ignoring wd",
			realList:   makeItems("same", 6),
			randList:   makeItems("same", 6),
			wantStatus: store.ProbeFakeSearch,
		},
		{
			name:       "fake-search ignoring wd with matched title in default page",
			realList:   defaultWithHit,
			randList:   defaultWithHit,
			wantStatus: store.ProbeFakeSearch,
		},
		{
			name:       "unrelated results for real query",
			realList:   makeItems("other", 6),
			randList:   []rawCMSItem{},
			wantStatus: store.ProbeFakeSearch,
		},
		{
			name:       "empty results",
			realList:   []rawCMSItem{},
			randList:   []rawCMSItem{},
			wantStatus: store.ProbeEmpty,
		},
		{
			name:       "fewer than 5 unmatched items",
			realList:   makeItems("miss", 3),
			randList:   []rawCMSItem{},
			wantStatus: store.ProbeEmpty,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var gotRandQuery string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				wd := r.URL.Query().Get("wd")
				var list []rawCMSItem
				switch wd {
				case realProbeQuery:
					list = tc.realList
				case impossibleProbeQuery:
					gotRandQuery = wd
					list = tc.randList
				default:
					t.Errorf("unexpected wd query: %q", wd)
					list = []rawCMSItem{}
				}
				w.Header().Set("Content-Type", "application/json")
				if err := json.NewEncoder(w).Encode(rawCMSResponse{List: list}); err != nil {
					t.Errorf("encode response: %v", err)
				}
			}))
			defer srv.Close()

			client := NewClient(2, defaultSourceTimeout, "")
			src := store.VideoSource{
				ID:      "test-src",
				Name:    "测试源",
				API:     srv.URL + "/api.php/provide/vod",
				Enabled: true,
			}

			got := client.Probe(context.Background(), src)
			if gotRandQuery != impossibleProbeQuery {
				t.Fatalf("expected impossible probe query %q, got %q", impossibleProbeQuery, gotRandQuery)
			}
			if got.Status != tc.wantStatus {
				t.Fatalf("status = %q (message=%q), want %q", got.Status, got.Message, tc.wantStatus)
			}
		})
	}
}
