package store

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func encodeBase58(input []byte) string {
	val := new(big.Int).SetBytes(input)
	radix := big.NewInt(58)
	mod := new(big.Int)
	var chars []byte
	for val.Sign() > 0 {
		val.DivMod(val, radix, mod)
		chars = append(chars, base58Alphabet[mod.Int64()])
	}
	for _, b := range input {
		if b != 0 {
			break
		}
		chars = append(chars, base58Alphabet[0])
	}
	for i, j := 0, len(chars)-1; i < j; i, j = i+1, j-1 {
		chars[i], chars[j] = chars[j], chars[i]
	}
	return string(chars)
}

func TestParseSourcesPayloadVodhubBundle(t *testing.T) {
	raw := []byte("\xef\xbb\xbf" + `{
		"version": 1,
		"exportedAt": "2026-12-23T02:30:00Z",
		"sources": [
			{
				"id": "alpha",
				"name": "Alpha 源",
				"api": "https://alpha.example/api.php/provide/vod",
				"detail": "https://alpha.example/detail/api.php/provide/vod",
				"enabled": true,
				"weight": 5000,
				"proxy": true,
				"timeoutMs": 500,
				"retries": 12
			},
			{
				"id": "beta",
				"name": "Beta 源",
				"api": "https://beta.example/api.php/provide/vod",
				"detail": "https://beta.example/api.php/provide/vod",
				"enabled": false,
				"weight": -2000,
				"timeoutMs": 999999,
				"retries": 0
			}
		]
	}`)

	got, err := ParseSourcesPayload(raw)
	if err != nil {
		t.Fatalf("ParseSourcesPayload failed: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 sources, got %d", len(got))
	}

	a := got[0]
	if a.ID != "alpha" || a.Name != "Alpha 源" || a.API != "https://alpha.example/api.php/provide/vod" || a.Detail != "https://alpha.example/detail/api.php/provide/vod" {
		t.Fatalf("unexpected source[0]: %+v", a)
	}
	if !a.Enabled || !a.Proxy || a.Weight != MaxWeight || a.TimeoutMs != MinTimeoutMs || a.Retries == nil || *a.Retries != MaxRetries {
		t.Fatalf("clamping/flags mismatch for alpha: %+v", a)
	}

	b := got[1]
	if b.Detail != "" {
		t.Fatalf("expected detail matching api to be deduplicated to empty string, got %q", b.Detail)
	}
	if b.Enabled || b.Weight != MinWeight || b.TimeoutMs != MaxTimeoutMs || b.Retries == nil || *b.Retries != 0 {
		t.Fatalf("clamping/flags mismatch for beta: %+v", b)
	}
}

func TestParseSourcesPayloadAPISiteOrdered(t *testing.T) {
	raw := []byte(`{
		"cache_time": 7200,
		"api_site": {
			"z_last": {
				"name": "Z源",
				"api": "https://z.example/api.php/provide/vod",
				"detail": "https://z.example/homepage-not-api"
			},
			"a_first": {
				"name": "A源",
				"url": "https://a.example/api.php/provide/vod",
				"detailUrl": "https://a.example/detail",
				"disabled": true
			},
			"m_mid": {
				"api": "https://m.example/api.php/provide/vod",
				"enabled": false
			}
		}
	}`)

	got, err := ParseSourcesPayload(raw)
	if err != nil {
		t.Fatalf("ParseSourcesPayload failed: %v", err)
	}
	wantIDs := []string{"z_last", "a_first", "m_mid"}
	if len(got) != len(wantIDs) {
		t.Fatalf("expected %d sources, got %d", len(wantIDs), len(got))
	}
	for i, id := range wantIDs {
		if got[i].ID != id {
			t.Fatalf("order[%d]: want %s, got %s", i, id, got[i].ID)
		}
	}
	if !got[0].Enabled || got[0].API != "https://z.example/api.php/provide/vod" || got[0].Detail != "https://z.example/homepage-not-api" {
		t.Fatalf("unexpected z_last: %+v", got[0])
	}
	if got[1].Enabled || got[1].API != "https://a.example/api.php/provide/vod" || got[1].Detail != "https://a.example/detail" {
		t.Fatalf("expected a_first disabled with url fallback and detailUrl preserved: %+v", got[1])
	}
	if got[2].Enabled || got[2].Name != "m_mid" || got[2].Detail != "" {
		t.Fatalf("expected m_mid disabled with id name fallback: %+v", got[2])
	}
}

