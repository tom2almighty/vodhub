package shortdrama

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultBaseURL = "https://hongguoduanju.com"
	fetchTimeout   = 10 * time.Second
	maxPageBytes   = 8 * 1024 * 1024
	cacheTTL       = 2 * time.Hour
	maxCacheSize   = 120
	maxPage        = 50
	browserUA      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

var (
	ErrInvalidChannel = errors.New("无效的短剧频道")
	ErrInvalidGenre   = errors.New("无效的短剧题材")

	genreRe          = regexp.MustCompile(`^[a-z0-9-]+$`)
	digitsRe         = regexp.MustCompile(`^\d{6,}$`)
	routerDataRe     = regexp.MustCompile(`(?:window\.)?_ROUTER_DATA\s*=\s*\{`)
	scriptTagRe      = regexp.MustCompile(`(?is)<script\b([^>]*)>`)
	mergeFnRe        = regexp.MustCompile(`(?i)data-fn-name=["']mergeLoaderData["']`)
	fnArgsDoubleRe   = regexp.MustCompile(`(?is)data-fn-args="([^"]*)"`)
	fnArgsSingleRe   = regexp.MustCompile(`(?is)data-fn-args='([^']*)'`)
	articleRe        = regexp.MustCompile(`(?is)<article\b[^>]*>(.*?)</article>`)
	rankTitleRe      = regexp.MustCompile(`(?is)<h2\b[^>]*\bid=["']rank-title-(\d+)["'][^>]*>(.*?)</h2>`)
	imgSrcDoubleRe   = regexp.MustCompile(`(?is)<img\b[^>]*\bsrc="([^"]*)"`)
	imgSrcSingleRe   = regexp.MustCompile(`(?is)<img\b[^>]*\bsrc='([^']*)'`)
	rankNumRe        = regexp.MustCompile(`(?is)<span\b[^>]*>\s*(\d+)\s*</span>`)
	heatRe           = regexp.MustCompile(`[\d.,]+\s*[万亿]?\s*热度`)
	categoriesParaRe = regexp.MustCompile(`(?is)<p\b[^>]*class=["'][^"']*pc-categories-[^"']*["'][^>]*>(.*?)</p>`)
	spanInnerRe      = regexp.MustCompile(`(?is)<span\b[^>]*>(.*?)</span>`)
	htmlTagRe        = regexp.MustCompile(`<[^>]*>`)
	rankNavRe        = regexp.MustCompile(`(?is)<nav\b[^>]*aria-label=["']榜单分页["'][^>]*>(.*?)</nav>`)
	hrefRe           = regexp.MustCompile(`(?i)href=["']([^"']+)["']`)
)

type ChannelSpec struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Kind     string `json:"kind"`
	HasGenre bool   `json:"hasGenre,omitempty"`
}

type GenreOption struct {
	Slug  string `json:"slug"`
	Label string `json:"label"`
}

type Item struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Poster       string   `json:"poster"`
	Rank         int      `json:"rank,omitempty"`
	Heat         string   `json:"heat,omitempty"`
	EpisodeCount int      `json:"episodeCount,omitempty"`
	EpisodeText  string   `json:"episodeText,omitempty"`
	Tags         []string `json:"tags"`
	ExternalURL  string   `json:"externalUrl,omitempty"`
}

type ListResult struct {
	Items      []Item        `json:"items"`
	Genres     []GenreOption `json:"genres"`
	Page       int           `json:"page"`
	TotalPages int           `json:"totalPages"`
	Total      int           `json:"total"`
	Channel    string        `json:"channel"`
	Genre      string        `json:"genre,omitempty"`
}

var channelSpecs = []ChannelSpec{
	{Key: "hot-drama", Label: "热播总榜", Kind: "rank"},
	{Key: "hot-real-drama", Label: "真人热播", Kind: "rank"},
	{Key: "hot-comic-drama", Label: "漫剧热播", Kind: "rank"},
	{Key: "hot-ai-drama", Label: "AI剧热播", Kind: "rank"},
	{Key: "real-drama", Label: "真人短剧", Kind: "category", HasGenre: true},
	{Key: "comic-drama", Label: "漫剧", Kind: "category", HasGenre: true},
	{Key: "ai-drama", Label: "AI剧", Kind: "category", HasGenre: true},
}

