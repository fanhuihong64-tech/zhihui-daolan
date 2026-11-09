package hub

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/assistsig"
	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/protocol"
)

// Conn 是 hub 眼里的一条设备连接（server 包实现）。
type Conn interface {
	DeviceID() string
	// Send 非阻塞投递；发送队列满返回 false（背压，调用方断开该连接）。
	Send(frame []byte) bool
	Close(code int, reason string)
}

// Metrics 是 hub 维护的计数器。
type Metrics struct {
	Connections   atomic.Int64
	CommandsSent  atomic.Int64
	UplinkWritten atomic.Int64
	UplinkFailed  atomic.Int64
	Backpressure  atomic.Int64
	Kicked        atomic.Int64
	// 通话信令：超出会话限流丢弃的上行条数；校验不过丢弃的条数（上行过大 + 下行不合法）
	SignalRateLimited atomic.Int64
	SignalRejected    atomic.Int64
}

// Hub 是本节点的连接表 + 与 Redis 的桥。
type Hub struct {
	store *Store
	log   *slog.Logger

	mu    sync.RWMutex
	conns map[string]Conn
	M     Metrics
}

// New 创建 hub。
func New(store *Store, log *slog.Logger) *Hub {
	return &Hub{store: store, log: log, conns: map[string]Conn{}}
}

// Store 返回 Redis 存取。
func (h *Hub) Store() *Store { return h.store }

// Register 登记新连接：同一设备在本节点的旧连接以 4409 关闭；在别的节点的旧连接发 kick 过去。
func (h *Hub) Register(ctx context.Context, c Conn, tenantID string) error {
	h.mu.Lock()
	old := h.conns[c.DeviceID()]
	h.conns[c.DeviceID()] = c
	h.mu.Unlock()
	if old != nil {
		old.Close(4409, "replaced")
	} else {
		h.M.Connections.Add(1)
	}
	prev, err := h.store.ClaimRoute(ctx, c.DeviceID())
	if err != nil {
		return err
	}
	if prev != "" && prev != h.store.Node() {
		_ = h.store.Publish(ctx, prev, NodeMessage{Op: "kick", DeviceID: c.DeviceID(), CloseCode: 4409, Reason: "replaced"})
	}
	return h.Uplink(ctx, "online", c.DeviceID(), tenantID, map[string]any{})
}

// Unregister 连接结束：只有表里还是这条连接时才删路由并报离线（被顶替的旧连接不报）。
func (h *Hub) Unregister(ctx context.Context, c Conn, tenantID, reason string) {
	h.mu.Lock()
	current := h.conns[c.DeviceID()] == c
	if current {
		delete(h.conns, c.DeviceID())
		h.M.Connections.Add(-1)
	}
	h.mu.Unlock()
	if !current {
		return
	}
	if err := h.store.ReleaseRoute(ctx, c.DeviceID()); err != nil {
		h.log.Warn("删除路由失败", "device_id", c.DeviceID(), "err", err)
	}
	_ = h.Uplink(ctx, "offline", c.DeviceID(), tenantID, map[string]any{"reason": reason})
}

// Uplink 写上行流；失败计数并返回错误（回执与上下线由调用方决定是否重试）。
func (h *Hub) Uplink(ctx context.Context, kind, deviceID, tenantID string, data any) error {
	raw, err := json.Marshal(data)
	if err != nil {
		return err
	}
	err = h.store.Append(ctx, Uplink{ID: newID(), Kind: kind, DeviceID: deviceID, TenantID: tenantID, At: time.Now(), Data: raw})
	if err != nil {
		h.M.UplinkFailed.Add(1)
		return err
	}
	h.M.UplinkWritten.Add(1)
	return nil
}

// Count 返回本节点连接数。
func (h *Hub) Count() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.conns)
}

func (h *Hub) get(deviceID string) Conn {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.conns[deviceID]
}

// Deliver 处理一条节点消息。
func (h *Hub) Deliver(msg NodeMessage) {
	c := h.get(msg.DeviceID)
	if c == nil {
		return
	}
	switch msg.Op {
	case "command":
		if why := checkDownlink(msg.Envelope); why != nil {
			// api 已校验过，这里是兜底：不合法的下行信令丢弃并计数，不断开终端；日志不带内容
			h.M.SignalRejected.Add(1)
			h.log.Warn("下行通话信令不合法，已丢弃", "device_id", msg.DeviceID, "why", why.Error(), "bytes", len(msg.Envelope))
			return
		}
		if !c.Send(msg.Envelope) {
			h.M.Backpressure.Add(1)
			c.Close(4429, "backpressure")
			return
		}
		h.M.CommandsSent.Add(1)
	case "kick":
		h.M.Kicked.Add(1)
		code := msg.CloseCode
		if code == 0 {
			code = 4403
		}
		c.Close(code, msg.Reason)
	}
}

// checkDownlink 只看 assist.signal：与终端上行同一套最少校验（单号、通话 ID、种类、媒体、32 KB）；其余类型原样放行。
func checkDownlink(envelope json.RawMessage) error {
	var env struct {
		Type    string          `json:"type"`
		Payload json.RawMessage `json:"payload"`
	}
	if err := json.Unmarshal(envelope, &env); err != nil || env.Type != string(protocol.DeviceMessageTypeAssistSignal) {
		return nil
	}
	_, err := assistsig.Validate(env.Payload)
	return err
}

// Run 订阅本节点频道直到 ctx 结束。
func (h *Hub) Run(ctx context.Context) {
	sub := h.store.Subscribe(ctx)
	defer sub.Close()
	ch := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case m, ok := <-ch:
			if !ok {
				return
			}
			var msg NodeMessage
			if err := json.Unmarshal([]byte(m.Payload), &msg); err != nil {
				h.log.Warn("节点消息格式不对", "err", err)
				continue
			}
			h.Deliver(msg)
		}
	}
}

// CloseAll 优雅关闭：分批发 1012（每批 batch 条，间隔 pause），避免设备同时重连。
func (h *Hub) CloseAll(batch int, pause time.Duration) {
	h.mu.RLock()
	all := make([]Conn, 0, len(h.conns))
	for _, c := range h.conns {
		all = append(all, c)
	}
	h.mu.RUnlock()
	for i, c := range all {
		c.Close(1012, "service restart")
		if batch > 0 && (i+1)%batch == 0 && i+1 < len(all) {
			time.Sleep(pause)
		}
	}
}

// newID 生成 UUIDv7（上行条目 id，api 据此去重）。
func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	ms := uint64(time.Now().UnixMilli())
	b[0], b[1], b[2], b[3], b[4], b[5] = byte(ms>>40), byte(ms>>32), byte(ms>>24), byte(ms>>16), byte(ms>>8), byte(ms)
	b[6] = (b[6] & 0x0f) | 0x70
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

// NewID 导出给 server 生成下行消息 id。
func NewID() string { return newID() }
