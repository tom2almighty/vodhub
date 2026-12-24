package douban

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"vodhub/internal/store"
)

const (
	defaultBaseURL      = "https://m.douban.com"
	defaultMovieBaseURL = "https://movie.douban.com"
	fetchTimeout        = 10 * time.Second
	metaWindow          = 4 * time.Second
	cacheTTL            = 7 * 24 * time.Hour
	maxCacheSize        = 200
	defaultLimit        = 18
	maxLimit            = 50
	maxStart            = 5000
	celebPageSize       = 50
	celebMaxPages       = 6
	doubanUserAgent     = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

var (
	yearRe = regexp.MustCompile(`(\d{4})`)
	dateRe = regexp.MustCompile(`(\d{4}-\d{2}-\d{2}|\d{4}-\d{2})`)

	// ErrNoCelebrityProfile indicates a Douban personage entry has no movie/TV celebrity profile.
	ErrNoCelebrityProfile = errors.New("该豆瓣人物暂无影视影人档案")
)

type RecommendationItem struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Poster      string `json:"poster"`
	Year        string `json:"year"`
	Rating      string `json:"rating"`
	Rank        int    `json:"rank,omitempty"`
	MediaType   string `json:"mediaType,omitempty"`
	ExternalURL string `json:"externalUrl,omitempty"`
}

type HomeRecommendations struct {
	Movies       []RecommendationItem `json:"movies"`
	TVShows      []RecommendationItem `json:"tvShows"`
	VarietyShows []RecommendationItem `json:"varietyShows"`
}

type CategoryResult struct {
	Items               []RecommendationItem `json:"items"`
	Total               int                  `json:"total"`
	HasMore             bool                 `json:"hasMore"`
	NextStart           int                  `json:"nextStart,omitempty"`
	AvailableRoles      []string             `json:"availableRoles,omitempty"`
	AvailableMediaTypes []string             `json:"availableMediaTypes,omitempty"`
	ActiveRole          string               `json:"activeRole,omitempty"`
	ActiveMediaType     string               `json:"activeMediaType,omitempty"`
}

// PlaylistQuery carries pagination, sort, and optional celebrity filter options.
type PlaylistQuery struct {
	SortBy       string
	Role         string // "" falls back to pl.RoleFilter unless RoleExplicit is true; "all" clears filter
	RoleExplicit bool
	MediaType    string // "" | "all" | "movie" | "tv"
	Start        int
	Limit        int
}

// PersonageInfo holds the resolved mapping from a Douban personage ID to its celebrity ID.
type PersonageInfo struct {
	PersonageID string `json:"personageId"`
	CelebrityID string `json:"celebrityId"`
	Name        string `json:"name"`
	Cover       string `json:"cover,omitempty"`
}

type Categories struct {
	Movie []string `json:"movie"`
	TV    []string `json:"tv"`
	Show  []string `json:"show"`
}

// PlaylistSummary enriches PlaylistConfig with resolved cover artwork and item count.
type PlaylistSummary struct {
	store.PlaylistConfig
	ResolvedCover string `json:"resolvedCover,omitempty"`
	Total         int    `json:"total,omitempty"`
}

// PlaylistSearchHit represents a Douban official subject_collection returned by mobile search.
type PlaylistSearchHit struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	Subtitle   string `json:"subtitle,omitempty"`
	Cover      string `json:"cover,omitempty"`
	SourceType string `json:"sourceType"`
	TargetID   string `json:"targetId"`
}

type hotSpec struct {
	kind     string
	category string
	typ      string
}

