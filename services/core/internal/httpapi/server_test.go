package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func do(t *testing.T, h http.Handler, method, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func TestHealthzOKWithSecurityHeaders(t *testing.T) {
	rec := do(t, NewHandler(), http.MethodGet, "/healthz")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	for k, want := range map[string]string{
		"X-Content-Type-Options": "nosniff",
		"Cache-Control":          "no-store",
		"Referrer-Policy":        "no-referrer",
	} {
		if got := rec.Header().Get(k); got != want {
			t.Errorf("header %s = %q, want %q", k, got, want)
		}
	}
	if rec.Header().Get("Content-Security-Policy") == "" {
		t.Error("missing Content-Security-Policy")
	}
}

func TestReadyzWithoutChecksIsReady(t *testing.T) {
	if rec := do(t, NewHandler(), http.MethodGet, "/readyz"); rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
}

func TestReadyzReportsFailedCheckNamesButNotErrorText(t *testing.T) {
	secret := "password=hunter2 host=db.internal"
	h := NewHandler(
		Check{Name: "database", Fn: func(context.Context) error { return errors.New(secret) }},
		Check{Name: "cache", Fn: func(context.Context) error { return nil }},
	)
	rec := do(t, h, http.MethodGet, "/readyz")
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d", rec.Code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "database") {
		t.Errorf("failed check name missing from body: %s", body)
	}
	if strings.Contains(body, "hunter2") || strings.Contains(body, "db.internal") || strings.Contains(body, "cache") {
		t.Errorf("body leaks details or lists healthy checks: %s", body)
	}
}

func TestNonGetMethodNotAllowed(t *testing.T) {
	if rec := do(t, NewHandler(), http.MethodPost, "/healthz"); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want 405", rec.Code)
	}
}

func TestUnknownPathIsNotFound(t *testing.T) {
	if rec := do(t, NewHandler(), http.MethodGet, "/admin"); rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}
