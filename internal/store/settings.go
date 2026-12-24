package store

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
)

const (
	settingsSchemaVersion = 1

	DefaultSiteName          = "vodhub"
	DefaultSearchConcurrency = 5
	MinSearchConcurrency     = 1
	MaxSearchConcurrency     = 20
	DefaultSearchTimeoutSec  = 15
	MinSearchTimeoutSec      = 3
	MaxSearchTimeoutSec      = 60
)

var validPlaylistTargetRe = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

// PlaylistConfig defines a curated Douban ranking or director/celebrity playlist.
type PlaylistConfig struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Group       string `json:"group"`      // "rank" | "director"
	SourceType  string `json:"sourceType"` // "collection" | "celebrity"
	TargetID    string `json:"targetId"`
	RoleFilter  string `json:"roleFilter,omitempty"`
	Description string `json:"description,omitempty"`
}

// AppSettings holds all admin-configurable runtime settings persisted in DATA_DIR/settings.json.
type AppSettings struct {
	Version                int              `json:"version,omitempty"`
	SiteName               string           `json:"siteName"`
	AnnouncementTitle      string           `json:"announcementTitle"`
	Announcement           string           `json:"announcement"`
	AccessPassword         string           `json:"accessPassword"`
	SearchConcurrency      int              `json:"searchConcurrency"`
	SearchTimeoutSeconds   int              `json:"searchTimeoutSeconds"`
	UpstreamProxy          string           `json:"upstreamProxy"`
	ImageProxyAllowedHosts []string         `json:"imageProxyAllowedHosts"`
	Playlists              []PlaylistConfig `json:"playlists"`
}

// GeneralSettingsPatch carries the general settings editable from the /admin settings tab.
type GeneralSettingsPatch struct {
	SiteName               string   `json:"siteName"`
	AnnouncementTitle      string   `json:"announcementTitle"`
	Announcement           string   `json:"announcement"`
	AccessPassword         string   `json:"accessPassword"`
	SearchConcurrency      int      `json:"searchConcurrency"`
	SearchTimeoutSeconds   int      `json:"searchTimeoutSeconds"`
	UpstreamProxy          string   `json:"upstreamProxy"`
	ImageProxyAllowedHosts []string `json:"imageProxyAllowedHosts"`
}

// DefaultPlaylists returns the built-in Douban official rankings and verified director playlists.
func DefaultPlaylists() []PlaylistConfig {
	return []PlaylistConfig{
		{
			ID:          "movie_top250",
			Name:        "豆瓣电影 Top 250",
			Group:       "rank",
			SourceType:  "collection",
			TargetID:    "movie_top250",
			Description: "豆瓣电影综合评分最高的 250 部经典影片",
		},
		{
			ID:          "movie_weekly_best",
			Name:        "一周口碑电影榜",
			Group:       "rank",
			SourceType:  "collection",
			TargetID:    "movie_weekly_best",
			Description: "每周更新的口碑电影榜单",
		},
		{
			ID:          "tv_chinese_best_weekly",
			Name:        "华语口碑剧集榜",
			Group:       "rank",
			SourceType:  "collection",
			TargetID:    "tv_chinese_best_weekly",
			Description: "每周更新的华语高分剧集榜单",
		},
		{
			ID:          "tv_global_best_weekly",
			Name:        "全球口碑剧集榜",
			Group:       "rank",
			SourceType:  "collection",
			TargetID:    "tv_global_best_weekly",
			Description: "每周更新的全球高分剧集榜单",
		},
		{
			ID:          "dir_nolan",
			Name:        "克里斯托弗·诺兰",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1054524",
			RoleFilter:  "导演",
			Description: "诺兰执导作品（按评价人数/热度排序）",
		},
		{
			ID:          "dir_miyazaki",
			Name:        "宫崎骏",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1054439",
			RoleFilter:  "导演",
			Description: "宫崎骏执导动画代表作",
		},
		{
			ID:          "dir_jiangwen",
			Name:        "姜文",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1025185",
			RoleFilter:  "导演",
			Description: "姜文执导作品全集",
		},
		{
			ID:          "dir_wongkarwai",
			Name:        "王家卫",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1041024",
			RoleFilter:  "导演",
			Description: "王家卫执导经典华语电影",
		},
		{
			ID:          "dir_stephenchow",
			Name:        "周星驰",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1048026",
			Description: "周星驰导演与主演代表作品",
		},
		{
			ID:          "dir_anglee",
			Name:        "李安",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1054421",
			RoleFilter:  "导演",
			Description: "李安执导代表作品",
		},
		{
			ID:          "dir_zhangyimou",
			Name:        "张艺谋",
			Group:       "director",
			SourceType:  "celebrity",
			TargetID:    "1054395",
			RoleFilter:  "导演",
			Description: "张艺谋执导代表作品",
		},
	}
}