var (
	movieOrder = []string{"全部", "华语", "欧美", "韩国", "日本"}
	movieTypes = map[string]hotSpec{
		"全部": {kind: "movie", category: "热门", typ: "全部"},
		"华语": {kind: "movie", category: "热门", typ: "华语"},
		"欧美": {kind: "movie", category: "热门", typ: "欧美"},
		"韩国": {kind: "movie", category: "热门", typ: "韩国"},
		"日本": {kind: "movie", category: "热门", typ: "日本"},
	}

	tvOrder = []string{"综合", "国产剧", "欧美剧", "日剧", "韩剧", "动画", "纪录片"}
	tvTypes = map[string]hotSpec{
		"综合":  {kind: "tv", category: "tv", typ: "tv"},
		"国产剧": {kind: "tv", category: "tv", typ: "tv_domestic"},
		"欧美剧": {kind: "tv", category: "tv", typ: "tv_american"},
		"日剧":  {kind: "tv", category: "tv", typ: "tv_japanese"},
		"韩剧":  {kind: "tv", category: "tv", typ: "tv_korean"},
		"动画":  {kind: "tv", category: "tv", typ: "tv_animation"},
		"纪录片": {kind: "tv", category: "tv", typ: "tv_documentary"},
	}

	showOrder = []string{"综合", "国内", "国外"}
	showTypes = map[string]hotSpec{
		"综合": {kind: "tv", category: "show", typ: "show"},
		"国内": {kind: "tv", category: "show", typ: "show_domestic"},
		"国外": {kind: "tv", category: "show", typ: "show_foreign"},
	}
)

type cacheEntry struct {
	val       CategoryResult
	expiresAt time.Time
}

type inflightCall struct {
	done chan struct{}
	val  CategoryResult
	err  error
}

type playlistMeta struct {
	cover string
	total int
}

type metaCacheEntry struct {
	val       playlistMeta
	expiresAt time.Time
}

type metaInflightCall struct {
	done chan struct{}
	val  playlistMeta
}

type celebWork struct {
	Item      RecommendationItem
	RawRoles  []string
	MediaType string
	SortDate  string
}

type celebCatalog struct {
	Works               []celebWork
	AvailableRoles      []string
	AvailableMediaTypes []string
}

type celebCacheEntry struct {
	val       celebCatalog
	expiresAt time.Time
}

type celebInflightCall struct {
	done chan struct{}
	val  celebCatalog
	err  error
}

type Service struct {
	baseURL       string
	movieBaseURL  string
	client        *http.Client
	mu            sync.Mutex
	cache         map[string]cacheEntry
	inflight      map[string]*inflightCall
	metaCache     map[string]metaCacheEntry
	metaInflight  map[string]*metaInflightCall
	celebCache    map[string]celebCacheEntry
	celebInflight map[string]*celebInflightCall
}

func NewService(client *http.Client) *Service {
	return &Service{
		baseURL:       defaultBaseURL,
		movieBaseURL:  defaultMovieBaseURL,
		client:        client,
		cache:         make(map[string]cacheEntry),
		inflight:      make(map[string]*inflightCall),
		metaCache:     make(map[string]metaCacheEntry),
		metaInflight:  make(map[string]*metaInflightCall),
		celebCache:    make(map[string]celebCacheEntry),
		celebInflight: make(map[string]*celebInflightCall),
	}
}

func (s *Service) Categories() Categories {
	return Categories{
		Movie: movieOrder,
		TV:    tvOrder,
		Show:  showOrder,
	}
}

// Recommendations returns domestic recommendations for the homepage (华语电影 / 国产剧 / 国内综艺).
func (s *Service) Recommendations(ctx context.Context) (HomeRecommendations, error) {
	var (
		wg               sync.WaitGroup
		movies, tv, show CategoryResult
		errM, errT, errS error
	)

	wg.Add(3)
	go func() {
		defer wg.Done()
		movies, errM = s.fetchHot(ctx, movieTypes["华语"], 0, defaultLimit)
	}()
	go func() {
		defer wg.Done()
		tv, errT = s.fetchHot(ctx, tvTypes["国产剧"], 0, defaultLimit)
	}()
	go func() {
		defer wg.Done()
		show, errS = s.fetchHot(ctx, showTypes["国内"], 0, defaultLimit)
	}()
	wg.Wait()

	if errM != nil {
		return HomeRecommendations{}, errM
	}
	if errT != nil {
		return HomeRecommendations{}, errT
	}
	if errS != nil {
		return HomeRecommendations{}, errS
	}

	return HomeRecommendations{
		Movies:       movies.Items,
		TVShows:      tv.Items,
		VarietyShows: show.Items,
	}, nil
}

