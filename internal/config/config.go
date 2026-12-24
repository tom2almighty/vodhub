package config

import (
	"bufio"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	defaultPort            = 3000
	defaultAuthTokenTTLSec = 7 * 24 * 60 * 60
)

// Config holds bootstrap and security settings loaded from environment variables (and optional .env).
// Runtime site, access password, search, proxy, and playlist settings live in DATA_DIR/settings.json.
type Config struct {
	Port          int
	AdminPassword string
	AuthSecret    string
	AuthTokenTTL  time.Duration
	DataDir       string
	SourcesURL    string
	SourcesJSON   string
}

// Load reads an optional local .env file (without overriding existing env vars)
// and builds the validated bootstrap Config.
func Load() Config {
	loadDotEnv(".env")

	dataDir := envStr("DATA_DIR")
	if dataDir == "" {
		dataDir = filepath.Join(".", "data")
	}

	return Config{
		Port:          envInt("PORT", defaultPort),
		AdminPassword: envStr("ADMIN_PASSWORD"),
		AuthSecret:    envStr("AUTH_SECRET"),
		AuthTokenTTL:  time.Duration(envInt("AUTH_TOKEN_TTL", defaultAuthTokenTTLSec)) * time.Second,
		DataDir:       dataDir,
		SourcesURL:    envStr("SOURCES_URL"),
		SourcesJSON:   envStr("SOURCES_JSON"),
	}
}

func envStr(key string) string {
	return strings.TrimSpace(os.Getenv(key))
}

func envInt(key string, fallback int) int {
	raw := envStr(key)
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		if _, exists := os.LookupEnv(key); exists {
			continue
		}
		val := strings.TrimSpace(v)
		if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
			val = val[1 : len(val)-1]
		}
		_ = os.Setenv(key, val)
	}
	if err := scanner.Err(); err != nil {
		slog.Warn("failed to read .env file", "path", path, "error", err)
	}
}