var channelByKey = func() map[string]ChannelSpec {
	m := make(map[string]ChannelSpec, len(channelSpecs))
	for _, spec := range channelSpecs {
		m[spec.Key] = spec
	}
	return m
}()

type cacheEntry struct {
	val       ListResult
	expiresAt time.Time
}

type inflightCall struct {
	done chan struct{}
	val  ListResult
	err  error
}

// Service fetches public Hongguo short-drama rankings and categories with
// bounded singleflight TTL caching and optional proxy fallback.
type Service struct {
	baseURL      string
	directClient *http.Client
	proxyClient  *http.Client
	mu           sync.Mutex
	cache        map[string]cacheEntry
	inflight     map[string]*inflightCall
}

func NewService(directClient, proxyClient *http.Client) *Service {
	return &Service{
		baseURL:      defaultBaseURL,
		directClient: directClient,
		proxyClient:  proxyClient,
		cache:        make(map[string]cacheEntry),
		inflight:     make(map[string]*inflightCall),
	}
}

func (s *Service) Channels() []ChannelSpec {
	out := make([]ChannelSpec, len(channelSpecs))
	copy(out, channelSpecs)
	return out
}

func (s *Service) Browse(ctx context.Context, channel, genre string, page int) (ListResult, error) {
	channel = strings.TrimSpace(channel)
	if channel == "" {
		channel = "hot-drama"
	}
	spec, ok := channelByKey[channel]
	if !ok {
		return ListResult{}, ErrInvalidChannel
	}

	genre = strings.TrimSpace(genre)
	if spec.Kind == "rank" {
		genre = ""
	} else if genre != "" && !genreRe.MatchString(genre) {
		return ListResult{}, ErrInvalidGenre
	}

	if page < 1 {
		page = 1
	}
	if page > maxPage {
		page = maxPage
	}

	base := strings.TrimRight(s.baseURL, "/")
	targetURL := base + "/" + spec.Kind + "/" + spec.Key
	if genre != "" {
		targetURL += "/" + genre
	}
	if page > 1 {
		targetURL += "?page=" + strconv.Itoa(page)
	}

	s.mu.Lock()
	if entry, hit := s.cache[targetURL]; hit && time.Now().Before(entry.expiresAt) {
		s.mu.Unlock()
		return entry.val, nil
	}
	if call, busy := s.inflight[targetURL]; busy {
		s.mu.Unlock()
		select {
		case <-call.done:
			return call.val, call.err
		case <-ctx.Done():
			return ListResult{}, ctx.Err()
		}
	}
	call := &inflightCall{done: make(chan struct{})}
	s.inflight[targetURL] = call
	s.mu.Unlock()

	val, err := s.fetchAndParse(ctx, targetURL, spec, genre, page)

	s.mu.Lock()
	call.val = val
	call.err = err
	close(call.done)
	delete(s.inflight, targetURL)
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
		s.cache[targetURL] = cacheEntry{val: val, expiresAt: time.Now().Add(cacheTTL)}
	}
	s.mu.Unlock()

	return val, err
}

// SetProxyClient hot-updates the optional fallback proxy HTTP client.
func (s *Service) SetProxyClient(client *http.Client) {
	s.mu.Lock()
	s.proxyClient = client
	s.mu.Unlock()
}

func (s *Service) fetchAndParse(ctx context.Context, targetURL string, spec ChannelSpec, genre string, page int) (ListResult, error) {
	tryFetch := func(client *http.Client) (ListResult, error) {
		rawHTML, err := s.requestHTML(ctx, client, targetURL)
		if err != nil {
			return ListResult{}, err
		}
		if spec.Kind == "rank" {
			return parseRankingHTML(rawHTML, spec.Key, page)
		}
		return parseCategoryHTML(rawHTML, spec.Key, genre, page)
	}

	res, err := tryFetch(s.directClient)
	s.mu.Lock()
	proxyClient := s.proxyClient
	s.mu.Unlock()
	if err != nil && proxyClient != nil && ctx.Err() == nil {
		if proxied, proxyErr := tryFetch(proxyClient); proxyErr == nil {
			return proxied, nil
		}
	}
	return res, err
}

func (s *Service) requestHTML(ctx context.Context, client *http.Client, targetURL string) (string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, fetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", browserUA)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("shortdrama HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > maxPageBytes {
		return "", errors.New("shortdrama page too large")
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPageBytes+1))
	if err != nil {
		return "", err
	}
	if len(body) > maxPageBytes {
		return "", errors.New("shortdrama page too large")
	}
	return string(body), nil
}