func TestParseSourcesPayloadBase58(t *testing.T) {
	apiSite := `{"api_site":{"one":{"name":"One","api":"https://one.example/api.php/provide/vod"}}}`
	b58Site := encodeBase58([]byte(apiSite))
	got, err := ParseSourcesPayload([]byte("  " + b58Site + "\n"))
	if err != nil {
		t.Fatalf("Base58 api_site decode failed: %v", err)
	}
	if len(got) != 1 || got[0].ID != "one" || got[0].API != "https://one.example/api.php/provide/vod" {
		t.Fatalf("unexpected decoded api_site: %+v", got)
	}

	bundle := `{"version":1,"sources":[{"id":"v1","name":"V1","api":"https://v1.example/api.php/provide/vod","enabled":false}]}`
	b58Bundle := encodeBase58([]byte(bundle))
	// Wrap across lines to verify whitespace stripping in decodeBase58.
	wrapped := b58Bundle[:20] + "\n" + b58Bundle[20:]
	got2, err := ParseSourcesPayload([]byte(wrapped))
	if err != nil {
		t.Fatalf("Base58 bundle decode failed: %v", err)
	}
	if len(got2) != 1 || got2[0].ID != "v1" || got2[0].Enabled {
		t.Fatalf("unexpected decoded bundle: %+v", got2)
	}
}

func TestParseSourcesPayloadGenericArrayAndAutoID(t *testing.T) {
	raw := []byte(`[
		{
			"name": "自动ID",
			"url": "https://Sub.Demo.Example:8443/api.php/provide/vod",
			"isEnabled": false,
			"useProxy": true,
			"timeout": 4500,
			"retry": 2
		},
		{
			"id": "custom",
			"name": "新字段",
			"api": "https://new.example/api.php/provide/vod",
			"enabled": true,
			"proxy": false,
			"timeoutMs": 6000,
			"retries": 3
		}
	]`)

	got, err := ParseSourcesPayload(raw)
	if err != nil {
		t.Fatalf("ParseSourcesPayload array failed: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 sources, got %d", len(got))
	}
	if got[0].ID != "sub.demo.example" || got[0].Enabled || !got[0].Proxy || got[0].TimeoutMs != 4500 || got[0].Retries == nil || *got[0].Retries != 2 {
		t.Fatalf("unexpected legacy array item: %+v", got[0])
	}
	if got[1].ID != "custom" || !got[1].Enabled || got[1].Proxy || got[1].TimeoutMs != 6000 || got[1].Retries == nil || *got[1].Retries != 3 {
		t.Fatalf("unexpected v1 array item: %+v", got[1])
	}
}

