package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	SchemaVersion = 1

	MinWeight    = -999
	MaxWeight    = 999
	MinTimeoutMs = 1000
	MaxTimeoutMs = 60000
	MinRetries   = 0
	MaxRetries   = 5
)

type ProbeStatus string

const (
	ProbeOK         ProbeStatus = "ok"
	ProbeFakeSearch ProbeStatus = "fake-search"
	ProbeEmpty      ProbeStatus = "empty"
	ProbeError      ProbeStatus = "error"
)

type ProbeInfo struct {
	Status    ProbeStatus `json:"status"`
	LatencyMs *int64      `json:"latencyMs"`
	Message   string      `json:"message"`
	CheckedAt string      `json:"checkedAt"`
}

// VideoSource represents a MacCMS JSON API endpoint configured in vodhub.
type VideoSource struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	API       string     `json:"api"`
	Detail    string     `json:"detail,omitempty"`
	Enabled   bool       `json:"enabled"`
	Weight    int        `json:"weight,omitempty"`
	Proxy     bool       `json:"proxy,omitempty"`
	TimeoutMs int        `json:"timeoutMs,omitempty"`
	Retries   *int       `json:"retries,omitempty"`
	Probe     *ProbeInfo `json:"probe,omitempty"`
}

// SourceOption is the public subset returned to both admin and viewer sessions.
type SourceOption struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	Weight  int    `json:"weight,omitempty"`
}

// Subscription stores a user-added external source configuration URL.
type Subscription struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	URL          string `json:"url"`
	Proxy        bool   `json:"proxy,omitempty"`
	LastSyncedAt string `json:"lastSyncedAt,omitempty"`
	LastCount    int    `json:"lastCount,omitempty"`
}

// SourceBundle is the portable vodhub v1 export format.
type SourceBundle struct {
	Version    int           `json:"version"`
	ExportedAt string        `json:"exportedAt,omitempty"`
	Sources    []VideoSource `json:"sources"`
}

type persistedState struct {
	Version         int            `json:"version"`
	Sources         []VideoSource  `json:"sources"`
	Subscriptions   []Subscription `json:"subscriptions"`
	InitialSeedDone bool           `json:"initialSeedDone,omitempty"`
	UpdatedAt       string         `json:"updatedAt,omitempty"`
}

// Store manages thread-safe atomic persistence of video sources and subscriptions in DATA_DIR/sources.json.
type Store struct {
	mu       sync.RWMutex
	filePath string
	state    persistedState
}