func extractRouterDataJSON(rawHTML string) ([]byte, error) {
	loc := routerDataRe.FindStringIndex(rawHTML)
	if loc == nil {
		return nil, errors.New("未找到目录数据")
	}
	start := loc[1] - 1
	depth := 0
	quoted := false
	escaped := false
	for i := start; i < len(rawHTML); i++ {
		ch := rawHTML[i]
		if quoted {
			if escaped {
				escaped = false
			} else if ch == '\\' {
				escaped = true
			} else if ch == '"' {
				quoted = false
			}
			continue
		}
		switch ch {
		case '"':
			quoted = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return []byte(rawHTML[start : i+1]), nil
			}
		}
	}
	return nil, errors.New("目录数据不完整")
}

type categoryLoaderPayload struct {
	IsSuccess     *bool `json:"isSuccess"`
	CategoryRoute struct {
		ContentType string `json:"contentType"`
	} `json:"categoryRoute"`
	RecommendList []struct {
		SeriesID         json.RawMessage `json:"series_id"`
		SeriesName       string          `json:"series_name"`
		SeriesCover      string          `json:"series_cover"`
		EpisodeCnt       int             `json:"episode_cnt"`
		EpisodeRightText string          `json:"episode_right_text"`
		Tags             []string        `json:"tags"`
	} `json:"recommendList"`
	SelectorList []struct {
		Items []struct {
			SelectorItemID string `json:"selector_item_id"`
			ShowName       string `json:"show_name"`
		} `json:"items"`
	} `json:"selectorList"`
	Pagination struct {
		PageNum    int `json:"pageNum"`
		Total      int `json:"total"`
		TotalPages int `json:"totalPages"`
	} `json:"pagination"`
}

func parseCategoryHTML(rawHTML, channel, genre string, page int) (ListResult, error) {
	dataBytes, err := extractRouterDataJSON(rawHTML)
	if err != nil {
		return ListResult{}, err
	}
	var router struct {
		LoaderData map[string]json.RawMessage `json:"loaderData"`
	}
	if err := json.Unmarshal(dataBytes, &router); err != nil {
		return ListResult{}, fmt.Errorf("解析目录 JSON 失败: %w", err)
	}

	var (
		matched  *categoryLoaderPayload
		fallback *categoryLoaderPayload
	)
	for _, entryRaw := range router.LoaderData {
		var p categoryLoaderPayload
		if json.Unmarshal(entryRaw, &p) != nil {
			continue
		}
		if p.CategoryRoute.ContentType == channel {
			cp := p
			matched = &cp
			break
		}
		if fallback == nil && len(p.RecommendList) > 0 {
			cp := p
			fallback = &cp
		}
	}
	chosen := matched
	if chosen == nil {
		chosen = fallback
	}
	if chosen == nil || (chosen.IsSuccess != nil && !*chosen.IsSuccess) {
		return ListResult{}, errors.New("短剧分类数据暂不可用")
	}

	seen := make(map[string]struct{}, len(chosen.RecommendList))
	items := make([]Item, 0, len(chosen.RecommendList))
	for _, raw := range chosen.RecommendList {
		id := rawIDString(raw.SeriesID)
		title := strings.TrimSpace(raw.SeriesName)
		if !digitsRe.MatchString(id) || title == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}

		items = append(items, Item{
			ID:           id,
			Title:        title,
			Poster:       normalizeCoverURL(raw.SeriesCover),
			EpisodeCount: max(0, raw.EpisodeCnt),
			EpisodeText:  trimRunes(strings.TrimSpace(raw.EpisodeRightText), 80),
			Tags:         cleanTags(raw.Tags),
			ExternalURL:  defaultBaseURL + "/detail?series_id=" + id,
		})
	}

	seenGenre := make(map[string]struct{})
	genres := make([]GenreOption, 0)
	for _, row := range chosen.SelectorList {
		for _, g := range row.Items {
			slug := strings.TrimSpace(g.SelectorItemID)
			label := strings.TrimSpace(g.ShowName)
			if slug == "" || label == "" || !genreRe.MatchString(slug) {
				continue
			}
			if _, dup := seenGenre[slug]; dup {
				continue
			}
			seenGenre[slug] = struct{}{}
			genres = append(genres, GenreOption{Slug: slug, Label: label})
		}
	}

	curPage := chosen.Pagination.PageNum
	if curPage <= 0 {
		curPage = page
	}
	totalPages := chosen.Pagination.TotalPages
	if totalPages <= 0 && len(items) > 0 {
		totalPages = curPage
	}

	return ListResult{
		Items:      items,
		Genres:     genres,
		Page:       curPage,
		TotalPages: totalPages,
		Total:      max(0, chosen.Pagination.Total),
		Channel:    channel,
		Genre:      genre,
	}, nil
}