func TestParseSourcesPayloadErrors(t *testing.T) {
	cases := []struct {
		name  string
		input string
	}{
		{"empty", "   "},
		{"malformed json", "{not json"},
		{"invalid base58", "0OIl!@#"},
		{"base58 non-json", encodeBase58([]byte("plain text not json"))},
		{"missing keys", `{"foo":"bar"}`},
		{"sources not array", `{"sources":{}}`},
		{"api_site not object", `{"api_site":[]}`},
		{"empty valid list", `{"version":1,"sources":[{"id":"","api":"ftp://invalid"}]}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseSourcesPayload([]byte(tc.input)); err == nil {
				t.Fatalf("expected error for case %q, got nil", tc.name)
			}
		})
	}
}

func TestOpenMigratesLegacySourcesJSON(t *testing.T) {
	dir := t.TempDir()
	legacy := `{
		"sources": [
			{
				"id": "disabled_src",
				"name": "关闭源",
				"url": "https://disabled.example/api.php/provide/vod",
				"detailUrl": "https://disabled.example/home",
				"isEnabled": false,
				"useProxy": true,
				"timeout": 7000,
				"retry": 2,
				"weight": 5
			},
			{
				"id": "enabled_src",
				"name": "开启源",
				"url": "https://enabled.example/api.php/provide/vod",
				"isEnabled": true
			},
			{
				"id": "implicit_off",
				"name": "未指定开关",
				"url": "https://implicit.example/api.php/provide/vod"
			}
		],
		"customUpstreamUrl": "https://sub.example/list/sources.json",
		"initialSeedDone": true,
		"updatedAt": "2026-12-01T00:00:00Z"
	}`
	filePath := filepath.Join(dir, "sources.json")
	if err := os.WriteFile(filePath, []byte(legacy), 0o600); err != nil {
		t.Fatalf("write legacy file: %v", err)
	}

	s, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	sources := s.List()
	if len(sources) != 3 {
		t.Fatalf("expected 3 migrated sources, got %d", len(sources))
	}
	if sources[0].API != "https://disabled.example/api.php/provide/vod" || sources[0].Detail != "https://disabled.example/home" || sources[0].Enabled || !sources[0].Proxy || sources[0].TimeoutMs != 7000 || sources[0].Retries == nil || *sources[0].Retries != 2 || sources[0].Weight != 5 {
		t.Fatalf("unexpected migrated disabled_src: %+v", sources[0])
	}
	if !sources[1].Enabled {
		t.Fatalf("expected enabled_src to stay enabled: %+v", sources[1])
	}
	if sources[2].Enabled {
		t.Fatalf("expected implicit_off to default to false: %+v", sources[2])
	}

	subs := s.Subscriptions()
	if len(subs) != 1 || subs[0].URL != "https://sub.example/list/sources.json" || subs[0].Name != "sub.example/sources.json" {
		t.Fatalf("unexpected migrated subscriptions: %+v", subs)
	}

	// Verify persisted file is upgraded to version 1 without legacy keys.
	onDisk, err := os.ReadFile(filePath)
	if err != nil {
		t.Fatalf("read persisted file: %v", err)
	}
	var rawMap map[string]any
	if err := json.Unmarshal(onDisk, &rawMap); err != nil {
		t.Fatalf("decode persisted file: %v", err)
	}
	if int(rawMap["version"].(float64)) != SchemaVersion {
		t.Fatalf("expected version %d on disk, got %v", SchemaVersion, rawMap["version"])
	}
	if _, hasOld := rawMap["customUpstreamUrl"]; hasOld {
		t.Fatalf("legacy customUpstreamUrl should be removed after migration")
	}

	// Re-open must read back identically.
	s2, err := Open(dir)
	if err != nil {
		t.Fatalf("re-Open failed: %v", err)
	}
	if len(s2.List()) != 3 || s2.List()[0].Enabled || !s2.List()[1].Enabled || len(s2.Subscriptions()) != 1 {
		t.Fatalf("re-Open state mismatch: sources=%+v subs=%+v", s2.List(), s2.Subscriptions())
	}
}

func TestSaveSyncedDeleteSubscriptionAndBootstrap(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"version":1,"sources":[{"id":"seed","name":"Seed","api":"https://seed.example/api.php/provide/vod","enabled":true}]}`))
	}))
	defer srv.Close()

	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if err := s.BootstrapIfEmpty(context.Background(), srv.Client(), srv.URL+"/my-list.json", ""); err != nil {
		t.Fatalf("BootstrapIfEmpty failed: %v", err)
	}
	subs := s.Subscriptions()
	if len(subs) != 1 || subs[0].LastCount != 1 || !strings.HasSuffix(subs[0].Name, "/my-list.json") {
		t.Fatalf("unexpected bootstrap subscription: %+v", subs)
	}
	originalID := subs[0].ID

	// Upsert with custom name preserves ID and updates count & proxy.
	_, subs, err = s.SaveSynced(s.List(), &Subscription{
		Name:         "自定义名",
		URL:          srv.URL + "/my-list.json",
		Proxy:        true,
		LastSyncedAt: "2026-12-23T03:00:00Z",
		LastCount:    5,
	})
	if err != nil {
		t.Fatalf("SaveSynced upsert failed: %v", err)
	}
	if len(subs) != 1 || subs[0].ID != originalID || subs[0].Name != "自定义名" || !subs[0].Proxy || subs[0].LastCount != 5 {
		t.Fatalf("unexpected upserted subscription: %+v", subs)
	}

	// Upsert with empty name keeps existing custom name.
	_, subs, err = s.SaveSynced(s.List(), &Subscription{
		URL:          srv.URL + "/my-list.json",
		Proxy:        false,
		LastSyncedAt: "2026-12-23T04:00:00Z",
		LastCount:    6,
	})
	if err != nil {
		t.Fatalf("SaveSynced second upsert failed: %v", err)
	}
	if subs[0].Name != "自定义名" || subs[0].Proxy || subs[0].LastCount != 6 {
		t.Fatalf("expected existing name preserved on empty name update: %+v", subs[0])
	}

	subs, err = s.DeleteSubscription(originalID)
	if err != nil {
		t.Fatalf("DeleteSubscription failed: %v", err)
	}
	if len(subs) != 0 {
		t.Fatalf("expected 0 subscriptions after delete, got %+v", subs)
	}
}

