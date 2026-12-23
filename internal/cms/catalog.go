package cms

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"vodhub/internal/store"
)

const (
	classCacheTTL       = 12 * time.Hour
	maxClassCacheSize   = 200
	pageCacheTTL        = 5 * time.Minute
	maxPageCacheSize    = 100
	classFetchTimeout   = 6 * time.Second
	discoverTotalWindow = 8 * time.Second
	maxCatalogPage      = 200
)

var (
	shortDramaCoreKeywords = []string{"短剧", "爽剧", "微剧", "漫剧"}
	shortDramaGenreHints   = []string{
		"短剧", "爽剧", "微剧", "漫剧",
		"女频", "男频", "逆袭", "反转", "甜宠", "战神",
		"年代穿越", "古装仙侠", "现代都市", "脑洞悬疑",
		"萌宝", "神豪", "霸总", "重生",
	}
)

type CatalogCategory struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type CatalogSource struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	IsDedicated bool              `json:"isDedicated"`
	Categories  []CatalogCategory `json:"categories"`
}

type CatalogPage struct {
	Items      []SearchResult `json:"items"`
	Page       int            `json:"page"`
	PageCount  int            `json:"pageCount"`
	Total      int            `json:"total"`
	SourceID   string         `json:"sourceId"`
	SourceName string         `json:"sourceName"`
	CategoryID string         `json:"categoryId,omitempty"`
}

type classCacheEntry struct {
	val       []CatalogCategory
	expiresAt time.Time
}

type classInflightCall struct {
	done chan struct{}
	val  []CatalogCategory
	err  error
}

type pageCacheEntry struct {
	val       CatalogPage
	expiresAt time.Time
}

type pageInflightCall struct {
	done chan struct{}
	val  CatalogPage
	err  error
}

func BuildCatalogListURL(baseURL string) string {
	return buildAPIURL(baseURL, "/api.php/provide/vod/?ac=", "list")
}

func BuildCatalogPageURL(baseURL, categoryID string, page int) string {
	u := buildAPIURL(baseURL, "/api.php/provide/vod/?ac=", "videolist")
	if strings.TrimSpace(categoryID) != "" {
		u += "&t=" + url.QueryEscape(strings.TrimSpace(categoryID))
	}
	if page > 1 {
		u += "&pg=" + strconv.Itoa(page)
	}
	return u
}

func containsAny(s string, keywords []string) bool {
	for _, kw := range keywords {
		if strings.Contains(s, kw) {
			return true
		}
	}
	return false
}

// FilterShortDramaCategories identifies whether a source is dedicated to short dramas
// or extracts only short-drama categories from a general MacCMS source.
func FilterShortDramaCategories(sourceName string, all []CatalogCategory) (isDedicated bool, matched []CatalogCategory) {
	seen := make(map[string]struct{}, len(all))
	clean := make([]CatalogCategory, 0, len(all))
	for _, cat := range all {
		id := strings.TrimSpace(cat.ID)
		name := strings.TrimSpace(cat.Name)
		if id == "" || name == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		clean = append(clean, CatalogCategory{ID: id, Name: name})
	}
	if len(clean) == 0 {
		return false, nil
	}

	hintMatches := 0
	for _, cat := range clean {
		if containsAny(cat.Name, shortDramaGenreHints) {
			hintMatches++
		}
	}
	if strings.Contains(sourceName, "短剧") || hintMatches*2 >= len(clean) {
		return true, clean
	}

	filtered := make([]CatalogCategory, 0)
	for _, cat := range clean {
		if containsAny(cat.Name, shortDramaCoreKeywords) {
			filtered = append(filtered, cat)
		}
	}
	return false, filtered
}

