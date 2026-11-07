package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func newTestServer(apiURL string) *httptest.Server {
	s := New(Config{Version: "test", APIURL: apiURL}, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	return httptest.NewServer(s.Handler())
}

func get(t *testing.T, url string, header map[string]string) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, url, nil)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body := map[string]any{}
	if strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		_ = json.NewDecoder(res.Body).Decode(&body)
	}
	return res, body
}

func TestHealthz(t *testing.T) {
	ts := newTestServer("")
	defer ts.Close()
	res, body := get(t, ts.URL+"/healthz", nil)
	if res.StatusCode != http.StatusOK || body["status"] != "ok" || body["version"] != "test" {
		t.Fatalf("healthz = %d %v", res.StatusCode, body)
	}
}

func TestReadyzFollowsAPI(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	ts := newTestServer(api.URL)
	defer ts.Close()
	if res, _ := get(t, ts.URL+"/readyz", nil); res.StatusCode != http.StatusOK {
		t.Fatalf("api 可达时 readyz = %d", res.StatusCode)
	}
	api.Close()
	if res, body := get(t, ts.URL+"/readyz", nil); res.StatusCode != http.StatusServiceUnavailable || body["status"] != "not_ready" {
		t.Fatalf("api 不可达时 readyz = %d %v", res.StatusCode, body)
	}
}

func TestConnectAuthPlaceholder(t *testing.T) {
	ts := newTestServer("")
	defer ts.Close()
	res, body := get(t, ts.URL+"/v1/device/connect", nil)
	if res.StatusCode != http.StatusUnauthorized || body["code"] != "UNAUTHENTICATED" {
		t.Fatalf("无凭据 = %d %v", res.StatusCode, body)
	}
	res, body = get(t, ts.URL+"/v1/device/connect", map[string]string{"Authorization": "Bearer some-token"})
	if res.StatusCode != http.StatusNotImplemented || body["code"] != "NOT_IMPLEMENTED" {
		t.Fatalf("有凭据 = %d %v", res.StatusCode, body)
	}
}

func TestMetrics(t *testing.T) {
	ts := newTestServer("")
	defer ts.Close()
	get(t, ts.URL+"/v1/device/connect", nil)
	res, err := http.Get(ts.URL + "/metrics")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	text, _ := io.ReadAll(res.Body)
	for _, want := range []string{"zhijing_gateway_connections 0", "zhijing_gateway_connect_rejected_total 1"} {
		if !strings.Contains(string(text), want) {
			t.Fatalf("metrics 缺少 %q:\n%s", want, text)
		}
	}
}