func TestMergeSourcesPreservesLocalFields(t *testing.T) {
	retries := 3
	probe := &ProbeInfo{Status: ProbeOK, Message: "ok", CheckedAt: "2026-12-23T00:00:00Z"}
	existing := []VideoSource{
		{
			ID:        "a",
			Name:      "本地自定义名称",
			API:       "https://old.example/api.php/provide/vod",
			Enabled:   false,
			Weight:    20,
			Proxy:     true,
			TimeoutMs: 12000,
			Retries:   &retries,
			Probe:     probe,
		},
	}
	incoming := []VideoSource{
		{
			ID:      "a",
			Name:    "外部名称",
			API:     "https://new.example/api.php/provide/vod",
			Detail:  "https://new.example/detail/api.php/provide/vod",
			Enabled: true,
			Weight:  0,
			Proxy:   false,
		},
		{
			ID:      "b",
			Name:    "新增源",
			API:     "https://b.example/api.php/provide/vod",
			Enabled: true,
		},
	}

	merged, added, updated := MergeSources(existing, incoming, "merge")
	if added != 1 || updated != 1 || len(merged) != 2 {
		t.Fatalf("unexpected merge stats: added=%d updated=%d len=%d", added, updated, len(merged))
	}
	a := merged[0]
	if a.API != "https://new.example/api.php/provide/vod" || a.Detail != "https://new.example/detail/api.php/provide/vod" {
		t.Fatalf("expected API and Detail updated, got api=%s detail=%s", a.API, a.Detail)
	}
	if a.Name != "本地自定义名称" || a.Enabled || a.Weight != 20 || !a.Proxy || a.TimeoutMs != 12000 || a.Retries == nil || *a.Retries != 3 || a.Probe != probe {
		t.Fatalf("local fields were not preserved: %+v", a)
	}

	// Merging an entry without Detail preserves the existing Detail value.
	merged2, added2, updated2 := MergeSources(merged, []VideoSource{{
		ID:  "a",
		API: "https://new.example/api.php/provide/vod",
	}}, "merge")
	if added2 != 0 || updated2 != 0 || merged2[0].Detail != "https://new.example/detail/api.php/provide/vod" {
		t.Fatalf("expected existing Detail preserved when incoming omits it: added=%d updated=%d detail=%q", added2, updated2, merged2[0].Detail)
	}

	appended, addedApp, updatedApp := MergeSources(existing, incoming, "append")
	if addedApp != 1 || updatedApp != 0 || appended[0].API != "https://old.example/api.php/provide/vod" {
		t.Fatalf("unexpected append result: added=%d updated=%d first=%+v", addedApp, updatedApp, appended[0])
	}

	replaced, addedRep, updatedRep := MergeSources(existing, incoming, "replace")
	if addedRep != 2 || updatedRep != 0 || len(replaced) != 2 || replaced[0].Name != "外部名称" {
		t.Fatalf("unexpected replace result: added=%d updated=%d items=%+v", addedRep, updatedRep, replaced)
	}
}