type rankLoaderPayload struct {
	IsSuccess *bool `json:"isSuccess"`
	RankList  []struct {
		SeriesID         json.RawMessage `json:"seriesId"`
		Title            string          `json:"title"`
		Rank             int             `json:"rank"`
		HeatText         string          `json:"heatText"`
		Cover            string          `json:"cover"`
		EpisodeVids      []any           `json:"episodeVids"`
		EpisodeRightText string          `json:"episode_right_text"`
		Tags             []string        `json:"tags"`
	} `json:"rankList"`
	Pagination struct {
		PageNum    int `json:"pageNum"`
		TotalPages int `json:"totalPages"`
	} `json:"pagination"`
}

func parseRankingHTML(rawHTML, channel string, page int) (ListResult, error) {
	var data *rankLoaderPayload
	targetKey := "rank_" + channel + "/page"

	for _, match := range scriptTagRe.FindAllStringSubmatch(rawHTML, -1) {
		attrs := match[1]
		if !mergeFnRe.MatchString(attrs) {
			continue
		}
		rawArgs := firstGroup(fnArgsDoubleRe, attrs)
		if rawArgs == "" {
			rawArgs = firstGroup(fnArgsSingleRe, attrs)
		}
		if rawArgs == "" {
			continue
		}
		var args []json.RawMessage
		if json.Unmarshal([]byte(html.UnescapeString(rawArgs)), &args) != nil || len(args) < 2 {
			continue
		}
		var routeKey string
		if json.Unmarshal(args[0], &routeKey) != nil || routeKey != targetKey {
			continue
		}
		var entries []struct {
			Key              string   `json:"key"`
			RouterDataFnName string   `json:"routerDataFnName"`
			RouterDataFnArgs []string `json:"routerDataFnArgs"`
		}
		if json.Unmarshal(args[1], &entries) != nil {
			continue
		}
		for _, entry := range entries {
			if entry.Key == "content" && entry.RouterDataFnName == "p" && len(entry.RouterDataFnArgs) > 0 {
				var payload rankLoaderPayload
				if json.Unmarshal([]byte(entry.RouterDataFnArgs[0]), &payload) == nil {
					data = &payload
					break
				}
			}
		}
	}

	seen := make(map[string]struct{})
	items := make([]Item, 0)

	if data != nil && (data.IsSuccess == nil || *data.IsSuccess) {
		for _, r := range data.RankList {
			id := rawIDString(r.SeriesID)
			title := strings.TrimSpace(r.Title)
			if !digitsRe.MatchString(id) || title == "" || r.Rank < 1 {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			seen[id] = struct{}{}
			items = append(items, Item{
				ID:           id,
				Title:        title,
				Poster:       normalizeCoverURL(r.Cover),
				Rank:         r.Rank,
				Heat:         strings.TrimSpace(r.HeatText),
				EpisodeCount: len(r.EpisodeVids),
				EpisodeText:  trimRunes(strings.TrimSpace(r.EpisodeRightText), 80),
				Tags:         cleanTags(r.Tags),
				ExternalURL:  defaultBaseURL + "/detail?series_id=" + id,
			})
		}
	}

	// Fallback: parse rendered <article> cards when mergeLoaderData is omitted.
	if len(items) == 0 {
		for _, artMatch := range articleRe.FindAllStringSubmatch(rawHTML, -1) {
			article := artMatch[1]
			titleMatch := rankTitleRe.FindStringSubmatch(article)
			if len(titleMatch) < 3 {
				continue
			}
			id := titleMatch[1]
			if !digitsRe.MatchString(id) || !strings.Contains(article, "/detail?series_id="+id) {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			title := cleanText(titleMatch[2])
			if title == "" {
				continue
			}
			rank, _ := strconv.Atoi(firstGroup(rankNumRe, article))
			if rank < 1 {
				continue
			}
			cover := firstGroup(imgSrcDoubleRe, article)
			if cover == "" {
				cover = firstGroup(imgSrcSingleRe, article)
			}
			cover = html.UnescapeString(cover)
			heat := strings.TrimSpace(heatRe.FindString(cleanText(article)))
			var tags []string
			if para := firstGroup(categoriesParaRe, article); para != "" {
				for _, tm := range spanInnerRe.FindAllStringSubmatch(para, -1) {
					if t := cleanText(tm[1]); t != "" {
						tags = append(tags, t)
					}
				}
			}
			seen[id] = struct{}{}
			items = append(items, Item{
				ID:          id,
				Title:       title,
				Poster:      normalizeCoverURL(cover),
				Rank:        rank,
				Heat:        heat,
				Tags:        cleanTags(tags),
				ExternalURL: defaultBaseURL + "/detail?series_id=" + id,
			})
		}
	}

	if len(items) == 0 {
		return ListResult{}, errors.New("短剧榜单暂不可用")
	}

	curPage := page
	totalPages := 0
	if data != nil {
		if data.Pagination.PageNum > 0 {
			curPage = data.Pagination.PageNum
		}
		totalPages = data.Pagination.TotalPages
	}
	if totalPages <= 0 {
		maxNavPage := curPage
		if navHTML := firstGroup(rankNavRe, rawHTML); navHTML != "" {
			for _, hm := range hrefRe.FindAllStringSubmatch(navHTML, -1) {
				rawHref := html.UnescapeString(hm[1])
				u, err := url.Parse(rawHref)
				if err != nil {
					continue
				}
				if u.Path != "" && !strings.HasSuffix(u.Path, "/rank/"+channel) {
					continue
				}
				if p, err := strconv.Atoi(u.Query().Get("page")); err == nil && p > maxNavPage {
					maxNavPage = p
				}
			}
		}
		totalPages = maxNavPage
	}

	return ListResult{
		Items:      items,
		Genres:     []GenreOption{},
		Page:       curPage,
		TotalPages: totalPages,
		Total:      0,
		Channel:    channel,
	}, nil
}

// normalizeCoverURL rewrites expiring/HEIC Hongguo CDN covers to the public JPEG variant
// so browsers can decode and cache them reliably.
func normalizeCoverURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "//") {
		trimmed = "https:" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	u.User = nil
	host := strings.ToLower(u.Hostname())
	isHeic := strings.HasSuffix(strings.ToLower(u.Path), ".heic")
	isKnownHost := host == "fqnovelpic.com" || strings.HasSuffix(host, ".fqnovelpic.com") ||
		host == "byteimg.com" || strings.HasSuffix(host, ".byteimg.com")
	isNovelPic := isKnownHost && strings.HasPrefix(u.Path, "/novel-pic/") && strings.Contains(u.Path, "~")
	isSignedReadingHost := strings.Contains(host, "-reading-sign.fqnovelpic.com")

	if isNovelPic && (isHeic || isSignedReadingHost) {
		before, _, _ := strings.Cut(u.Path, "~")
		return "https://p3-novel.byteimg.com" + before + "~tplv-shrink:640:0.image"
	}
	if isHeic {
		return ""
	}
	return u.String()
}

func rawIDString(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return ""
	}
	if trimmed[0] == '"' {
		var s string
		if json.Unmarshal(raw, &s) == nil {
			return strings.TrimSpace(s)
		}
		return ""
	}
	return trimmed
}

func cleanTags(in []string) []string {
	out := make([]string, 0, min(4, len(in)))
	for _, t := range in {
		if trimmed := strings.TrimSpace(t); trimmed != "" {
			out = append(out, trimmed)
			if len(out) >= 4 {
				break
			}
		}
	}
	return out
}

func cleanText(s string) string {
	return strings.TrimSpace(html.UnescapeString(htmlTagRe.ReplaceAllString(s, " ")))
}

func firstGroup(re *regexp.Regexp, s string) string {
	m := re.FindStringSubmatch(s)
	if len(m) < 2 {
		return ""
	}
	return m[1]
}

func trimRunes(s string, maxLen int) string {
	r := []rune(s)
	if len(r) <= maxLen {
		return s
	}
	return string(r[:maxLen])
}