func (c *Client) FetchSourceCategories(ctx context.Context, src store.VideoSource) ([]CatalogCategory, error) {
	key := src.ID + "|" + src.API + "|" + strconv.FormatBool(src.Proxy)

	c.catMu.Lock()
	if entry, hit := c.classCache[key]; hit && time.Now().Before(entry.expiresAt) {
		out := make([]CatalogCategory, len(entry.val))
		copy(out, entry.val)
		c.catMu.Unlock()
		return out, nil
	}
	if call, busy := c.classInflight[key]; busy {
		c.catMu.Unlock()
		select {
		case <-call.done:
			out := make([]CatalogCategory, len(call.val))
			copy(out, call.val)
			return out, call.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	call := &classInflightCall{done: make(chan struct{})}
	c.classInflight[key] = call
	c.catMu.Unlock()

	cats, err := c.requestSourceCategories(ctx, src)

	c.catMu.Lock()
	call.val = cats
	call.err = err
	close(call.done)
	delete(c.classInflight, key)
	if err == nil {
		if len(c.classCache) >= maxClassCacheSize {
			now := time.Now()
			for k, v := range c.classCache {
				if now.After(v.expiresAt) {
					delete(c.classCache, k)
				}
			}
			if len(c.classCache) >= maxClassCacheSize {
				for k := range c.classCache {
					delete(c.classCache, k)
					break
				}
			}
		}
		cachedCopy := make([]CatalogCategory, len(cats))
		copy(cachedCopy, cats)
		c.classCache[key] = classCacheEntry{val: cachedCopy, expiresAt: time.Now().Add(classCacheTTL)}
	}
	c.catMu.Unlock()

	return cats, err
}

func (c *Client) requestSourceCategories(ctx context.Context, src store.VideoSource) ([]CatalogCategory, error) {
	reqCtx, cancel := context.WithTimeout(ctx, classFetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, BuildCatalogListURL(src.API), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", browserUA)
	req.Header.Set("Accept", "application/json, text/plain, */*")

	resp, err := c.clientFor(src).Do(req)
	if err != nil {
		return nil, err
	}
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxAPIResponseBytes))
	_ = resp.Body.Close()
	if readErr != nil {
		return nil, readErr
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	cleaned := bytes.TrimSpace(bytes.TrimPrefix(body, []byte{0xEF, 0xBB, 0xBF}))
	if len(cleaned) == 0 || cleaned[0] != '{' {
		return nil, errors.New("返回非 JSON")
	}

	var parsed struct {
		Class []struct {
			TypeID   FlexString `json:"type_id"`
			TypeName FlexString `json:"type_name"`
		} `json:"class"`
	}
	if err := json.Unmarshal(cleaned, &parsed); err != nil {
		return nil, err
	}

	out := make([]CatalogCategory, 0, len(parsed.Class))
	for _, cl := range parsed.Class {
		id := strings.TrimSpace(string(cl.TypeID))
		name := strings.TrimSpace(string(cl.TypeName))
		if id == "" || name == "" {
			continue
		}
		out = append(out, CatalogCategory{ID: id, Name: name})
	}
	return out, nil
}

// DiscoverShortDramaSources concurrently inspects active MacCMS sources via cached `?ac=list`
// and returns dedicated short-drama sources first, followed by general sources with short-drama sections.
func (c *Client) DiscoverShortDramaSources(ctx context.Context, sources []store.VideoSource) []CatalogSource {
	if len(sources) == 0 {
		return []CatalogSource{}
	}

	discoverCtx, cancel := context.WithTimeout(ctx, discoverTotalWindow)
	defer cancel()

	results := make([]*CatalogSource, len(sources))
	sem := make(chan struct{}, c.concurrency)
	var wg sync.WaitGroup

	for i, src := range sources {
		wg.Add(1)
		go func(idx int, s store.VideoSource) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-discoverCtx.Done():
				return
			}
			allCats, err := c.FetchSourceCategories(discoverCtx, s)
			if err != nil || len(allCats) == 0 {
				return
			}
			isDedicated, matched := FilterShortDramaCategories(s.Name, allCats)
			if len(matched) == 0 {
				return
			}
			results[idx] = &CatalogSource{
				ID:          s.ID,
				Name:        s.Name,
				IsDedicated: isDedicated,
				Categories:  matched,
			}
		}(i, src)
	}
	wg.Wait()

	dedicated := make([]CatalogSource, 0)
	general := make([]CatalogSource, 0)
	for _, res := range results {
		if res == nil {
			continue
		}
		if res.IsDedicated {
			dedicated = append(dedicated, *res)
		} else {
			general = append(general, *res)
		}
	}
	return append(dedicated, general...)
}