func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	s := &Store{
		filePath: filepath.Join(dataDir, "sources.json"),
		state: persistedState{
			Version:       SchemaVersion,
			Sources:       []VideoSource{},
			Subscriptions: []Subscription{},
		},
	}

	if data, err := os.ReadFile(s.filePath); err == nil {
		var meta struct {
			Version int `json:"version"`
		}
		if json.Unmarshal(data, &meta) == nil {
			switch meta.Version {
			case SchemaVersion:
				var loaded persistedState
				if json.Unmarshal(data, &loaded) == nil {
					loaded.Version = SchemaVersion
					loaded.Sources = NormalizeList(loaded.Sources)
					loaded.Subscriptions = NormalizeSubscriptions(loaded.Subscriptions)
					s.state = loaded
				}
			case 0:
				if migrated, ok := migrateLegacyState(data); ok {
					s.state = migrated
					if err := s.persistLocked(); err != nil {
						return nil, fmt.Errorf("migrate sources store: %w", err)
					}
				}
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	if s.state.Sources == nil {
		s.state.Sources = []VideoSource{}
	}
	if s.state.Subscriptions == nil {
		s.state.Subscriptions = []Subscription{}
	}
	s.state.Version = SchemaVersion
	return s, nil
}

func migrateLegacyState(raw []byte) (persistedState, bool) {
	var legacy struct {
		Sources []struct {
			ID        string     `json:"id"`
			Name      string     `json:"name"`
			API       string     `json:"api"`
			URL       string     `json:"url"`
			Detail    string     `json:"detail"`
			DetailURL string     `json:"detailUrl"`
			Enabled   *bool      `json:"enabled"`
			IsEnabled *bool      `json:"isEnabled"`
			Weight    int        `json:"weight"`
			Proxy     *bool      `json:"proxy"`
			UseProxy  *bool      `json:"useProxy"`
			TimeoutMs int        `json:"timeoutMs"`
			Timeout   int        `json:"timeout"`
			Retries   *int       `json:"retries"`
			Retry     *int       `json:"retry"`
			Probe     *ProbeInfo `json:"probe"`
		} `json:"sources"`
		Subscriptions     []Subscription `json:"subscriptions"`
		CustomUpstreamURL string         `json:"customUpstreamUrl"`
		InitialSeedDone   bool           `json:"initialSeedDone"`
		UpdatedAt         string         `json:"updatedAt"`
	}
	if err := json.Unmarshal(raw, &legacy); err != nil {
		return persistedState{}, false
	}

	sources := make([]VideoSource, 0, len(legacy.Sources))
	for _, it := range legacy.Sources {
		enabled := false
		if it.Enabled != nil {
			enabled = *it.Enabled
		} else if it.IsEnabled != nil {
			enabled = *it.IsEnabled
		}
		useProxy := false
		if it.Proxy != nil {
			useProxy = *it.Proxy
		} else if it.UseProxy != nil {
			useProxy = *it.UseProxy
		}
		timeoutMs := it.TimeoutMs
		if timeoutMs <= 0 {
			timeoutMs = it.Timeout
		}
		retries := it.Retries
		if retries == nil {
			retries = it.Retry
		}
		sources = append(sources, VideoSource{
			ID:        it.ID,
			Name:      it.Name,
			API:       firstNonEmpty(it.API, it.URL),
			Detail:    firstNonEmpty(it.Detail, it.DetailURL),
			Enabled:   enabled,
			Weight:    it.Weight,
			Proxy:     useProxy,
			TimeoutMs: timeoutMs,
			Retries:   retries,
			Probe:     it.Probe,
		})
	}

	subs := NormalizeSubscriptions(legacy.Subscriptions)
	if len(subs) == 0 {
		if custom := strings.TrimSpace(legacy.CustomUpstreamURL); IsHTTPURL(custom) {
			subs = NormalizeSubscriptions([]Subscription{{
				ID:   SubscriptionIDForURL(custom),
				Name: DefaultSubscriptionName(custom),
				URL:  custom,
			}})
		}
	}

	return persistedState{
		Version:         SchemaVersion,
		Sources:         NormalizeList(sources),
		Subscriptions:   subs,
		InitialSeedDone: legacy.InitialSeedDone,
		UpdatedAt:       legacy.UpdatedAt,
	}, true
}

func (s *Store) List() []VideoSource {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]VideoSource, len(s.state.Sources))
	copy(out, s.state.Sources)
	return out
}

func (s *Store) ListPublic() []SourceOption {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]SourceOption, len(s.state.Sources))
	for i, src := range s.state.Sources {
		out[i] = SourceOption{
			ID:      src.ID,
			Name:    src.Name,
			Enabled: src.Enabled,
			Weight:  src.Weight,
		}
	}
	return out
}

func (s *Store) Subscriptions() []Subscription {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Subscription, len(s.state.Subscriptions))
	copy(out, s.state.Subscriptions)
	return out
}

func (s *Store) Find(id string) (VideoSource, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, src := range s.state.Sources {
		if src.ID == id {
			return src, true
		}
	}
	return VideoSource{}, false
}

// SaveAll replaces the source list and, when subscriptions is non-nil, replaces subscriptions as well.
func (s *Store) SaveAll(sources []VideoSource, subscriptions []Subscription) ([]VideoSource, []Subscription, error) {
	cleanSources := NormalizeList(sources)

	s.mu.Lock()
	defer s.mu.Unlock()

	s.state.Version = SchemaVersion
	s.state.Sources = cleanSources
	if subscriptions != nil {
		s.state.Subscriptions = NormalizeSubscriptions(subscriptions)
	} else if s.state.Subscriptions == nil {
		s.state.Subscriptions = []Subscription{}
	}
	s.state.InitialSeedDone = true
	s.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	if err := s.persistLocked(); err != nil {
		return nil, nil, err
	}
	outSources := make([]VideoSource, len(s.state.Sources))
	copy(outSources, s.state.Sources)
	outSubs := make([]Subscription, len(s.state.Subscriptions))
	copy(outSubs, s.state.Subscriptions)
	return outSources, outSubs, nil
}

