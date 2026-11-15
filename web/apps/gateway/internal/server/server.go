// Package server 是设备网关的 HTTP 入口：探针、指标与设备长连接（WebSocket，docs/历史/M1-实施计划.md §3.4）。
package server

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/auth"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/hub"
)

// Config 来自环境变量，见 cmd/gateway。
type Config struct {
	Version string
	// APIURL 是业务 API 的内网地址；/readyz 以它的 /healthz 可达为就绪条件。
	APIURL string
	// HeartbeatSeconds 是下发给终端的心跳间隔（有线 / Wi-Fi）；移动数据翻倍。默认 30。
	HeartbeatSeconds int
	// ConnectRate 是每秒接受的新连接上限（吸收重连风暴），默认 500。
	ConnectRate int
	// SendQueue 是每连接发送队列长度，默认 64。
	SendQueue int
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
	messages atomic.Int64
	hub      *hub.Hub
	limiter  *rateLimiter
	draining atomic.Bool
	ctx      context.Context
	cancel   context.CancelFunc
}

// New 创建网关。authn 为 nil 时使用 auth.DenyAll；h 为 nil 时长连接入口只做鉴权（M0 行为，测试用）。
func New(cfg Config, authn auth.Authenticator, log *slog.Logger, h ...*hub.Hub) *Server {
	if authn == nil {
		authn = auth.DenyAll{}
	}
	if cfg.HeartbeatSeconds <= 0 {
		cfg.HeartbeatSeconds = 30
	}
	if cfg.ConnectRate <= 0 {
		cfg.ConnectRate = 500
	}
	if cfg.SendQueue <= 0 {
		cfg.SendQueue = 64
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{cfg: cfg, auth: authn, log: log, client: &http.Client{Timeout: 2 * time.Second},
		limiter: newRateLimiter(cfg.ConnectRate), ctx: ctx, cancel: cancel}
	if len(h) > 0 {
		s.hub = h[0]
	}
	return s
}

// Drain 进入优雅关闭：/readyz 返回 503、拒绝新连接、分批断开现有连接（1012），最后结束会话上下文。
func (s *Server) Drain(batch int, pause time.Duration) {
	s.draining.Store(true)
	if s.hub != nil {
		s.hub.CloseAll(batch, pause)
		// 等关闭握手完成、各会话报完离线（最多 5 秒），再结束会话上下文
		for i := 0; i < 50 && s.conns.Load() > 0; i++ {
			time.Sleep(100 * time.Millisecond)
		}
	}
	s.cancel()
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
	apiOK := s.apiReachable(r.Context())
	checks := []map[string]any{{"name": "api", "ok": apiOK}}
	ok := apiOK && !s.draining.Load()
	if s.hub != nil {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		redisOK := s.hub.Store().Ping(ctx) == nil
		cancel()
		checks = append(checks, map[string]any{"name": "redis", "ok": redisOK})
		ok = ok && redisOK
	}
	status := http.StatusOK
	if !ok {
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, map[string]any{
		"status": map[bool]string{true: "ready", false: "not_ready"}[ok],
		"checks": checks,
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
	fmt.Fprintf(w, "# HELP zhijing_gateway_messages_received_total 收到的设备消息数\n# TYPE zhijing_gateway_messages_received_total counter\nzhijing_gateway_messages_received_total %d\n", s.messages.Load())
	if s.hub != nil {
		m := &s.hub.M
		for _, c := range []struct {
			name, help string
			v          int64
		}{
			{"zhijing_gateway_commands_sent_total", "下发给设备的指令数", m.CommandsSent.Load()},
			{"zhijing_gateway_uplink_written_total", "写入上行流的条目数", m.UplinkWritten.Load()},
			{"zhijing_gateway_uplink_failed_total", "写上行流失败次数", m.UplinkFailed.Load()},
			{"zhijing_gateway_backpressure_closed_total", "因发送队列满而断开的连接数", m.Backpressure.Load()},
			{"zhijing_gateway_kicked_total", "被吊销 / 退役 / 顶替踢下线的连接数", m.Kicked.Load()},
			{"zhijing_gateway_signal_rate_limited_total", "超出会话限流而丢弃的上行通话信令数", m.SignalRateLimited.Load()},
			{"zhijing_gateway_signal_rejected_total", "校验不过而丢弃的通话信令数（上行过大、下行不合法）", m.SignalRejected.Load()},
		} {
			fmt.Fprintf(w, "# HELP %s %s\n# TYPE %s counter\n%s %d\n", c.name, c.help, c.name, c.name, c.v)
		}
	}
}

func (s *Server) connect(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if s.draining.Load() {
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "网关正在重启，请稍后重连")
		return
	}
	if !s.limiter.allow() {
		s.rejected.Add(1)
		w.Header().Set("Retry-After", "2")
		writeError(w, http.StatusServiceUnavailable, "RATE_LIMITED", "接入过于频繁，请按退避重连")
		return
	}
	device, err := s.auth.Authenticate(r.Context(), token)
	switch {
	case errors.Is(err, auth.ErrUnauthenticated):
		s.rejected.Add(1)
		writeError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "缺少或无效的设备凭据")
		return
	case errors.Is(err, auth.ErrRevoked):
		s.rejected.Add(1)
		writeError(w, http.StatusForbidden, "DEVICE_REVOKED", "设备凭据已吊销")
		return
	case errors.Is(err, auth.ErrNotImplemented):
		s.rejected.Add(1)
		writeError(w, http.StatusNotImplemented, "NOT_IMPLEMENTED", "设备鉴权未配置")
		return
	case err != nil:
		s.rejected.Add(1)
		writeError(w, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "暂时无法校验设备凭据")
		return
	}
	if s.hub == nil {
		writeError(w, http.StatusNotImplemented, "NOT_IMPLEMENTED", "长连接未启用")
		return
	}
	s.serveSession(w, r, device)
}

// bearerToken 取 Authorization: Bearer <令牌>（兼容 M0 的 "Device " 前缀），
// 或 WebSocket 子协议 "bearer.<令牌>"（浏览器类客户端设不了请求头）。
func bearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	for _, prefix := range []string{"Bearer ", "Device "} {
		if t, ok := strings.CutPrefix(h, prefix); ok {
			return strings.TrimSpace(t)
		}
	}
	for _, p := range strings.Split(r.Header.Get("Sec-WebSocket-Protocol"), ",") {
		if t, ok := strings.CutPrefix(strings.TrimSpace(p), "bearer."); ok {
			return t
		}
	}
	return ""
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

// Hijack 透传给底层连接（WebSocket 升级需要）。
func (r *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := r.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("hijack not supported")
	}
	r.status = http.StatusSwitchingProtocols
	return h.Hijack()
}

// Unwrap 供 http.ResponseController 使用。
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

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
