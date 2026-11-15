// Package hub 管理本节点的设备长连接，并通过 Redis 与 api 交换消息（docs/历史/M1-实施计划.md §5）：
//   - 路由 zj:dev:route:<设备> = <节点>（TTL 90 秒，心跳续期）；
//   - 下行：订阅 zj:gw:<节点>，api 把指令或踢下线消息发到这里；
//   - 上行：XADD zj:dev:up（上线、离线、心跳、回执、事件），api 以消费组读取。
package hub

import (
	"context"
	"encoding/json"
	"time"

	"github.com/redis/go-redis/v9"
)

// 与契约 DEVICE_REDIS_KEYS 一致。
const (
	UplinkStream    = "zj:dev:up"
	RouteTTL        = 90 * time.Second
	uplinkMaxLen    = 1_000_000
	routePrefix     = "zj:dev:route:"
	revokedPrefix   = "zj:dev:revoked:"
	nodeChannelPref = "zj:gw:"
)

// RouteKey 是设备路由键。
func RouteKey(deviceID string) string { return routePrefix + deviceID }

// NodeChannel 是节点下行频道。
func NodeChannel(node string) string { return nodeChannelPref + node }

// NodeMessage 是 api → 网关的消息（与 api modules/device/bus.ts 的 NodeMessage 一致）。
type NodeMessage struct {
	Op        string          `json:"op"`
	DeviceID  string          `json:"deviceId"`
	Envelope  json.RawMessage `json:"envelope,omitempty"`
	CloseCode int             `json:"closeCode,omitempty"`
	Reason    string          `json:"reason,omitempty"`
}

// Uplink 是写进上行流的一条（字段与 api UplinkEntry 一致）。
type Uplink struct {
	ID       string
	Kind     string
	DeviceID string
	TenantID string
	At       time.Time
	Data     []byte
}

// Store 是 hub 依赖的 Redis 操作。
type Store struct {
	rdb  *redis.Client
	node string
}

// NewStore 创建 Redis 存取。
func NewStore(rdb *redis.Client, node string) *Store { return &Store{rdb: rdb, node: node} }

// Node 返回本节点 ID。
func (s *Store) Node() string { return s.node }

// ClaimRoute 把设备路由指向本节点，返回之前的节点（空表示没有）。
func (s *Store) ClaimRoute(ctx context.Context, deviceID string) (string, error) {
	prev, err := s.rdb.SetArgs(ctx, RouteKey(deviceID), s.node, redis.SetArgs{TTL: RouteTTL, Get: true}).Result()
	if err == redis.Nil {
		return "", nil
	}
	return prev, err
}

// RefreshRoute 心跳续期（仍指向本节点时才续，避免抢回已被别的节点接管的路由）。
func (s *Store) RefreshRoute(ctx context.Context, deviceID string) error {
	return refreshScript.Run(ctx, s.rdb, []string{RouteKey(deviceID)}, s.node, int(RouteTTL/time.Millisecond)).Err()
}

// ReleaseRoute 断开时删除路由（只删指向本节点的）。
func (s *Store) ReleaseRoute(ctx context.Context, deviceID string) error {
	return releaseScript.Run(ctx, s.rdb, []string{RouteKey(deviceID)}, s.node).Err()
}

var refreshScript = redis.NewScript(`if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0`)
var releaseScript = redis.NewScript(`if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`)

// Publish 把消息发到某节点频道。
func (s *Store) Publish(ctx context.Context, node string, msg NodeMessage) error {
	raw, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	return s.rdb.Publish(ctx, NodeChannel(node), raw).Err()
}

// Subscribe 订阅本节点频道。
func (s *Store) Subscribe(ctx context.Context) *redis.PubSub {
	return s.rdb.Subscribe(ctx, NodeChannel(s.node))
}

// Append 写上行流（近似裁剪到 100 万条）。
func (s *Store) Append(ctx context.Context, u Uplink) error {
	return s.rdb.XAdd(ctx, &redis.XAddArgs{
		Stream: UplinkStream,
		MaxLen: uplinkMaxLen,
		Approx: true,
		Values: map[string]any{
			"id":       u.ID,
			"kind":     u.Kind,
			"deviceId": u.DeviceID,
			"tenantId": u.TenantID,
			"node":     s.node,
			"at":       u.At.UTC().Format("2006-01-02T15:04:05.000Z"),
			"data":     string(u.Data),
		},
	}).Err()
}

// IsRevoked 实现 auth.RevocationList。
func (s *Store) IsRevoked(ctx context.Context, credentialID string) (bool, error) {
	n, err := s.rdb.Exists(ctx, revokedPrefix+credentialID).Result()
	return n > 0, err
}

// Ping 检查 Redis 可用（就绪探针）。
func (s *Store) Ping(ctx context.Context) error { return s.rdb.Ping(ctx).Err() }
