package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/assistsig"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/auth"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/hub"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/protocol"
)

// 关闭码（与契约 DEVICE_CLOSE_CODES 一致）。
const (
	closeProtocol  = 4400
	closeToken     = 4401
	closeHeartbeat = 4408
	maxFrameBytes  = 256 << 10
	// 通话信令按会话限流：每秒 20 条、突发 40（一次协商的候选通常十几条）；超出丢弃并计数，不断开
	signalRate  = 20
	signalBurst = 40
)

// envelope 是收到的消息信封；payload 延后按 type 解码。
type envelope struct {
	V       int             `json:"v"`
	ID      string          `json:"id"`
	Type    string          `json:"type"`
	TS      string          `json:"ts"`
	Payload json.RawMessage `json:"payload"`
}

type session struct {
	s       *Server
	ws      *websocket.Conn
	device  auth.Device
	id      string
	out     chan []byte
	done    chan struct{}
	once    sync.Once
	expires atomic.Int64
	seen    atomic.Int64 // 最近一次收到任何帧（UnixMilli）
	timeout time.Duration
	reason  atomic.Value
	// 通话信令限流（只在读协程里用）：令牌桶 + 被丢条数，日志每秒最多一条
	sigLimit   *rateLimiter
	sigDropped int64
	sigLogged  time.Time
}

func (c *session) DeviceID() string { return c.device.DeviceID }

// Send 非阻塞：队列满返回 false（背压）。
func (c *session) Send(frame []byte) bool {
	select {
	case <-c.done:
		return false
	case c.out <- frame:
		return true
	default:
		return false
	}
}

// Close 可在任意协程调用，只生效一次。
func (c *session) Close(code int, reason string) {
	c.once.Do(func() {
		close(c.done)
		go func() { _ = c.ws.Close(websocket.StatusCode(code), reason) }()
	})
}

func (s *Server) serveSession(w http.ResponseWriter, r *http.Request, device auth.Device) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:       []string{"zhijing.v1"},
		InsecureSkipVerify: true, // 终端不是浏览器，没有 Origin 可校验；身份靠令牌
	})
	if err != nil {
		return
	}
	ws.SetReadLimit(maxFrameBytes)
	c := &session{s: s, ws: ws, device: device, id: hub.NewID(), out: make(chan []byte, s.cfg.SendQueue), done: make(chan struct{}),
		sigLimit: newBucket(signalRate, signalBurst)}
	c.expires.Store(device.ExpiresAt.Unix())
	c.seen.Store(time.Now().UnixMilli())
	c.timeout = time.Duration(3*s.cfg.HeartbeatSeconds) * time.Second
	s.conns.Add(1)
	defer s.conns.Add(-1)

	ctx, cancel := context.WithCancel(s.ctx)
	defer cancel()
	if err := s.hub.Register(ctx, c, device.TenantID); err != nil {
		s.log.Warn("登记连接失败", "device_id", device.DeviceID, "err", err)
		c.Close(1011, "registry unavailable")
		return
	}
	reason := "closed"
	defer func() {
		if r, ok := c.reason.Load().(string); ok {
			reason = r
		}
		s.hub.Unregister(context.WithoutCancel(ctx), c, device.TenantID, reason)
	}()

	hello, _ := json.Marshal(protocol.DeviceHello{
		SessionID:        c.id,
		ServerTime:       nowISO(),
		HeartbeatSeconds: int64(s.cfg.HeartbeatSeconds),
		TokenExpiresAt:   device.ExpiresAt.UTC().Format(time.RFC3339),
	})
	c.Send(frame("hello", hello))

	go c.writeLoop(ctx)
	go c.watch(ctx)

	// 读不设超时（coder/websocket 的读上下文一取消就直接断开 TCP，发不出关闭帧）；心跳超时由 watch 判定后正常关闭
	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			if _, set := c.reason.Load().(string); !set {
				if websocket.CloseStatus(err) != -1 {
					reason = "client_closed"
				} else if !errors.Is(err, context.Canceled) {
					reason = "connection_lost"
				}
			}
			c.Close(1000, reason)
			return
		}
		c.seen.Store(time.Now().UnixMilli())
		s.messages.Add(1)
		if code, msg := c.handle(ctx, data); code != 0 {
			reason = msg
			errPayload, _ := json.Marshal(protocol.DeviceErrorPayload{Code: msg, Message: msg, CloseCode: ptr(int64(code))})
			c.Send(frame("error", errPayload))
			time.Sleep(50 * time.Millisecond)
			c.Close(code, msg)
			return
		}
	}
}