func (c *Client) FetchCatalogPage(ctx context.Context, src store.VideoSource, categoryID string, page int) (CatalogPage, error) {
	categoryID = strings.TrimSpace(categoryID)
	if page < 1 {
		page = 1
	}
	if page > maxCatalogPage {
		page = maxCatalogPage
	}

	key := src.ID + "|" + src.API + "|" + categoryID + "|" + strconv.Itoa(page)

	c.catMu.Lock()
	if entry, hit := c.pageCache[key]; hit && time.Now().Before(entry.expiresAt) {
		c.catMu.Unlock()
		return entry.val, nil
	}
	if call, busy := c.pageInflight[key]; busy {
		c.catMu.Unlock()
		select {
		case <-call.done:
			return call.val, call.err
		case <-ctx.Done():
			return CatalogPage{}, ctx.Err()
		}
	}
	call := &pageInflightCall{done: make(chan struct{})}
	c.pageInflight[key] = call
	c.catMu.Unlock()

	val, err := c.requestCatalogPage(ctx, src, categoryID, page)

	c.catMu.Lock()
	call.val = val
	call.err = err
	close(call.done)
	delete(c.pageInflight, key)
	if err == nil {
		if len(c.pageCache) >= maxPageCacheSize {
			now := time.Now()
			for k, v := range c.pageCache {
				if now.After(v.expiresAt) {
					delete(c.pageCache, k)
				}
			}
			if len(c.pageCache) >= maxPageCacheSize {
				for k := range c.pageCache {
					delete(c.pageCache, k)
					break
				}
			}
		}
		c.pageCache[key] = pageCacheEntry{val: val, expiresAt: time.Now().Add(pageCacheTTL)}
	}
	c.catMu.Unlock()

	return val, err
}

func (c *Client) requestCatalogPage(ctx context.Context, src store.VideoSource, categoryID string, page int) (CatalogPage, error) {
	timeout := defaultSourceTimeout
	if src.TimeoutMs > 0 {
		timeout = time.Duration(src.TimeoutMs) * time.Millisecond
	}
	retries := defaultRetryCount
	if src.Retries != nil {
		retries = *src.Retries
	}

	targetURL := BuildCatalogPageURL(src.API, categoryID, page)
	httpClient := c.clientFor(src)
	var lastErr error

	for attempt := 0; attempt <= retries; attempt++ {
		if ctx.Err() != nil {
			return CatalogPage{}, ctx.Err()
		}
		reqCtx, cancel := context.WithTimeout(ctx, timeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
		if err != nil {
			cancel()
			return CatalogPage{}, err
		}
		req.Header.Set("User-Agent", browserUA)
		req.Header.Set("Accept", "application/json, text/plain, */*")

		resp, err := httpClient.Do(req)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxAPIResponseBytes))
		_ = resp.Body.Close()
		cancel()

		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return CatalogPage{}, fmt.Errorf("HTTP %d", resp.StatusCode)
		}

		cleaned := bytes.TrimSpace(bytes.TrimPrefix(body, []byte{0xEF, 0xBB, 0xBF}))
		if len(cleaned) == 0 || cleaned[0] != '{' {
			return CatalogPage{}, errors.New("返回非 JSON（可能被拦截或接口失效）")
		}

		var parsed struct {
			Page      FlexString   `json:"page"`
			PageCount FlexString   `json:"pagecount"`
			Total     FlexString   `json:"total"`
			List      []rawCMSItem `json:"list"`
		}
		if err := json.Unmarshal(cleaned, &parsed); err != nil {
			return CatalogPage{}, fmt.Errorf("JSON 解析失败: %w", err)
		}
		if parsed.List == nil {
			return CatalogPage{}, errors.New("响应缺少 list 数组")
		}

		items := make([]SearchResult, 0, len(parsed.List))
		for _, raw := range parsed.List {
			items = append(items, mapItem(raw, src))
		}
		curPage, _ := strconv.Atoi(strings.TrimSpace(string(parsed.Page)))
		if curPage <= 0 {
			curPage = page
		}
		pageCount, _ := strconv.Atoi(strings.TrimSpace(string(parsed.PageCount)))
		if pageCount <= 0 && len(items) > 0 {
			pageCount = curPage
		}
		total, _ := strconv.Atoi(strings.TrimSpace(string(parsed.Total)))

		return CatalogPage{
			Items:      items,
			Page:       curPage,
			PageCount:  max(0, pageCount),
			Total:      max(0, total),
			SourceID:   src.ID,
			SourceName: src.Name,
			CategoryID: categoryID,
		}, nil
	}

	if lastErr == nil {
		lastErr = errors.New("请求失败")
	}
	return CatalogPage{}, lastErr
}
