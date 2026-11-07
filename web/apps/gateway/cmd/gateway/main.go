// 知径设备网关（M0 骨架）。环境变量：
//
//	GATEWAY_ADDR     监听地址，默认 :8080
//	GATEWAY_API_URL  业务 API 内网地址，默认 http://localhost:3000
//	LOG_LEVEL        debug | info | warn | error，默认 info
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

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

func main() {
	var level slog.Level
	if err := level.UnmarshalText([]byte(env("LOG_LEVEL", "info"))); err != nil {
		level = slog.LevelInfo
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level})).
		With("service", "zhijing-gateway", "version", version)

	srv := &http.Server{
		Addr:              env("GATEWAY_ADDR", ":8080"),
		Handler:           server.New(server.Config{Version: version, APIURL: env("GATEWAY_API_URL", "http://localhost:3000")}, nil, log).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		log.Info("网关已启动", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("启动失败", "err", err)
			os.Exit(1)
		}
	}()
	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	log.Info("收到退出信号，正在关闭")
	_ = srv.Shutdown(shutdownCtx)
}
