package devpulse

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTrackEventAndReleaseSession(t *testing.T) {
	var requests []struct {
		path string
		body map[string]any
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer r.Body.Close()
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode request body: %v", err)
		}
		requests = append(requests, struct {
			path string
			body map[string]any
		}{path: r.URL.Path, body: body})
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	client := New(Config{APIKey: "dp_live_test", Endpoint: srv.URL, Release: "v1.2.0", CommitSHA: "abc123"})
	if err := client.TrackEvent("checkout_started", "", ""); err != nil {
		t.Fatalf("TrackEvent failed: %v", err)
	}
	if err := client.TrackReleaseSession("", "", 0); err != nil {
		t.Fatalf("TrackReleaseSession failed: %v", err)
	}

	if len(requests) != 2 {
		t.Fatalf("expected 2 requests, got %d", len(requests))
	}
	event := requests[0]
	if event.path != "/api/v1/analytics" || event.body["project"] != "dp_live_test" || event.body["eventName"] != "checkout_started" || event.body["path"] != "/" || event.body["sourceType"] != "app" {
		t.Fatalf("unexpected event request: %#v", event)
	}
	release := requests[1]
	if release.path != "/api/v1/releases" || release.body["apiKey"] != "dp_live_test" || release.body["version"] != "v1.2.0" || release.body["commitSha"] != "abc123" || release.body["sessions"] != float64(1) {
		t.Fatalf("unexpected release request: %#v", release)
	}
}

func TestCaptureAndRecoverMiddleware(t *testing.T) {
	var received bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = true
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	client := New(Config{APIKey: "dp_live_test", Endpoint: srv.URL, Release: "v1.0.0", ScrubPII: true})
	handler := client.RecoverMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		panic("token Bearer secret123 user@example.com failed")
	}))

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/checkout", nil)
	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", rr.Code)
	}
	if !received {
		t.Fatalf("expected crash payload to be delivered")
	}
	redacted := RedactPII("Authorization: Bearer abc.def user@example.com")
	if strings.Contains(redacted, "abc.def") || strings.Contains(redacted, "user@example.com") {
		t.Fatalf("expected PII redaction, got %q", redacted)
	}
}
