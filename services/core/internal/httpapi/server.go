// Package httpapi wires the HTTP surface of the core service.
//
// Only operational endpoints exist for now. Business endpoints are added per module
// and must call authz.Require before touching any case, document or conversation.
package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

const (
	maxBodyBytes     = 1 << 20 // 1 MiB default request body limit
	readinessTimeout = 2 * time.Second
)

// Check is a named readiness probe, for example the database or the authorization backend.
type Check struct {
	Name string
	Fn   func(ctx context.Context) error
}

// NewHandler returns the root handler with baseline protections applied.
func NewHandler(checks ...Check) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", readyz(checks))
	return securityHeaders(limitBody(mux))
}

func readyz(checks []Check) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), readinessTimeout)
		defer cancel()

		var failed []string
		for _, c := range checks {
			if err := c.Fn(ctx); err != nil {
				failed = append(failed, c.Name)
			}
		}
		if len(failed) > 0 {
			// Report which checks failed, never why: error text can leak internals.
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "unavailable", "failed": failed})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "ready"})
	}
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "no-store")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		// HSTS and TLS are terminated and enforced at the edge gateway.
		next.ServeHTTP(w, r)
	})
}

func limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