// handle 处理一条上行消息；返回非 0 关闭码表示要断开。
func (c *session) handle(ctx context.Context, data []byte) (int, string) {
	var env envelope
	if err := json.Unmarshal(data, &env); err != nil || env.V != 1 || env.ID == "" {
		return closeProtocol, "bad_envelope"
	}
	h := c.s.hub
	d := c.device
	switch protocol.DeviceMessageType(env.Type) {
	case protocol.DeviceMessageTypeHeartbeat:
		var hb protocol.DeviceHeartbeatPayload
		if err := json.Unmarshal(env.Payload, &hb); err != nil {
			return closeProtocol, "bad_heartbeat"
		}
		_ = h.Store().RefreshRoute(ctx, d.DeviceID)
		// 心跳写失败只计数（下一次心跳会再带上最新状态）
		_ = h.Uplink(ctx, "heartbeat", d.DeviceID, d.TenantID, env.Payload)
	case protocol.DeviceMessageTypeCommandAck:
		var ack protocol.DeviceCommandAck
		if err := json.Unmarshal(env.Payload, &ack); err != nil || ack.CommandID == "" {
			return closeProtocol, "bad_ack"
		}
		// 回执必须写进去：失败重试 3 次
		for i := 0; i < 3; i++ {
			if h.Uplink(ctx, "ack", d.DeviceID, d.TenantID, env.Payload) == nil {
				break
			}
			time.Sleep(time.Duration(100*(i+1)) * time.Millisecond)
		}
	case protocol.DeviceMessageTypeAuthRefresh:
		var refresh protocol.DeviceAuthRefresh
		if err := json.Unmarshal(env.Payload, &refresh); err != nil {
			return closeProtocol, "bad_refresh"
		}
		var next auth.Device
		var err error
		if fresh, ok := c.s.auth.(auth.FreshAuthenticator); ok {
			next, err = fresh.AuthenticateFresh(ctx, refresh.Token)
		} else {
			next, err = c.s.auth.Authenticate(ctx, refresh.Token)
		}
		if err != nil || next.DeviceID != d.DeviceID {
			return closeToken, "token_invalid"
		}
		// 凭据轮换后终端用新凭据签的令牌续期：会话不断线，改记新凭据（旧凭据已进吊销表）
		if next.CredentialID != d.CredentialID {
			c.s.log.Info("会话已换用轮换后的凭据", "device_id", d.DeviceID)
			c.device.CredentialID = next.CredentialID
		}
		c.expires.Store(next.ExpiresAt.Unix())
	case protocol.DeviceMessageTypeEvent:
		var ev struct {
			Kind string `json:"kind"`
		}
		_ = json.Unmarshal(env.Payload, &ev)
		if ev.Kind != string(protocol.DeviceEventKindOfflineSummary) &&
			ev.Kind != string(protocol.DeviceEventKindUsageBatch) {
			_ = h.Uplink(ctx, "event", d.DeviceID, d.TenantID, env.Payload)
			break
		}
		// 离线心跳补报与互动事件批量上报都只发一次（终端发完即清本地队列）：与回执一样重试 3 次
		for i := 0; i < 3; i++ {
			if h.Uplink(ctx, "event", d.DeviceID, d.TenantID, env.Payload) == nil {
				break
			}
			time.Sleep(time.Duration(100*(i+1)) * time.Millisecond)
		}
	case protocol.DeviceMessageTypeAssistRaise:
		// 现场求助：只校验最少字段（完整校验在 api，按契约），必须写进去——与回执一样重试 3 次。
		// 写失败时终端收不到 assist.ack，会留在本地排队里重发（同一本地去重键，api 只建一次单）。
		var raise protocol.AssistRaisePayload
		if err := json.Unmarshal(env.Payload, &raise); err != nil || raise.LocalID == "" || raise.Reason == "" || raise.RaisedAt == "" {
			return closeProtocol, "bad_assist"
		}
		for i := 0; i < 3; i++ {
			if h.Uplink(ctx, "assist", d.DeviceID, d.TenantID, env.Payload) == nil {
				break
			}
			time.Sleep(time.Duration(100*(i+1)) * time.Millisecond)
		}
	case protocol.DeviceMessageTypeAssistSignal:
		// 通话信令：结构不对（缺单号 / 通话 ID、种类或媒体不在契约里）是终端的协议错误，按 4400 断开；
		// 过大或超出会话限流只丢弃并计数（不断开，求助通道比一条信令重要）。日志绝不带 data（SDP）。
		sig, err := assistsig.Validate(env.Payload)
		switch {
		case errors.Is(err, assistsig.ErrTooLarge):
			c.dropSignal("too_large", "", len(env.Payload))
		case err != nil:
			return closeProtocol, "bad_signal"
		case !c.sigLimit.allow():
			c.dropSignal("rate_limited", string(sig.Kind), len(env.Payload))
		default:
			_ = h.Uplink(ctx, "signal", d.DeviceID, d.TenantID, env.Payload)
		}
	default:
		// assist.ack / assist.reply 只有下行，终端发上来按未知类型处理
		return closeProtocol, "unknown_type"
	}
	return 0, ""
}

