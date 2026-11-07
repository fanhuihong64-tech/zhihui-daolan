// 知径设备网关。环境变量：
//
//	GATEWAY_ADDR               监听地址，默认 :8080
//	GATEWAY_API_URL            业务 API 内网地址，默认 http://localhost:3000
//	GATEWAY_REDIS_URL          Redis 地址，默认 redis://localhost:6379（与 api 同一个）
//	GATEWAY_TOKEN_PUBLIC_KEYS  设备令牌公钥 "kid:base64url,…"（api 启动日志或部署脚本给出）；不配则拒绝所有设备
//	GATEWAY_NODE_ID            节点 ID，默认主机名 + 随机后缀（多节点时必须各不相同）
//	GATEWAY_HEARTBEAT_SECONDS  下发给终端的心跳间隔，默认 30
//	GATEWAY_CONNECT_RATE       每秒接受的新连接上限，默认 500
//	LOG_LEVEL                  debug | info | warn | error，默认 info
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/auth"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/hub"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/server"
)

// version 由构建时 -ldflags "-X main.version=…" 注入。
var version = "0.0.0-dev"

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if n, err := strconv.Atoi(os.Getenv(key)); err == nil && n > 0 {
		return n
	}
	return fallback
}

// defaultNodeID 生成节点 ID：主机名 + 随机后缀。主机名取不到或是占位值（容器里常见的 "(none)"、
// "localhost"）时依次退回 HOSTNAME 环境变量、固定前缀 "gw"，避免后台显示「节点 (none)-xxxx」。
func defaultNodeID(host, envHost, suffix string) string {
	clean := func(v string) string {
		v = strings.TrimSpace(v)
		switch strings.ToLower(v) {
		case "", "(none)", "none", "localhost", "localhost.localdomain":
			return ""
		}
		var b strings.Builder
		for _, r := range v {
			if r == '.' {
				break // 只取短主机名
			}
			if r == '-' || r == '_' || (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
				b.WriteRune(r)
			}
		}
		return b.String()
	}
	name := clean(host)
	if name == "" {
		name = clean(envHost)
	}
	if name == "" {
		name = "gw"
	}
	return name + "-" + suffix
}

func main() {
	var level slog.Level
	if err := level.UnmarshalText([]byte(env("LOG_LEVEL", "info"))); err != nil {
		level = slog.LevelInfo
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level})).
		With("service", "zhijing-gateway", "version", version)

	node := env("GATEWAY_NODE_ID", "")
	if node == "" {
		host, _ := os.Hostname()
		node = defaultNodeID(host, os.Getenv("HOSTNAME"), hub.NewID()[24:])
	}
	opts, err := redis.ParseURL(env("GATEWAY_REDIS_URL", "redis://localhost:6379"))
	if err != nil {
		log.Error("GATEWAY_REDIS_URL 无效", "err", err)
		os.Exit(1)
	}
	rdb := redis.NewClient(opts)
	store := hub.NewStore(rdb, node)
	h := hub.New(store, log)

	var authn auth.Authenticator = auth.DenyAll{}
	if raw := os.Getenv("GATEWAY_TOKEN_PUBLIC_KEYS"); raw != "" {
		keys, err := auth.ParsePublicKeys(raw)
		if err != nil {
			log.Error("GATEWAY_TOKEN_PUBLIC_KEYS 无效", "err", err)
			os.Exit(1)
		}
		authn = auth.NewTokenVerifier(keys, store)
	} else {
		log.Warn("未配置 GATEWAY_TOKEN_PUBLIC_KEYS：拒绝所有设备连接")
	}

	gw := server.New(server.Config{
		Version:          version,
		APIURL:           env("GATEWAY_API_URL", "http://localhost:3000"),
		HeartbeatSeconds: envInt("GATEWAY_HEARTBEAT_SECONDS", 30),
		ConnectRate:      envInt("GATEWAY_CONNECT_RATE", 500),
	}, authn, log, h)
	srv := &http.Server{
		Addr:              env("GATEWAY_ADDR", ":8080"),
		Handler:           gw.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	subCtx, stopSub := context.WithCancel(context.Background())
	go h.Run(subCtx)
	go func() {
		log.Info("网关已启动", "addr", srv.Addr, "node", node)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("启动失败", "err", err)
			os.Exit(1)
		}
	}()
	<-ctx.Done()
	log.Info("收到退出信号：停止接入，分批断开设备连接", "connections", h.Count())
	// 长连接已被接管（hijack），http.Server.Shutdown 不会等它们：先分批断开，再关 HTTP
	gw.Drain(1000, time.Second)
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	stopSub()
	_ = rdb.Close()
}
