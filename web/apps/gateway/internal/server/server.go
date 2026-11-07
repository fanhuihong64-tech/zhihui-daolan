// Package server 是设备网关的 HTTP 入口：探针、指标与设备长连接入口（M0 只有骨架）。
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/auth"
)

// Config 来自环境变量，见 cmd/gateway。
type Config struct {
	Version string
	// APIURL 是业务 API 的内网地址；/readyz 以它的 /healthz 可达为就绪条件。
	APIURL string
}

// Server 持有路由与计数器。
type Server struct {
	cfg      Config
	auth     auth.Authenticator
	log      *slog.Logger
	client   *http.Client
	conns    atomic.Int64
	rejected atomic.Int64
	requests atomic.Int64
}

// New 创建网关。authn 为 nil 时使用 auth.DenyAll。
func New(cfg Config, authn auth.Authenticator, log *slog.Logger) *Server {
	if authn == nil {
		authn = auth.DenyAll{}
	}
	return &Server{cfg: cfg, auth: authn, log: log, client: &http.Client{Timeout: 2 * time.Second}}
}

// Handler 返回全部路由。
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "version": s.cfg.Version})
	})
	mux.HandleFunc("GET /readyz", s.readyz)
	mux.HandleFunc("GET /metrics", s.metrics)
	// 设备长连接入口（M1：WebSocket / MQTT 5）。M0 只做鉴权占位与契约边界。
	mux.HandleFunc("GET /v1/device/connect", s.connect)
	return s.withAccessLog(mux)
}

func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	ok := s.apiReachable(r.Context())
	status := http.StatusOK
	if !ok {
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, map[string]any{
		"status": map[bool]string{true: "ready", false: "not_ready"}[ok],
		"checks": []map[string]any{{"name": "api", "ok": ok}},
	})
}

func (s *Server) apiReachable(ctx context.Context) bool {
	if s.cfg.APIURL == "" {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(s.cfg.APIURL, "/")+"/healthz", nil)
	if err != nil {
		return false
	}
	res, err := s.client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == http.StatusOK
}

// metrics 输出 Prometheus 文本格式；指标名与 api 一样用 zhijing_ 前缀、gateway 子系统。
func (s *Server) metrics(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	fmt.Fprintf(w, "# HELP zhijing_gateway_connections 当前设备长连接数\n# TYPE zhijing_gateway_connections gauge\nzhijing_gateway_connections %d\n", s.conns.Load())
	fmt.Fprintf(w, "# HELP zhijing_gateway_connect_rejected_total 被拒绝的连接请求数\n# TYPE zhijing_gateway_connect_rejected_total counter\nzhijing_gateway_connect_rejected_total %d\n", s.rejected.Load())
	fmt.Fprintf(w, "# HELP zhijing_gateway_http_requests_total HTTP 请求数\n# TYPE zhijing_gateway_http_requests_total counter\nzhijing_gateway_http_requests_total %d\n", s.requests.Load())
}

func (s *Server) connect(w http.ResponseWriter, r *http.Request) {
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Device ")
	_, err := s.auth.Authenticate(r.Context(), strings.TrimSpace(token))
	switch {
	case errors.Is(err, auth.ErrUnauthenticated):
		s.rejected.Add(1)
		writeError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "缺少或无效的设备凭据")
	case err != nil:
		s.rejected.Add(1)
		writeError(w, http.StatusNotImplemented, "NOT_IMPLEMENTED", "设备长连接随 M1 上线")
	default:
		// M1：在这里升级为长连接，注册到连接表，订阅下发。
		writeError(w, http.StatusNotImplemented, "NOT_IMPLEMENTED", "设备长连接随 M1 上线")
	}
}

func (s *Server) withAccessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		s.requests.Add(1)
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" || r.URL.Path == "/metrics" {
			return
		}
		// 与 api 一致：trace_id 沿用 traceparent / x-trace-id，不记录 Authorization
		s.log.Info("request completed",
			"trace_id", traceID(r), "method", r.Method, "path", r.URL.Path,
			"status", rec.status, "duration_ms", time.Since(start).Milliseconds())
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func traceID(r *http.Request) string {
	if tp := r.Header.Get("traceparent"); len(tp) == 55 {
		return tp[3:35]
	}
	return r.Header.Get("x-trace-id")
}

// writeError 的结构与 api 的错误响应一致（code、status、message）。
func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"code": code, "status": status, "message": message})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