func defaultAppSettings() AppSettings {
	return AppSettings{
		Version:                settingsSchemaVersion,
		SiteName:               DefaultSiteName,
		SearchConcurrency:      DefaultSearchConcurrency,
		SearchTimeoutSeconds:   DefaultSearchTimeoutSec,
		ImageProxyAllowedHosts: []string{},
		Playlists:              DefaultPlaylists(),
	}
}

// SettingsStore manages thread-safe atomic persistence of runtime settings in DATA_DIR/settings.json.
type SettingsStore struct {
	mu       sync.RWMutex
	filePath string
	state    AppSettings
}

func OpenSettings(dataDir string) (*SettingsStore, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	s := &SettingsStore{
		filePath: filepath.Join(dataDir, "settings.json"),
		state:    defaultAppSettings(),
	}

	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s, nil
		}
		return nil, err
	}

	var loaded AppSettings
	if err := json.Unmarshal(raw, &loaded); err == nil {
		s.state = normalizeAppSettings(loaded)
	}
	return s, nil
}

func (s *SettingsStore) Get() AppSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := s.state
	out.ImageProxyAllowedHosts = slices.Clone(s.state.ImageProxyAllowedHosts)
	out.Playlists = slices.Clone(s.state.Playlists)
	return out
}

func (s *SettingsStore) FindPlaylist(id string) (PlaylistConfig, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, pl := range s.state.Playlists {
		if pl.ID == id {
			return pl, true
		}
	}
	return PlaylistConfig{}, false
}

func (s *SettingsStore) SaveGeneral(patch GeneralSettingsPatch) (AppSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	next := s.state
	next.Version = settingsSchemaVersion
	next.SiteName = strings.TrimSpace(patch.SiteName)
	next.AnnouncementTitle = strings.TrimSpace(patch.AnnouncementTitle)
	next.Announcement = strings.TrimSpace(patch.Announcement)
	next.AccessPassword = strings.TrimSpace(patch.AccessPassword)
	next.SearchConcurrency = patch.SearchConcurrency
	next.SearchTimeoutSeconds = patch.SearchTimeoutSeconds
	next.UpstreamProxy = strings.TrimSpace(patch.UpstreamProxy)
	next.ImageProxyAllowedHosts = normalizeHosts(patch.ImageProxyAllowedHosts)
	next = normalizeAppSettings(next)

	if err := s.persistLocked(next); err != nil {
		return AppSettings{}, err
	}
	s.state = next

	out := s.state
	out.ImageProxyAllowedHosts = slices.Clone(s.state.ImageProxyAllowedHosts)
	out.Playlists = slices.Clone(s.state.Playlists)
	return out, nil
}

func (s *SettingsStore) SavePlaylists(list []PlaylistConfig) ([]PlaylistConfig, error) {
	clean, err := normalizePlaylists(list)
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	next := s.state
	next.Version = settingsSchemaVersion
	next.Playlists = clean
	if err := s.persistLocked(next); err != nil {
		return nil, err
	}
	s.state = next
	return slices.Clone(s.state.Playlists), nil
}

