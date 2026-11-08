package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/redis/go-redis/v9"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/auth"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/hub"
)

// 这些测试连真实 Redis（TEST_REDIS_URL 或 GATEWAY_TEST_REDIS_URL），没有就跳过。
type fixture struct {
	t    *testing.T
	rdb  *redis.Client
	node string
	priv ed25519.PrivateKey
	srv  *Server
	ts   *httptest.Server
	h    *hub.Hub
	stop context.CancelFunc
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	url := os.Getenv("GATEWAY_TEST_REDIS_URL")
	if url == "" {
		url = os.Getenv("TEST_REDIS_URL")
	}
	if url == "" {
		t.Skip("没有 TEST_REDIS_URL，跳过网关集成测试")
	}
	opts, err := redis.ParseURL(url)
	if err != nil {
		t.Fatal(err)
	}
	opts.DB = 15 // 与开发环境（DB 0，api 在消费上行流）隔开
	rdb := redis.NewClient(opts)
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("Redis 不可用：%v", err)
	}
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	keys, _ := auth.ParsePublicKeys("k1:" + base64.RawURLEncoding.EncodeToString(pub))
	node := "test-" + hub.NewID()
	store := hub.NewStore(rdb, node)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := hub.New(store, log)
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) }))
	srv := New(Config{Version: "test", APIURL: api.URL, HeartbeatSeconds: 1, SendQueue: 4}, auth.NewTokenVerifier(keys, store), log, h)
	ts := httptest.NewServer(srv.Handler())
	ctx, stop := context.WithCancel(context.Background())
	go h.Run(ctx)
	time.Sleep(100 * time.Millisecond) // 等订阅生效
	f := &fixture{t: t, rdb: rdb, node: node, priv: priv, srv: srv, ts: ts, h: h, stop: stop}
	t.Cleanup(func() { stop(); ts.Close(); api.Close(); _ = rdb.Close() })
	return f
}

func (f *fixture) token(device, cred string, ttl time.Duration) string {
	enc := func(v any) string {
		raw, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	input := enc(map[string]string{"alg": "EdDSA", "kid": "k1"}) + "." +
		enc(map[string]any{"sub": device, "tid": "tenant-1", "pid": "p", "sid": "s", "cid": cred, "exp": time.Now().Add(ttl).Unix()})
	return input + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(f.priv, []byte(input)))
}

func (f *fixture) dial(token string) (*websocket.Conn, *http.Response, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	url := "ws" + strings.TrimPrefix(f.ts.URL, "http") + "/v1/device/connect"
	return websocket.Dial(ctx, url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
}

type msg struct {
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

func read(t *testing.T, c *websocket.Conn) msg {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, data, err := c.Read(ctx)
	if err != nil {
		t.Fatalf("读消息失败：%v", err)
	}
	var m msg
	_ = json.Unmarshal(data, &m)
	return m
}

func send(t *testing.T, c *websocket.Conn, typ string, payload any) {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"v": 1, "id": hub.NewID(), "type": typ, "ts": time.Now().UTC().Format(time.RFC3339), "payload": payload})
	if err := c.Write(context.Background(), websocket.MessageText, raw); err != nil {
		t.Fatal(err)
	}
}