// SaveSynced atomically persists merged sources and optionally upserts a synced subscription.
func (s *Store) SaveSynced(sources []VideoSource, sub *Subscription) ([]VideoSource, []Subscription, error) {
	cleanSources := NormalizeList(sources)

	s.mu.Lock()
	defer s.mu.Unlock()

	s.state.Version = SchemaVersion
	s.state.Sources = cleanSources
	s.state.InitialSeedDone = true

	if s.state.Subscriptions == nil {
		s.state.Subscriptions = []Subscription{}
	}
	if sub != nil {
		targetURL := strings.TrimSpace(sub.URL)
		if IsHTTPURL(targetURL) {
			name := strings.TrimSpace(sub.Name)
			found := false
			for i := range s.state.Subscriptions {
				if s.state.Subscriptions[i].URL == targetURL {
					if name != "" {
						s.state.Subscriptions[i].Name = name
					}
					s.state.Subscriptions[i].Proxy = sub.Proxy
					s.state.Subscriptions[i].LastSyncedAt = sub.LastSyncedAt
					s.state.Subscriptions[i].LastCount = max(0, sub.LastCount)
					found = true
					break
				}
			}
			if !found {
				if name == "" {
					name = DefaultSubscriptionName(targetURL)
				}
				s.state.Subscriptions = append(s.state.Subscriptions, Subscription{
					ID:           SubscriptionIDForURL(targetURL),
					Name:         name,
					URL:          targetURL,
					Proxy:        sub.Proxy,
					LastSyncedAt: sub.LastSyncedAt,
					LastCount:    max(0, sub.LastCount),
				})
			}
			s.state.Subscriptions = NormalizeSubscriptions(s.state.Subscriptions)
		}
	}

	s.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	if err := s.persistLocked(); err != nil {
		return nil, nil, err
	}
	outSources := make([]VideoSource, len(s.state.Sources))
	copy(outSources, s.state.Sources)
	outSubs := make([]Subscription, len(s.state.Subscriptions))
	copy(outSubs, s.state.Subscriptions)
	return outSources, outSubs, nil
}

func (s *Store) DeleteSubscription(id string) ([]Subscription, error) {
	id = strings.TrimSpace(id)
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.state.Subscriptions == nil {
		s.state.Subscriptions = []Subscription{}
	}
	next := make([]Subscription, 0, len(s.state.Subscriptions))
	removed := false
	for _, sub := range s.state.Subscriptions {
		if sub.ID == id {
			removed = true
			continue
		}
		next = append(next, sub)
	}
	if removed {
		s.state.Version = SchemaVersion
		s.state.Subscriptions = next
		s.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		if err := s.persistLocked(); err != nil {
			return nil, err
		}
	}
	out := make([]Subscription, len(s.state.Subscriptions))
	copy(out, s.state.Subscriptions)
	return out, nil
}

func (s *Store) UpdateProbe(id string, probe ProbeInfo) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	found := false
	for i := range s.state.Sources {
		if s.state.Sources[i].ID == id {
			p := probe
			s.state.Sources[i].Probe = &p
			found = true
			break
		}
	}
	if !found {
		return nil
	}
	s.state.Version = SchemaVersion
	s.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return s.persistLocked()
}

// BootstrapIfEmpty runs a one-time seed from SOURCES_URL or SOURCES_JSON when
// no sources have been configured yet.
func (s *Store) BootstrapIfEmpty(ctx context.Context, client *http.Client, sourcesURL, sourcesJSON string) error {
	s.mu.RLock()
	skip := len(s.state.Sources) > 0 || s.state.InitialSeedDone
	s.mu.RUnlock()
	if skip {
		return nil
	}

	sourcesURL = strings.TrimSpace(sourcesURL)
	if sourcesURL != "" && IsHTTPURL(sourcesURL) {
		if items, err := FetchUpstream(ctx, client, sourcesURL); err == nil && len(items) > 0 {
			sub := &Subscription{
				URL:          sourcesURL,
				LastSyncedAt: time.Now().UTC().Format(time.RFC3339),
				LastCount:    len(items),
			}
			_, _, err := s.SaveSynced(items, sub)
			return err
		}
	}
	if strings.TrimSpace(sourcesJSON) != "" {
		if items, err := ParseSourcesPayload([]byte(sourcesJSON)); err == nil && len(items) > 0 {
			_, _, err := s.SaveAll(items, nil)
			return err
		}
	}
	return nil
}