func (c *session) writeLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.done:
			return
		case f := <-c.out:
			wctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			err := c.ws.Write(wctx, websocket.MessageText, f)
			cancel()
			if err != nil {
				c.Close(1011, "write_failed")
				return
			}
		}
	}
}

// watch 每秒检查：令牌到期仍未续期以 4401 断开（终端重新换令牌后重连）；3 个心跳周期没有任何帧以 4408 断开。
func (c *session) watch(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.done:
			return
		case now := <-t.C:
			if now.Unix() >= c.expires.Load() {
				c.reason.Store("token_expired")
				c.Close(closeToken, "token_expired")
				return
			}
			if now.Sub(time.UnixMilli(c.seen.Load())) > c.timeout {
				c.reason.Store("heartbeat_timeout")
				c.Close(closeHeartbeat, "heartbeat_timeout")
				return
			}
		}
	}
}

// dropSignal 丢一条上行信令：计数，日志每秒最多一条（带累计条数），不记内容。
func (c *session) dropSignal(why, kind string, size int) {
	m := &c.s.hub.M
	if why == "rate_limited" {
		m.SignalRateLimited.Add(1)
	} else {
		m.SignalRejected.Add(1)
	}
	c.sigDropped++
	if now := time.Now(); now.Sub(c.sigLogged) >= time.Second {
		c.sigLogged = now
		c.s.log.Warn("通话信令已丢弃", "device_id", c.device.DeviceID, "why", why, "kind", kind, "bytes", size, "dropped_total", c.sigDropped)
	}
}

// frame 包一条网关 → 终端的消息信封。
func frame(typ string, payload json.RawMessage) []byte {
	raw, _ := json.Marshal(map[string]any{"v": 1, "id": hub.NewID(), "type": typ, "ts": nowISO(), "payload": payload})
	return raw
}

func nowISO() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

func ptr[T any](v T) *T { return &v }

// rateLimiter 是令牌桶（每秒 rate 个，桶容量 burst）：节点级连接限流与会话级信令限流共用。
type rateLimiter struct {
	mu     sync.Mutex
	rate   float64
	burst  float64
	tokens float64
	last   time.Time
}

func newRateLimiter(rate int) *rateLimiter { return newBucket(rate, rate) }

func newBucket(rate, burst int) *rateLimiter {
	return &rateLimiter{rate: float64(rate), burst: float64(burst), tokens: float64(burst), last: time.Now()}
}

func (l *rateLimiter) allow() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	l.tokens = min(l.burst, l.tokens+now.Sub(l.last).Seconds()*l.rate)
	l.last = now
	if l.tokens < 1 {
		return false
	}
	l.tokens--
	return true
}