// uplinks 读上行流里本设备的条目种类（按顺序）。
func (f *fixture) uplinks(device string) []string {
	entries, _ := f.rdb.XRange(context.Background(), hub.UplinkStream, "-", "+").Result()
	var kinds []string
	for _, e := range entries {
		if e.Values["deviceId"] == device && e.Values["node"] == f.node {
			kinds = append(kinds, e.Values["kind"].(string))
		}
	}
	return kinds
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for i := 0; i < 50; i++ {
		if ok() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("等待超时：%s", what)
}

func closeCode(t *testing.T, c *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := c.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func TestSessionLifecycle(t *testing.T) {
	f := newFixture(t)
	device := "dev-" + hub.NewID()
	c, _, err := f.dial(f.token(device, "cred-"+device, time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	hello := read(t, c)
	if hello.Type != "hello" || !strings.Contains(string(hello.Payload), `"heartbeatSeconds":1`) {
		t.Fatalf("hello = %+v", hello)
	}
	if route, _ := f.rdb.Get(context.Background(), hub.RouteKey(device)).Result(); route != f.node {
		t.Fatalf("路由 = %q，应为本节点", route)
	}

	send(t, c, "heartbeat", map[string]any{"seq": 1, "uptimeSeconds": 10, "network": map[string]any{"type": "wifi", "signal": 70, "ip": "10.0.0.9"}, "appVersion": "0.3.0"})
	// api 经 Redis 下发一条指令
	cmd := json.RawMessage(`{"v":1,"id":"x","type":"command","ts":"t","payload":{"commandId":"c1","kind":"reboot","params":{}}}`)
	if err := f.h.Store().Publish(context.Background(), f.node, hub.NodeMessage{Op: "command", DeviceID: device, Envelope: cmd}); err != nil {
		t.Fatal(err)
	}
	if m := read(t, c); m.Type != "command" || !strings.Contains(string(m.Payload), `"commandId":"c1"`) {
		t.Fatalf("应收到指令，实际 %+v", m)
	}
	send(t, c, "command.ack", map[string]any{"commandId": "c1", "phase": "succeeded", "error": nil, "result": nil})
	waitFor(t, "上行流里有 online / heartbeat / ack", func() bool {
		k := strings.Join(f.uplinks(device), ",")
		return k == "online,heartbeat,ack"
	})

	// 吊销踢下线
	_ = f.h.Store().Publish(context.Background(), f.node, hub.NodeMessage{Op: "kick", DeviceID: device, CloseCode: 4403, Reason: "revoked"})
	if code := closeCode(t, c); code != 4403 {
		t.Fatalf("踢下线关闭码 = %d", code)
	}
	waitFor(t, "离线上报且路由删除", func() bool {
		n, _ := f.rdb.Exists(context.Background(), hub.RouteKey(device)).Result()
		k := f.uplinks(device)
		return n == 0 && len(k) > 0 && k[len(k)-1] == "offline"
	})
}

func TestRejections(t *testing.T) {
	f := newFixture(t)
	device := "dev-" + hub.NewID()
	if _, res, err := f.dial(f.token(device, "c", -time.Second)); err == nil || res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("过期令牌应 401：%v", err)
	}
	cred := "cred-" + device
	f.rdb.Set(context.Background(), "zj:dev:revoked:"+cred, "1", time.Minute)
	if _, res, err := f.dial(f.token(device, cred, time.Hour)); err == nil || res.StatusCode != http.StatusForbidden {
		t.Fatalf("吊销凭据应 403：%v", err)
	}
}

func TestReplaceTimeoutAndProtocolErrors(t *testing.T) {
	f := newFixture(t)
	device := "dev-" + hub.NewID()
	tok := f.token(device, "c-"+device, time.Hour)
	first, _, err := f.dial(tok)
	if err != nil {
		t.Fatal(err)
	}
	read(t, first)
	second, _, err := f.dial(tok)
	if err != nil {
		t.Fatal(err)
	}
	read(t, second)
	if code := closeCode(t, first); code != 4409 {
		t.Fatalf("被顶替的连接关闭码 = %d", code)
	}
	// 不发心跳：3 个周期（3 秒）后 4408
	if code := closeCode(t, second); code != 4408 {
		t.Fatalf("心跳超时关闭码 = %d", code)
	}

	third, _, err := f.dial(tok)
	if err != nil {
		t.Fatal(err)
	}
	read(t, third)
	_ = third.Write(context.Background(), websocket.MessageText, []byte(`{"v":1,"id":"a","type":"nope","payload":{}}`))
	if m := read(t, third); m.Type != "error" {
		t.Fatalf("应先收到 error 消息：%+v", m)
	}
	if code := closeCode(t, third); code != 4400 {
		t.Fatalf("协议错误关闭码 = %d", code)
	}
}

func TestDrain(t *testing.T) {
	f := newFixture(t)
	device := "dev-" + hub.NewID()
	c, _, err := f.dial(f.token(device, "c-"+device, time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	read(t, c)
	if res, _ := get(t, f.ts.URL+"/readyz", nil); res.StatusCode != http.StatusOK {
		t.Fatalf("readyz = %d", res.StatusCode)
	}
	f.srv.Drain(10, 0)
	if code := closeCode(t, c); code != 1012 {
		t.Fatalf("优雅关闭关闭码 = %d", code)
	}
	if res, _ := get(t, f.ts.URL+"/readyz", nil); res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("排空后 readyz 应 503，实际 %d", res.StatusCode)
	}
	if _, res, err := f.dial(f.token(device, "c-"+device, time.Hour)); err == nil || res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("排空后新连接应 503：%v", err)
	}
}

func TestRateLimiter(t *testing.T) {
	l := newRateLimiter(3)
	ok := 0
	for i := 0; i < 10; i++ {
		if l.allow() {
			ok++
		}
	}
	if ok != 3 {
		t.Fatalf("令牌桶放行 %d 个，应为 3", ok)
	}
}

// 凭据轮换：在线会话用新凭据的令牌续期不断线；离线补报事件写进上行流；拿已吊销的旧凭据令牌续期被 4401 断开。
func TestRotatedCredentialRefresh(t *testing.T) {
	f := newFixture(t)
	device := "dev-" + hub.NewID()
	oldCred, newCred := "cred-old-"+device, "cred-new-"+device
	c, _, err := f.dial(f.token(device, oldCred, time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if hello := read(t, c); hello.Type != "hello" {
		t.Fatalf("hello = %+v", hello)
	}
	// api 轮换成功：旧凭据进吊销表，终端用新凭据换的令牌续期
	if err := f.rdb.Set(context.Background(), "zj:dev:revoked:"+oldCred, "1", time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	send(t, c, "auth.refresh", map[string]any{"token": f.token(device, newCred, time.Hour)})
	send(t, c, "event", map[string]any{"kind": "offlineSummary", "level": "info", "message": "离线补报", "data": map[string]any{"samples": []any{}}})
	waitFor(t, "上行流里有 online / event（续期没有断线）", func() bool {
		return strings.Join(f.uplinks(device), ",") == "online,event"
	})
	send(t, c, "auth.refresh", map[string]any{"token": f.token(device, oldCred, time.Hour)})
	if code := closeCode(t, c); code != 4401 {
		t.Fatalf("旧凭据续期关闭码 = %d，应为 4401", code)
	}
}