func (s *SettingsStore) ResetPlaylists() ([]PlaylistConfig, error) {
	return s.SavePlaylists(DefaultPlaylists())
}

func (s *SettingsStore) persistLocked(next AppSettings) error {
	raw, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	tmpPath := s.filePath + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(raw); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, s.filePath)
}

func normalizeAppSettings(in AppSettings) AppSettings {
	in.Version = settingsSchemaVersion
	if strings.TrimSpace(in.SiteName) == "" {
		in.SiteName = DefaultSiteName
	} else {
		in.SiteName = strings.TrimSpace(in.SiteName)
	}
	if in.SearchConcurrency <= 0 {
		in.SearchConcurrency = DefaultSearchConcurrency
	}
	in.SearchConcurrency = clampInt(in.SearchConcurrency, MinSearchConcurrency, MaxSearchConcurrency)
	if in.SearchTimeoutSeconds <= 0 {
		in.SearchTimeoutSeconds = DefaultSearchTimeoutSec
	}
	in.SearchTimeoutSeconds = clampInt(in.SearchTimeoutSeconds, MinSearchTimeoutSec, MaxSearchTimeoutSec)
	in.UpstreamProxy = strings.TrimSpace(in.UpstreamProxy)
	in.ImageProxyAllowedHosts = normalizeHosts(in.ImageProxyAllowedHosts)
	if in.Playlists == nil {
		in.Playlists = DefaultPlaylists()
	} else if cleaned, err := normalizePlaylists(in.Playlists); err == nil {
		in.Playlists = cleaned
	} else {
		in.Playlists = DefaultPlaylists()
	}
	return in
}

func normalizeHosts(hosts []string) []string {
	seen := make(map[string]struct{}, len(hosts))
	out := make([]string, 0, len(hosts))
	for _, h := range hosts {
		h = strings.ToLower(strings.TrimSpace(h))
		if h == "" || h == "doubanio.com" || h == "douban.com" {
			continue
		}
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		out = append(out, h)
	}
	return out
}

func normalizePlaylists(list []PlaylistConfig) ([]PlaylistConfig, error) {
	seen := make(map[string]struct{}, len(list))
	out := make([]PlaylistConfig, 0, len(list))
	for _, raw := range list {
		name := strings.TrimSpace(raw.Name)
		if name == "" {
			return nil, errors.New("片单名称不能为空")
		}
		group := strings.TrimSpace(raw.Group)
		if group != "rank" && group != "director" {
			return nil, fmt.Errorf("片单「%s」分组无效（仅支持 rank / director）", name)
		}
		sourceType := strings.TrimSpace(raw.SourceType)
		if sourceType != "collection" && sourceType != "celebrity" {
			return nil, fmt.Errorf("片单「%s」类型无效（仅支持 collection / celebrity）", name)
		}
		targetID := strings.TrimSpace(raw.TargetID)
		if !validPlaylistTargetRe.MatchString(targetID) {
			return nil, fmt.Errorf("片单「%s」目标 ID 无效（仅支持字母、数字、下划线和短横线）", name)
		}

		id := strings.TrimSpace(raw.ID)
		if id == "" || !validPlaylistTargetRe.MatchString(id) {
			sum := sha256.Sum256([]byte(sourceType + ":" + targetID))
			id = sourceType[:3] + "_" + hex.EncodeToString(sum[:4])
		}
		if _, dup := seen[id]; dup {
			sum := sha256.Sum256([]byte(sourceType + ":" + targetID + ":" + name))
			id = sourceType[:3] + "_" + hex.EncodeToString(sum[:4])
		}
		seen[id] = struct{}{}

		out = append(out, PlaylistConfig{
			ID:          id,
			Name:        name,
			Group:       group,
			SourceType:  sourceType,
			TargetID:    targetID,
			RoleFilter:  strings.TrimSpace(raw.RoleFilter),
			Description: strings.TrimSpace(raw.Description),
		})
	}
	return out, nil
}