func (s *Store) persistLocked() error {
	raw, err := json.MarshalIndent(s.state, "", "  ")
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

func IsHTTPURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return false
	}
	return u.Scheme == "http" || u.Scheme == "https"
}

func SubscriptionIDForURL(rawURL string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawURL)))
	return "sub-" + hex.EncodeToString(sum[:4])
}

func DefaultSubscriptionName(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return strings.TrimSpace(rawURL)
	}
	base := path.Base(u.Path)
	if u.Path != "" && u.Path != "/" && base != "." && base != "/" {
		return u.Host + "/" + base
	}
	return u.Host
}

func NormalizeList(list []VideoSource) []VideoSource {
	seen := make(map[string]struct{}, len(list))
	out := make([]VideoSource, 0, len(list))
	for _, raw := range list {
		id := strings.TrimSpace(raw.ID)
		api := strings.TrimSpace(raw.API)
		if id == "" || !IsHTTPURL(api) {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}

		name := strings.TrimSpace(raw.Name)
		if name == "" {
			name = id
		}
		item := VideoSource{
			ID:      id,
			Name:    name,
			API:     api,
			Enabled: raw.Enabled,
			Weight:  clampInt(raw.Weight, MinWeight, MaxWeight),
			Proxy:   raw.Proxy,
			Probe:   raw.Probe,
		}
		if detail := strings.TrimSpace(raw.Detail); detail != "" && IsHTTPURL(detail) && detail != api {
			item.Detail = detail
		}
		if raw.TimeoutMs > 0 {
			item.TimeoutMs = clampInt(raw.TimeoutMs, MinTimeoutMs, MaxTimeoutMs)
		}
		if raw.Retries != nil && *raw.Retries >= 0 {
			v := clampInt(*raw.Retries, MinRetries, MaxRetries)
			item.Retries = &v
		}
		out = append(out, item)
	}
	return out
}

func NormalizeSubscriptions(list []Subscription) []Subscription {
	seenURL := make(map[string]struct{}, len(list))
	seenID := make(map[string]struct{}, len(list))
	out := make([]Subscription, 0, len(list))
	for _, raw := range list {
		u := strings.TrimSpace(raw.URL)
		if !IsHTTPURL(u) {
			continue
		}
		if _, dup := seenURL[u]; dup {
			continue
		}
		seenURL[u] = struct{}{}

		id := strings.TrimSpace(raw.ID)
		if id == "" {
			id = SubscriptionIDForURL(u)
		}
		if _, dup := seenID[id]; dup {
			id = SubscriptionIDForURL(u)
		}
		seenID[id] = struct{}{}

		name := strings.TrimSpace(raw.Name)
		if name == "" {
			name = DefaultSubscriptionName(u)
		}
		out = append(out, Subscription{
			ID:           id,
			Name:         name,
			URL:          u,
			Proxy:        raw.Proxy,
			LastSyncedAt: strings.TrimSpace(raw.LastSyncedAt),
			LastCount:    max(0, raw.LastCount),
		})
	}
	return out
}

func MergeSources(existing, incoming []VideoSource, mode string) (merged []VideoSource, added int, updated int) {
	if mode == "replace" {
		clean := NormalizeList(incoming)
		return clean, len(clean), 0
	}

	out := make([]VideoSource, len(existing))
	copy(out, existing)
	idxByID := make(map[string]int, len(out))
	for i, s := range out {
		idxByID[s.ID] = i
	}

	for _, item := range incoming {
		idx, exists := idxByID[item.ID]
		if !exists {
			idxByID[item.ID] = len(out)
			out = append(out, item)
			added++
			continue
		}
		if mode == "merge" {
			changed := false
			if out[idx].API != item.API {
				out[idx].API = item.API
				changed = true
			}
			if item.Detail != "" && out[idx].Detail != item.Detail {
				out[idx].Detail = item.Detail
				changed = true
			}
			if changed {
				updated++
			}
		}
	}
	return out, added, updated
}

func clampInt(v, minVal, maxVal int) int {
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}