func (s *Service) Category(ctx context.Context, kind, typ string, start, limit int) (CategoryResult, error) {
	var (
		spec hotSpec
		ok   bool
	)
	switch kind {
	case "movie":
		spec, ok = movieTypes[typ]
		if !ok {
			spec = movieTypes["全部"]
		}
	case "tv":
		spec, ok = tvTypes[typ]
		if !ok {
			spec = tvTypes["综合"]
		}
	case "show":
		spec, ok = showTypes[typ]
		if !ok {
			spec = showTypes["综合"]
		}
	default:
		return CategoryResult{}, errors.New("无效的 kind")
	}

	start, limit = clampPagination(start, limit)
	return s.fetchHot(ctx, spec, start, limit)
}

func normalizeSort(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "time":
		return "time"
	case "rating":
		return "rating"
	default:
		return "vote"
	}
}

// ResolvePersonage resolves a Douban personage ID to its movie/TV celebrity ID and basic metadata.
func (s *Service) ResolvePersonage(ctx context.Context, personageID string) (PersonageInfo, error) {
	pid := strings.TrimSpace(personageID)
	target := fmt.Sprintf("%s/rexxar/api/v2/personage/%s", strings.TrimRight(s.baseURL, "/"), url.PathEscape(pid))
	body, err := s.getJSONBody(ctx, target, "https://m.douban.com/")
	if err != nil {
		return PersonageInfo{}, err
	}

	var raw struct {
		ID          string `json:"id"`
		CelebrityID string `json:"celebrity_id"`
		Title       string `json:"title"`
		Avatar      string `json:"avatar"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return PersonageInfo{}, err
	}
	cid := strings.TrimSpace(raw.CelebrityID)
	if cid == "" {
		return PersonageInfo{}, ErrNoCelebrityProfile
	}
	if strings.TrimSpace(raw.ID) != "" {
		pid = strings.TrimSpace(raw.ID)
	}
	return PersonageInfo{
		PersonageID: pid,
		CelebrityID: cid,
		Name:        strings.TrimSpace(raw.Title),
		Cover:       strings.TrimSpace(raw.Avatar),
	}, nil
}

// FetchPlaylist loads a curated Douban official subject_collection ranking or celebrity works list.
func (s *Service) FetchPlaylist(ctx context.Context, pl store.PlaylistConfig, q PlaylistQuery) (CategoryResult, error) {
	start, limit := clampPagination(q.Start, q.Limit)
	base := strings.TrimRight(s.baseURL, "/")

	switch pl.SourceType {
	case "collection":
		target := fmt.Sprintf("%s/rexxar/api/v2/subject_collection/%s/items?start=%d&count=%d",
			base, url.PathEscape(pl.TargetID), start, limit)
		return s.cachedFetch(ctx, target, func() (CategoryResult, error) {
			return s.requestCollection(ctx, target, start)
		})
	case "celebrity":
		catalog, err := s.fetchCelebrityCatalog(ctx, pl.TargetID)
		if err != nil {
			return CategoryResult{}, err
		}

		var effectiveRole string
		if q.RoleExplicit {
			r := strings.TrimSpace(q.Role)
			if r != "" && r != "all" {
				effectiveRole = r
			}
		} else {
			effectiveRole = strings.TrimSpace(pl.RoleFilter)
		}

		effectiveType := normalizeMediaType(q.MediaType)
		normSort := normalizeSort(q.SortBy)

		filtered := make([]celebWork, 0, len(catalog.Works))
		for _, w := range catalog.Works {
			if effectiveRole != "" && !slices.ContainsFunc(w.RawRoles, func(r string) bool {
				return strings.Contains(r, effectiveRole)
			}) {
				continue
			}
			if effectiveType != "" && w.MediaType != effectiveType {
				continue
			}
			filtered = append(filtered, w)
		}

		switch normSort {
		case "time":
			sort.SliceStable(filtered, func(i, j int) bool {
				return filtered[i].SortDate > filtered[j].SortDate
			})
		case "rating":
			sort.SliceStable(filtered, func(i, j int) bool {
				ri, _ := strconv.ParseFloat(filtered[i].Item.Rating, 64)
				rj, _ := strconv.ParseFloat(filtered[j].Item.Rating, 64)
				return ri > rj
			})
		}

		total := len(filtered)
		items := make([]RecommendationItem, 0)
		nextStart := start
		if start < total {
			end := min(start+limit, total)
			items = make([]RecommendationItem, 0, end-start)
			for _, w := range filtered[start:end] {
				items = append(items, w.Item)
			}
			nextStart = end
		}
		return CategoryResult{
			Items:               items,
			Total:               total,
			HasMore:             nextStart < total,
			NextStart:           nextStart,
			AvailableRoles:      slices.Clone(catalog.AvailableRoles),
			AvailableMediaTypes: slices.Clone(catalog.AvailableMediaTypes),
			ActiveRole:          effectiveRole,
			ActiveMediaType:     effectiveType,
		}, nil
	default:
		return CategoryResult{}, errors.New("不支持的片单类型")
	}
}

// ResolvePlaylistsMeta enriches playlists with covers and item counts concurrently under a tight timeout.
func (s *Service) ResolvePlaylistsMeta(ctx context.Context, list []store.PlaylistConfig) []PlaylistSummary {
	out := make([]PlaylistSummary, len(list))
	if len(list) == 0 {
		return out
	}
	metaCtx, cancel := context.WithTimeout(ctx, metaWindow)
	defer cancel()

	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, pl := range list {
		out[i] = PlaylistSummary{PlaylistConfig: pl}
		wg.Go(func() {
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-metaCtx.Done():
				if pl.Cover != "" {
					out[i].ResolvedCover = pl.Cover
				}
				return
			}
			meta := s.resolvePlaylistMeta(metaCtx, pl)
			if pl.Cover != "" {
				out[i].ResolvedCover = pl.Cover
			} else {
				out[i].ResolvedCover = meta.cover
			}
			out[i].Total = meta.total
		})
	}
	wg.Wait()
	return out
}

func (s *Service) resolvePlaylistMeta(ctx context.Context, pl store.PlaylistConfig) playlistMeta {
	key := pl.SourceType + ":" + pl.TargetID
	s.mu.Lock()
	if entry, hit := s.metaCache[key]; hit && time.Now().Before(entry.expiresAt) {
		s.mu.Unlock()
		return entry.val
	}
	if call, busy := s.metaInflight[key]; busy {
		s.mu.Unlock()
		select {
		case <-call.done:
			return call.val
		case <-ctx.Done():
			return playlistMeta{}
		}
	}
	call := &metaInflightCall{done: make(chan struct{})}
	s.metaInflight[key] = call
	s.mu.Unlock()

	var meta playlistMeta
	base := strings.TrimRight(s.baseURL, "/")
	switch pl.SourceType {
	case "collection":
		target := fmt.Sprintf("%s/rexxar/api/v2/subject_collection/%s/items?start=0&count=1", base, url.PathEscape(pl.TargetID))
		if body, err := s.getJSONBody(ctx, target, "https://movie.douban.com/"); err == nil {
			var raw struct {
				Total             int                 `json:"total"`
				Items             []doubanItemPayload `json:"subject_collection_items"`
				SubjectCollection struct {
					CoverURL      string `json:"cover_url"`
					HeaderFgImage string `json:"header_fg_image"`
					Total         int    `json:"total"`
				} `json:"subject_collection"`
			}
			if json.Unmarshal(body, &raw) == nil {
				meta.total = raw.Total
				if meta.total == 0 {
					meta.total = raw.SubjectCollection.Total
				}
				switch {
				case raw.SubjectCollection.CoverURL != "":
					meta.cover = raw.SubjectCollection.CoverURL
				case raw.SubjectCollection.HeaderFgImage != "":
					meta.cover = raw.SubjectCollection.HeaderFgImage
				case len(raw.Items) > 0:
					it := raw.Items[0]
					if it.Pic.Normal != "" {
						meta.cover = it.Pic.Normal
					} else if it.Pic.Large != "" {
						meta.cover = it.Pic.Large
					} else {
						meta.cover = it.CoverURL
					}
				}
			}
		}
	case "celebrity":
		target := fmt.Sprintf("%s/rexxar/api/v2/celebrity/%s", base, url.PathEscape(pl.TargetID))
		referer := fmt.Sprintf("https://m.douban.com/movie/celebrity/%s/", url.PathEscape(pl.TargetID))
		if body, err := s.getJSONBody(ctx, target, referer); err == nil {
			var raw struct {
				Cover struct {
					Large struct {
						URL string `json:"url"`
					} `json:"large"`
					Normal struct {
						URL string `json:"url"`
					} `json:"normal"`
				} `json:"cover"`
				CoverImg struct {
					URL string `json:"url"`
				} `json:"cover_img"`
			}
			if json.Unmarshal(body, &raw) == nil {
				switch {
				case raw.Cover.Large.URL != "":
					meta.cover = raw.Cover.Large.URL
				case raw.Cover.Normal.URL != "":
					meta.cover = raw.Cover.Normal.URL
				case raw.CoverImg.URL != "":
					meta.cover = raw.CoverImg.URL
				}
			}
		}
	}

	s.mu.Lock()
	call.val = meta
	close(call.done)
	delete(s.metaInflight, key)
	if meta.cover != "" || meta.total > 0 {
		s.metaCache[key] = metaCacheEntry{val: meta, expiresAt: time.Now().Add(cacheTTL)}
	}
	s.mu.Unlock()
	return meta
}

// SearchPlaylists searches Douban celebrities and official movie/TV subject_collection rankings concurrently.
func (s *Service) SearchPlaylists(ctx context.Context, query string) ([]PlaylistSearchHit, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []PlaylistSearchHit{}, nil
	}

	var (
		wg             sync.WaitGroup
		celebs         []PlaylistSearchHit
		collections    []PlaylistSearchHit
		errCel, errCol error
	)

	wg.Add(2)
	go func() {
		defer wg.Done()
		celebs, errCel = s.searchCelebrities(ctx, q)
	}()
	go func() {
		defer wg.Done()
		collections, errCol = s.searchCollections(ctx, q)
	}()
	wg.Wait()

	if errCel != nil && errCol != nil {
		return nil, fmt.Errorf("celebrity: %w; collection: %w", errCel, errCol)
	}

	seen := make(map[string]struct{}, len(celebs)+len(collections))
	out := make([]PlaylistSearchHit, 0, len(celebs)+len(collections))
	appendUnique := func(list []PlaylistSearchHit) {
		for _, hit := range list {
			key := hit.SourceType + ":" + hit.TargetID
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, hit)
		}
	}
	appendUnique(celebs)
	appendUnique(collections)
	return out, nil
}

func (s *Service) searchCelebrities(ctx context.Context, q string) ([]PlaylistSearchHit, error) {
	target := fmt.Sprintf("%s/j/subject_suggest?q=%s",
		strings.TrimRight(s.movieBaseURL, "/"), url.QueryEscape(q))
	body, err := s.getJSONBody(ctx, target, "https://movie.douban.com/")
	if err != nil {
		return nil, err
	}

	var raw []struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		SubTitle string `json:"sub_title"`
		Img      string `json:"img"`
		Type     string `json:"type"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}

	out := make([]PlaylistSearchHit, 0)
	for _, it := range raw {
		if it.Type != "celebrity" {
			continue
		}
		id := strings.TrimSpace(it.ID)
		title := strings.TrimSpace(it.Title)
		if id == "" || title == "" {
			continue
		}
		out = append(out, PlaylistSearchHit{
			ID:         "cel:" + id,
			Title:      title,
			Subtitle:   strings.TrimSpace(it.SubTitle),
			Cover:      strings.TrimSpace(it.Img),
			SourceType: "celebrity",
			TargetID:   id,
		})
	}
	return out, nil
}

