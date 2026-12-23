package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strings"
)

const base58Alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

var base58Index = func() [128]int {
	var tbl [128]int
	for i := range tbl {
		tbl[i] = -1
	}
	for i := 0; i < len(base58Alphabet); i++ {
		tbl[base58Alphabet[i]] = i
	}
	return tbl
}()

// FetchUpstream downloads and parses an external source configuration URL.
func FetchUpstream(ctx context.Context, client *http.Client, targetURL string) ([]VideoSource, error) {
	if !IsHTTPURL(targetURL) {
		return nil, errors.New("外部链接必须是合法的 http(s) URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json, text/plain, */*")
	req.Header.Set("User-Agent", "vodhub/2.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("拉取外部链接失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("拉取外部链接失败: HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}
	return ParseSourcesPayload(body)
}

// ParseSourcesPayload parses vodhub v1 bundles, ordered `api_site` objects,
// generic source JSON arrays, and Base58-encoded subscription payloads.
func ParseSourcesPayload(raw []byte) ([]VideoSource, error) {
	cleaned := stripBOMAndSpace(raw)
	if len(cleaned) == 0 {
		return nil, errors.New("配置内容为空")
	}

	if cleaned[0] != '{' && cleaned[0] != '[' {
		decoded, err := decodeBase58(string(cleaned))
		if err != nil {
			return nil, errors.New("无法解析配置内容（需为合法 JSON 或 Base58 订阅文本）")
		}
		cleaned = stripBOMAndSpace(decoded)
		if len(cleaned) == 0 || (cleaned[0] != '{' && cleaned[0] != '[') {
			return nil, errors.New("无法解析配置内容（需为合法 JSON 或 Base58 订阅文本）")
		}
	}

	var (
		parsed []VideoSource
		err    error
	)
	if cleaned[0] == '[' {
		parsed, err = parseSourceArray(cleaned)
	} else {
		var envelope map[string]json.RawMessage
		if err = json.Unmarshal(cleaned, &envelope); err != nil {
			return nil, fmt.Errorf("JSON 格式无效: %w", err)
		}
		if rawSources, ok := envelope["sources"]; ok {
			trimmedSources := stripBOMAndSpace(rawSources)
			if len(trimmedSources) > 0 && trimmedSources[0] == '[' {
				parsed, err = parseSourceArray(trimmedSources)
			} else {
				return nil, errors.New("sources 字段必须为数组")
			}
		} else if rawAPISite, ok := envelope["api_site"]; ok {
			trimmedSite := stripBOMAndSpace(rawAPISite)
			if len(trimmedSite) > 0 && trimmedSite[0] == '{' {
				parsed, err = parseAPISiteOrdered(trimmedSite)
			} else {
				return nil, errors.New("api_site 字段必须为对象")
			}
		} else {
			return nil, errors.New("未找到有效的视频源字段（支持 sources 或 api_site）")
		}
	}
	if err != nil {
		return nil, err
	}

	normalized := NormalizeList(parsed)
	if len(normalized) == 0 {
		return nil, errors.New("未解析出有效视频源")
	}
	return normalized, nil
}

func parseSourceArray(raw []byte) ([]VideoSource, error) {
	var items []struct {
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
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("JSON 格式无效: %w", err)
	}

	out := make([]VideoSource, 0, len(items))
	for _, it := range items {
		api := strings.TrimSpace(firstNonEmpty(it.API, it.URL))
		detail := strings.TrimSpace(firstNonEmpty(it.Detail, it.DetailURL))
		id := strings.TrimSpace(it.ID)
		if id == "" && IsHTTPURL(api) {
			id = deriveIDFromURL(api)
		}

		enabled := true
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

		out = append(out, VideoSource{
			ID:        id,
			Name:      it.Name,
			API:       api,
			Detail:    detail,
			Enabled:   enabled,
			Weight:    it.Weight,
			Proxy:     useProxy,
			TimeoutMs: timeoutMs,
			Retries:   retries,
			Probe:     it.Probe,
		})
	}
	return out, nil
}

// parseAPISiteOrdered iterates object tokens sequentially so source order matches the input JSON.
// Optional `detail` / `detailUrl` fields are preserved and fall back to `api` at request time.
func parseAPISiteOrdered(raw []byte) ([]VideoSource, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil {
		return nil, fmt.Errorf("JSON 格式无效: %w", err)
	}
	if delim, ok := tok.(json.Delim); !ok || delim != '{' {
		return nil, errors.New("api_site 字段必须为对象")
	}

	out := make([]VideoSource, 0)
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, fmt.Errorf("JSON 格式无效: %w", err)
		}
		key, ok := keyTok.(string)
		if !ok {
			return nil, errors.New("JSON 格式无效: api_site 键必须为字符串")
		}

		var entry struct {
			Name      string `json:"name"`
			API       string `json:"api"`
			URL       string `json:"url"`
			Detail    string `json:"detail"`
			DetailURL string `json:"detailUrl"`
			Enabled   *bool  `json:"enabled"`
			Disabled  *bool  `json:"disabled"`
		}
		if err := dec.Decode(&entry); err != nil {
			return nil, fmt.Errorf("JSON 格式无效: %w", err)
		}

		id := strings.TrimSpace(key)
		enabled := true
		if entry.Enabled != nil {
			enabled = *entry.Enabled
		} else if entry.Disabled != nil {
			enabled = !*entry.Disabled
		}
		out = append(out, VideoSource{
			ID:      id,
			Name:    firstNonEmpty(strings.TrimSpace(entry.Name), id),
			API:     firstNonEmpty(strings.TrimSpace(entry.API), strings.TrimSpace(entry.URL)),
			Detail:  strings.TrimSpace(firstNonEmpty(entry.Detail, entry.DetailURL)),
			Enabled: enabled,
		})
	}

	if _, err := dec.Token(); err != nil {
		return nil, fmt.Errorf("JSON 格式无效: %w", err)
	}
	return out, nil
}

func stripBOMAndSpace(raw []byte) []byte {
	return bytes.TrimSpace(bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF}))
}

func deriveIDFromURL(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	var b strings.Builder
	b.Grow(len(host))
	for _, r := range host {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return strings.Trim(b.String(), ".-_")
}

func decodeBase58(input string) ([]byte, error) {
	var compact strings.Builder
	compact.Grow(len(input))
	for i := 0; i < len(input); i++ {
		switch input[i] {
		case ' ', '\t', '\r', '\n':
			continue
		default:
			compact.WriteByte(input[i])
		}
	}
	s := compact.String()
	if s == "" {
		return nil, errors.New("empty base58 input")
	}

	val := new(big.Int)
	radix := big.NewInt(58)
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch >= 128 {
			return nil, errors.New("invalid base58 character")
		}
		digit := base58Index[ch]
		if digit < 0 {
			return nil, errors.New("invalid base58 character")
		}
		val.Mul(val, radix)
		val.Add(val, big.NewInt(int64(digit)))
	}

	zeros := 0
	for zeros < len(s) && s[zeros] == '1' {
		zeros++
	}
	decoded := val.Bytes()
	out := make([]byte, zeros+len(decoded))
	copy(out[zeros:], decoded)
	return out, nil
}
