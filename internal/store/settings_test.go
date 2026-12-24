package store

import (
	"testing"
)

func TestSettingsStoreDefaultsAndPersistence(t *testing.T) {
	dir := t.TempDir()
	s, err := OpenSettings(dir)
	if err != nil {
		t.Fatalf("OpenSettings failed: %v", err)
	}

	got := s.Get()
	if got.SiteName != DefaultSiteName || got.SearchConcurrency != DefaultSearchConcurrency {
		t.Fatalf("unexpected defaults: %+v", got)
	}
	if len(got.Playlists) != 1 || got.Playlists[0].ID != "movie_top250" {
		t.Fatalf("expected only movie_top250 default playlist, got %+v", got.Playlists)
	}

	saved, err := s.SaveGeneral(GeneralSettingsPatch{
		SiteName:               "我的影视",
		AnnouncementTitle:      "提示",
		Announcement:           "维护中",
		AccessPassword:         "guest123",
		SearchConcurrency:      99,
		SearchTimeoutSeconds:   1,
		UpstreamProxy:          "http://127.0.0.1:7890",
		ImageProxyAllowedHosts: []string{"CDN.Example.com", "doubanio.com", "cdn.example.com"},
	})
	if err != nil {
		t.Fatalf("SaveGeneral failed: %v", err)
	}
	if saved.SearchConcurrency != MaxSearchConcurrency || saved.SearchTimeoutSeconds != MinSearchTimeoutSec {
		t.Fatalf("expected values clamped, got conc=%d timeout=%d", saved.SearchConcurrency, saved.SearchTimeoutSeconds)
	}
	if len(saved.ImageProxyAllowedHosts) != 1 || saved.ImageProxyAllowedHosts[0] != "cdn.example.com" {
		t.Fatalf("unexpected normalized hosts: %+v", saved.ImageProxyAllowedHosts)
	}
	if len(saved.Playlists) != len(got.Playlists) {
		t.Fatalf("SaveGeneral must preserve playlists")
	}

	reloaded, err := OpenSettings(dir)
	if err != nil {
		t.Fatalf("reload OpenSettings failed: %v", err)
	}
	rg := reloaded.Get()
	if rg.SiteName != "我的影视" || rg.AccessPassword != "guest123" || rg.UpstreamProxy != "http://127.0.0.1:7890" {
		t.Fatalf("unexpected reloaded settings: %+v", rg)
	}
}

func TestSettingsStorePlaylistsValidation(t *testing.T) {
	dir := t.TempDir()
	s, err := OpenSettings(dir)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := s.SavePlaylists([]PlaylistConfig{{Name: "坏", SourceType: "bad", TargetID: "movie_top250"}}); err == nil {
		t.Fatal("expected error for invalid sourceType")
	}
	if _, err := s.SavePlaylists([]PlaylistConfig{{Name: "坏", SourceType: "collection", TargetID: "../etc"}}); err == nil {
		t.Fatal("expected error for invalid targetId")
	}
	if _, err := s.SavePlaylists([]PlaylistConfig{{Name: "坏", SourceType: "collection", TargetID: "movie_top250", Cover: "javascript:alert(1)"}}); err == nil {
		t.Fatal("expected error for invalid cover url")
	}

	saved, err := s.SavePlaylists([]PlaylistConfig{
		{Name: "自定义榜单", SourceType: "collection", TargetID: "movie_top250", Cover: "https://img.example.com/cover.jpg"},
	})
	if err != nil {
		t.Fatalf("SavePlaylists failed: %v", err)
	}
	if len(saved) != 1 || saved[0].ID == "" || saved[0].Cover != "https://img.example.com/cover.jpg" {
		t.Fatalf("expected generated ID and cover preserved, got %+v", saved)
	}

	reset, err := s.ResetPlaylists()
	if err != nil {
		t.Fatalf("ResetPlaylists failed: %v", err)
	}
	if len(reset) != len(DefaultPlaylists()) {
		t.Fatalf("expected reset to defaults, got %d", len(reset))
	}
}