func (s *Service) searchCollections(ctx context.Context, q string) ([]PlaylistSearchHit, error) {
	target := fmt.Sprintf("%s/rexxar/api/v2/search/weixin?q=%s&start=0&count=10",
		strings.TrimRight(s.baseURL, "/"), url.QueryEscape(q))
	body, err := s.getJSONBody(ctx, target, "https://m.douban.com/")
	if err != nil {
		return nil, err
	}

	var raw struct {
		Items []struct {
			Layout string `json:"layout"`
			Target struct {
				Doulists []struct {
					ID         string `json:"id"`
					Title      string `json:"title"`
					Subtitle   string `json:"card_subtitle"`
					CoverURL   string `json:"cover_url"`
					TargetType string `json:"target_type"`
					URI        string `json:"uri"`
				} `json:"doulists"`
			} `json:"target"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}

	out := make([]PlaylistSearchHit, 0)
	for _, item := range raw.Items {
		if item.Layout != "doulist_cards" {
			continue
		}
		for _, dl := range item.Target.Doulists {
			id := strings.TrimSpace(dl.ID)
			title := strings.TrimSpace(dl.Title)
			if id == "" || title == "" {
				continue
			}
			if dl.TargetType != "collection" && !strings.Contains(dl.URI, "/subject_collection/") {
				continue
			}
			if isExcludedCollectionCategory(dl.URI) {
				continue
			}
			out = append(out, PlaylistSearchHit{
				ID:         "col:" + id,
				Title:      title,
				Subtitle:   strings.TrimSpace(dl.Subtitle),
				Cover:      strings.TrimSpace(dl.CoverURL),
				SourceType: "collection",
				TargetID:   id,
			})
		}
	}
	return out, nil
}

func isExcludedCollectionCategory(uri string) bool {
	for _, cat := range []string{"category=book", "category=music", "category=common", "category=game", "category=drama"} {
		if strings.Contains(uri, cat) {
			return true
		}
	}
	return false
}

func clampPagination(start, limit int) (int, int) {
	if start < 0 {
		start = 0
	}
	if start > maxStart {
		start = maxStart
	}
	if limit <= 0 {
		limit = defaultLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}
	return start, limit
}

func (s *Service) fetchHot(ctx context.Context, spec hotSpec, start, limit int) (CategoryResult, error) {
	u, _ := url.Parse(strings.TrimRight(s.baseURL, "/") + "/rexxar/api/v2/subject/recent_hot/" + spec.kind)
	q := u.Query()
	q.Set("start", strconv.Itoa(start))
	q.Set("limit", strconv.Itoa(limit))
	if spec.category != "" {
		q.Set("category", spec.category)
	}
	if spec.typ != "" {
		q.Set("type", spec.typ)
	}
	u.RawQuery = q.Encode()
	target := u.String()

	return s.cachedFetch(ctx, target, func() (CategoryResult, error) {
		return s.requestDouban(ctx, target)
	})
}

func (s *Service) cachedFetch(ctx context.Context, key string, fetcher func() (CategoryResult, error)) (CategoryResult, error) {
	s.mu.Lock()
	if entry, hit := s.cache[key]; hit && time.Now().Before(entry.expiresAt) {
		s.mu.Unlock()
		return entry.val, nil
	}
	if call, busy := s.inflight[key]; busy {
		s.mu.Unlock()
		select {
		case <-call.done:
			return call.val, call.err
		case <-ctx.Done():
			return CategoryResult{}, ctx.Err()
		}
	}
	call := &inflightCall{done: make(chan struct{})}
	s.inflight[key] = call
	s.mu.Unlock()

	val, err := fetcher()

	s.mu.Lock()
	call.val = val
	call.err = err
	close(call.done)
	delete(s.inflight, key)
	if err == nil {
		if len(s.cache) >= maxCacheSize {
			now := time.Now()
			for k, v := range s.cache {
				if now.After(v.expiresAt) {
					delete(s.cache, k)
				}
			}
			if len(s.cache) >= maxCacheSize {
				for k := range s.cache {
					delete(s.cache, k)
					break
				}
			}
		}
		s.cache[key] = cacheEntry{val: val, expiresAt: time.Now().Add(cacheTTL)}
	}
	s.mu.Unlock()

	return val, err
}

func (s *Service) getJSONBody(ctx context.Context, targetURL, referer string) ([]byte, error) {
	reqCtx, cancel := context.WithTimeout(ctx, fetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Referer", referer)
	req.Header.Set("User-Agent", doubanUserAgent)
	req.Header.Set("Accept", "application/json, text/plain, */*")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("douban HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
}

type doubanItemPayload struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Type         string   `json:"type"`
	Year         string   `json:"year"`
	Pubdate      []string `json:"pubdate"`
	ReleaseDate  string   `json:"release_date"`
	CardSubtitle string   `json:"card_subtitle"`
	CoverURL     string   `json:"cover_url"`
	Rank         int      `json:"rank"`
	IsReleased   *bool    `json:"is_released"`
	Pic          struct {
		Normal string `json:"normal"`
		Large  string `json:"large"`
	} `json:"pic"`
	Rating struct {
		Value float64 `json:"value"`
	} `json:"rating"`
}

func mapDoubanItem(it doubanItemPayload) RecommendationItem {
	poster := it.Pic.Normal
	if poster == "" {
		poster = it.Pic.Large
	}
	if poster == "" {
		poster = it.CoverURL
	}
	rating := ""
	if it.Rating.Value > 0 {
		rating = fmt.Sprintf("%.1f", it.Rating.Value)
	}
	year := strings.TrimSpace(it.Year)
	if year == "" {
		if m := yearRe.FindStringSubmatch(it.CardSubtitle); len(m) > 1 {
			year = m[1]
		}
	}
	mediaType := normalizeMediaType(it.Type)
	return RecommendationItem{
		ID:          it.ID,
		Title:       it.Title,
		Poster:      poster,
		Rating:      rating,
		Year:        year,
		Rank:        it.Rank,
		MediaType:   mediaType,
		ExternalURL: "https://movie.douban.com/subject/" + it.ID,
	}
}

func (s *Service) requestDouban(ctx context.Context, targetURL string) (CategoryResult, error) {
	body, err := s.getJSONBody(ctx, targetURL, "https://movie.douban.com/")
	if err != nil {
		return CategoryResult{}, err
	}

	var raw struct {
		Total int                 `json:"total"`
		Items []doubanItemPayload `json:"items"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return CategoryResult{}, err
	}

	items := make([]RecommendationItem, 0, len(raw.Items))
	for _, it := range raw.Items {
		items = append(items, mapDoubanItem(it))
	}
	return CategoryResult{Items: items, Total: raw.Total}, nil
}

func (s *Service) requestCollection(ctx context.Context, targetURL string, start int) (CategoryResult, error) {
	body, err := s.getJSONBody(ctx, targetURL, "https://movie.douban.com/")
	if err != nil {
		return CategoryResult{}, err
	}

	var raw struct {
		Total int                 `json:"total"`
		Items []doubanItemPayload `json:"subject_collection_items"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return CategoryResult{}, err
	}

	items := make([]RecommendationItem, 0, len(raw.Items))
	for _, it := range raw.Items {
		if it.ID == "" || it.Title == "" {
			continue
		}
		items = append(items, mapDoubanItem(it))
	}
	nextStart := start + len(raw.Items)
	hasMore := len(raw.Items) > 0 && (raw.Total == 0 || nextStart < raw.Total)
	return CategoryResult{
		Items:     items,
		Total:     raw.Total,
		HasMore:   hasMore,
		NextStart: nextStart,
	}, nil
}

func normalizeMediaType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "movie":
		return "movie"
	case "tv":
		return "tv"
	default:
		return ""
	}
}

func normalizePrimaryRole(raw string) string {
	r := strings.TrimSpace(raw)
	if i := strings.Index(r, " - "); i >= 0 {
		r = r[:i]
	}
	if i := strings.Index(r, "("); i >= 0 {
		r = r[:i]
	}
	if i := strings.Index(r, "（"); i >= 0 {
		r = r[:i]
	}
	return strings.TrimSpace(r)
}

func extractSortDate(w doubanItemPayload, year string) string {
	for _, p := range w.Pubdate {
		if m := dateRe.FindStringSubmatch(p); len(m) > 1 {
			d := m[1]
			if len(d) == 7 {
				return d + "-00"
			}
			return d
		}
	}
	if m := dateRe.FindStringSubmatch(w.ReleaseDate); len(m) > 1 {
		d := m[1]
		if len(d) == 7 {
			return d + "-00"
		}
		return d
	}
	if len(year) == 4 {
		return year + "-00-00"
	}
	return ""
}

func (s *Service) fetchCelebrityCatalog(ctx context.Context, celebrityID string) (celebCatalog, error) {
	key := strings.TrimSpace(celebrityID)
	s.mu.Lock()
	if entry, hit := s.celebCache[key]; hit && time.Now().Before(entry.expiresAt) {
		s.mu.Unlock()
		return entry.val, nil
	}
	if call, busy := s.celebInflight[key]; busy {
		s.mu.Unlock()
		select {
		case <-call.done:
			return call.val, call.err
		case <-ctx.Done():
			return celebCatalog{}, ctx.Err()
		}
	}
	call := &celebInflightCall{done: make(chan struct{})}
	s.celebInflight[key] = call
	s.mu.Unlock()

	val, err := s.loadCelebrityCatalog(ctx, key)

	s.mu.Lock()
	call.val = val
	call.err = err
	close(call.done)
	delete(s.celebInflight, key)
	if err == nil {
		if len(s.celebCache) >= maxCacheSize {
			now := time.Now()
			for k, v := range s.celebCache {
				if now.After(v.expiresAt) {
					delete(s.celebCache, k)
				}
			}
			if len(s.celebCache) >= maxCacheSize {
				for k := range s.celebCache {
					delete(s.celebCache, k)
					break
				}
			}
		}
		s.celebCache[key] = celebCacheEntry{val: val, expiresAt: time.Now().Add(cacheTTL)}
	}
	s.mu.Unlock()

	return val, err
}

func (s *Service) loadCelebrityCatalog(ctx context.Context, celebrityID string) (celebCatalog, error) {
	base := strings.TrimRight(s.baseURL, "/")
	escID := url.PathEscape(celebrityID)
	referer := fmt.Sprintf("https://m.douban.com/movie/celebrity/%s/", escID)

	seen := make(map[string]struct{})
	roleCounts := make(map[string]int)
	hasMovie := false
	hasTV := false
	works := make([]celebWork, 0)

	offset := 0
	for range celebMaxPages {
		target := fmt.Sprintf("%s/rexxar/api/v2/celebrity/%s/works?start=%d&count=%d&sort=vote",
			base, escID, offset, celebPageSize)
		body, err := s.getJSONBody(ctx, target, referer)
		if err != nil {
			if len(works) > 0 {
				break
			}
			return celebCatalog{}, err
		}

		var raw struct {
			Total int `json:"total"`
			Works []struct {
				Roles []string          `json:"roles"`
				Work  doubanItemPayload `json:"work"`
			} `json:"works"`
		}
		if err := json.Unmarshal(body, &raw); err != nil {
			if len(works) > 0 {
				break
			}
			return celebCatalog{}, err
		}
		if len(raw.Works) == 0 {
			break
		}

		for _, entry := range raw.Works {
			w := entry.Work
			if w.ID == "" || w.Title == "" {
				continue
			}
			if w.IsReleased != nil && !*w.IsReleased {
				continue
			}
			if _, dup := seen[w.ID]; dup {
				continue
			}
			seen[w.ID] = struct{}{}

			item := mapDoubanItem(w)
			seenPrimary := make(map[string]struct{}, len(entry.Roles))
			for _, r := range entry.Roles {
				p := normalizePrimaryRole(r)
				if p == "" {
					continue
				}
				if _, dup := seenPrimary[p]; dup {
					continue
				}
				seenPrimary[p] = struct{}{}
				roleCounts[p]++
			}
			switch item.MediaType {
			case "movie":
				hasMovie = true
			case "tv":
				hasTV = true
			}

			works = append(works, celebWork{
				Item:      item,
				RawRoles:  slices.Clone(entry.Roles),
				MediaType: item.MediaType,
				SortDate:  extractSortDate(w, item.Year),
			})
		}

		offset += len(raw.Works)
		if raw.Total > 0 && offset >= raw.Total {
			break
		}
	}

	availableRoles := make([]string, 0, len(roleCounts))
	for r := range roleCounts {
		availableRoles = append(availableRoles, r)
	}
	sort.Slice(availableRoles, func(i, j int) bool {
		ci, cj := roleCounts[availableRoles[i]], roleCounts[availableRoles[j]]
		if ci != cj {
			return ci > cj
		}
		return availableRoles[i] < availableRoles[j]
	})

	availableTypes := make([]string, 0, 2)
	if hasMovie {
		availableTypes = append(availableTypes, "movie")
	}
	if hasTV {
		availableTypes = append(availableTypes, "tv")
	}

	return celebCatalog{
		Works:               works,
		AvailableRoles:      availableRoles,
		AvailableMediaTypes: availableTypes,
	}, nil
}
