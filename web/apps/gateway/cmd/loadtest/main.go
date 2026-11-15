// Command loadtest 是设备网关的压测客户端（docs/历史/M1-实施计划.md §5、docs/性能基线.md）。
//
// 它不经过 api：用自带的 Ed25519 种子给每台模拟设备签访问令牌（网关以 GATEWAY_TOKEN_PUBLIC_KEYS 配对应公钥），
// 建立 N 条长连接，按间隔发心跳；全部连上后，经 Redis 把指令 PUBLISH 到设备所在网关节点的频道
// （与 api 下发路径相同：查路由 zj:dev:route:<设备> → zj:gw:<节点>），测「发布 → 终端收到」的端到端时延，
// 终端收到后回 command.ack。
//
//	go run ./cmd/loadtest -print-pub -seed <base64url 32 字节>   # 打印网关要配的公钥
//	go run ./cmd/loadtest -n 3000 -rate 500 -commands 2000 -seed … -redis redis://127.0.0.1:6379/0
package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/redis/go-redis/v9"
)

type result struct {
	Connections     int     `json:"connections"`
	Connected       int64   `json:"connected"`
	ConnectFailed   int64   `json:"connectFailed"`
	Rejected503     int64   `json:"rejected503"`
	ConnectSeconds  float64 `json:"connectSeconds"`
	ConnectPerSec   float64 `json:"connectPerSec"`
	ConnectP50Ms    float64 `json:"connectP50Ms"`
	ConnectP99Ms    float64 `json:"connectP99Ms"`
	HeartbeatsSent  int64   `json:"heartbeatsSent"`
	HeartbeatPerSec float64 `json:"heartbeatPerSec"`
	CommandsSent    int64   `json:"commandsSent"`
	CommandsGot     int64   `json:"commandsReceived"`
	CmdP50Ms        float64 `json:"commandP50Ms"`
	CmdP99Ms        float64 `json:"commandP99Ms"`
	CmdMaxMs        float64 `json:"commandMaxMs"`
	Dropped         int64   `json:"droppedConnections"`
	GatewayRSSMB    float64 `json:"gatewayRssMb,omitempty"`
	GatewayKBPerCon float64 `json:"gatewayKbPerConnection,omitempty"`
	GatewayBaseMB   float64 `json:"gatewayBaseRssMb,omitempty"`
}

func main() {
	url := flag.String("url", "ws://127.0.0.1:8180/v1/device/connect", "网关长连接地址")
	n := flag.Int("n", 1000, "连接数")
	rate := flag.Int("rate", 500, "每秒新建连接数（网关默认接入令牌桶 500/秒）")
	seedB64 := flag.String("seed", "", "Ed25519 种子（base64url 32 字节）")
	kid := flag.String("kid", "lt", "令牌 kid")
	printPub := flag.Bool("print-pub", false, "只打印 GATEWAY_TOKEN_PUBLIC_KEYS 的值")
	redisURL := flag.String("redis", "redis://127.0.0.1:6379/0", "网关用的 Redis")
	hb := flag.Duration("heartbeat", 30*time.Second, "心跳间隔（每台随机错开）")
	hold := flag.Duration("hold", 30*time.Second, "全部连上后保持多久（期间发心跳与指令）")
	commands := flag.Int("commands", 1000, "下发指令条数（均匀分布在 hold 内）")
	pid := flag.Int("gateway-pid", 0, "网关进程号（读 /proc/<pid>/status 的 VmRSS）")
	prefix := flag.String("prefix", "lt", "模拟设备 ID 前缀")
	jsonOut := flag.String("json", "", "结果另存 JSON 到此路径")
	flag.Parse()

	seed, err := base64.RawURLEncoding.DecodeString(*seedB64)
	if err != nil || len(seed) != ed25519.SeedSize {
		fail("-seed 须为 base64url 编码的 32 字节")
	}
	priv := ed25519.NewKeyFromSeed(seed)
	if *printPub {
		fmt.Printf("%s:%s\n", *kid, base64.RawURLEncoding.EncodeToString(priv.Public().(ed25519.PublicKey)))
		return
	}
	opts, err := redis.ParseURL(*redisURL)
	if err != nil {
		fail("-redis 无效: " + err.Error())
	}
	opts.PoolSize = 64
	rdb := redis.NewClient(opts)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	res := result{Connections: *n}
	baseRSS := rssMB(*pid)
	res.GatewayBaseMB = baseRSS

	var (
		mu         sync.Mutex
		connectLat []float64
		cmdLat     []float64
		hbSent     atomic.Int64
		cmdGot     atomic.Int64
		connected  atomic.Int64
		failed     atomic.Int64
		r503       atomic.Int64
		dropped    atomic.Int64
	)
	exp := time.Now().Add(2 * time.Hour).Unix()
	var wg sync.WaitGroup
	start := time.Now()
	tick := time.NewTicker(time.Second / time.Duration(max(*rate, 1)))
	for i := 0; i < *n; i++ {
		<-tick.C
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			id := fmt.Sprintf("%s-%06d", *prefix, i)
			token := sign(priv, *kid, map[string]any{"sub": id, "tid": "lt-tenant", "pid": "lt-project", "cid": "cred-" + id, "exp": exp})
			t0 := time.Now()
			dctx, dcancel := context.WithTimeout(ctx, 20*time.Second)
			ws, resp, err := websocket.Dial(dctx, *url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
			dcancel()
			if err != nil {
				if resp != nil && resp.StatusCode == http.StatusServiceUnavailable {
					r503.Add(1)
				}
				failed.Add(1)
				return
			}
			ws.SetReadLimit(1 << 20)
			// 第一帧应是 hello
			rctx, rcancel := context.WithTimeout(ctx, 10*time.Second)
			_, _, err = ws.Read(rctx)
			rcancel()
			if err != nil {
				failed.Add(1)
				return
			}
			ms := float64(time.Since(t0).Microseconds()) / 1000
			mu.Lock()
			connectLat = append(connectLat, ms)
			mu.Unlock()
			connected.Add(1)
			go heartbeat(ctx, ws, *hb, &hbSent)
			for {
				_, data, err := ws.Read(ctx)
				if err != nil {
					if ctx.Err() == nil {
						dropped.Add(1)
					}
					return
				}
				var env struct {
					Type    string `json:"type"`
					Payload struct {
						CommandID string `json:"commandId"`
						SentNs    int64  `json:"sentNs"`
					} `json:"payload"`
				}
				if json.Unmarshal(data, &env) != nil || env.Type != "command" {
					continue
				}
				lat := float64(time.Now().UnixNano()-env.Payload.SentNs) / 1e6
				mu.Lock()
				cmdLat = append(cmdLat, lat)
				mu.Unlock()
				cmdGot.Add(1)
				ack, _ := json.Marshal(map[string]any{"v": 1, "id": "ack-" + env.Payload.CommandID, "type": "command.ack", "ts": time.Now().UTC().Format(time.RFC3339Nano),
					"payload": map[string]any{"commandId": env.Payload.CommandID, "phase": "succeeded"}})
				wctx, wcancel := context.WithTimeout(ctx, 5*time.Second)
				_ = ws.Write(wctx, websocket.MessageText, ack)
				wcancel()
			}
		}(i)
	}
	tick.Stop()
	// 等连接阶段结束（拨号 + hello 最长 30 秒）
	deadline := time.Now().Add(40 * time.Second)
	for connected.Load()+failed.Load() < int64(*n) && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
	res.ConnectSeconds = time.Since(start).Seconds()
	res.Connected, res.ConnectFailed, res.Rejected503 = connected.Load(), failed.Load(), r503.Load()
	res.ConnectPerSec = float64(res.Connected) / res.ConnectSeconds
	fmt.Fprintf(os.Stderr, "连接阶段：%d/%d 成功，%.1f 秒\n", res.Connected, *n, res.ConnectSeconds)

	// 保持期：心跳持续；均匀下发指令
	holdStart := time.Now()
	hbBase := hbSent.Load()
	var sent int64
	if *commands > 0 && res.Connected > 0 {
		interval := *hold / time.Duration(*commands)
		for c := 0; c < *commands; c++ {
			id := fmt.Sprintf("%s-%06d", *prefix, (c*7919)%*n)
			node, err := rdb.Get(ctx, "zj:dev:route:"+id).Result()
			if err != nil {
				continue // 该设备没连上
			}
			cmdID := "cmd-" + strconv.Itoa(c)
			env, _ := json.Marshal(map[string]any{"v": 1, "id": cmdID, "type": "command", "ts": time.Now().UTC().Format(time.RFC3339Nano),
				"payload": map[string]any{"commandId": cmdID, "kind": "refresh_content", "params": map[string]any{}, "sentNs": time.Now().UnixNano()}})
			msg, _ := json.Marshal(map[string]any{"op": "command", "deviceId": id, "envelope": json.RawMessage(env)})
			if rdb.Publish(ctx, "zj:gw:"+node, msg).Err() == nil {
				sent++
			}
			time.Sleep(interval)
		}
	}
	if rest := *hold - time.Since(holdStart); rest > 0 {
		time.Sleep(rest)
	}
	time.Sleep(2 * time.Second) // 等最后的指令到达
	holdSecs := time.Since(holdStart).Seconds()
	res.HeartbeatsSent = hbSent.Load()
	res.HeartbeatPerSec = float64(hbSent.Load()-hbBase) / holdSecs
	res.CommandsSent, res.CommandsGot, res.Dropped = sent, cmdGot.Load(), dropped.Load()
	if rss := rssMB(*pid); rss > 0 {
		res.GatewayRSSMB = rss
		if res.Connected > 0 {
			res.GatewayKBPerCon = (rss - baseRSS) * 1024 / float64(res.Connected)
		}
	}
	mu.Lock()
	res.ConnectP50Ms, res.ConnectP99Ms = pct(connectLat, 50), pct(connectLat, 99)
	res.CmdP50Ms, res.CmdP99Ms, res.CmdMaxMs = pct(cmdLat, 50), pct(cmdLat, 99), pct(cmdLat, 100)
	mu.Unlock()
	cancel()
	out, _ := json.MarshalIndent(res, "", "  ")
	fmt.Println(string(out))
	if *jsonOut != "" {
		_ = os.WriteFile(*jsonOut, out, 0o644)
	}
	if res.Connected == 0 || (res.CommandsSent > 0 && res.CommandsGot < res.CommandsSent) {
		os.Exit(1)
	}
}

func heartbeat(ctx context.Context, ws *websocket.Conn, every time.Duration, sent *atomic.Int64) {
	// 第一次心跳随机错开，避免整齐的尖峰
	first := time.Duration(time.Now().UnixNano() % int64(every))
	t := time.NewTimer(first)
	defer t.Stop()
	seq := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		seq++
		hb, _ := json.Marshal(map[string]any{"v": 1, "id": fmt.Sprintf("hb-%d-%d", time.Now().UnixNano(), seq), "type": "heartbeat", "ts": time.Now().UTC().Format(time.RFC3339Nano),
			"payload": map[string]any{"seq": seq, "uptimeSeconds": seq * int(every.Seconds()), "network": map[string]any{"type": "ethernet"}, "appVersion": "loadtest"}})
		wctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := ws.Write(wctx, websocket.MessageText, hb)
		cancel()
		if err != nil {
			return
		}
		sent.Add(1)
		t.Reset(every)
	}
}

func sign(priv ed25519.PrivateKey, kid string, claims map[string]any) string {
	enc := func(v any) string {
		raw, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	input := enc(map[string]string{"alg": "EdDSA", "typ": "JWT", "kid": kid}) + "." + enc(claims)
	return input + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte(input)))
}

func pct(v []float64, p float64) float64 {
	if len(v) == 0 {
		return 0
	}
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	i := int(float64(len(s)-1) * p / 100)
	return float64(int(s[i]*100)) / 100
}

func rssMB(pid int) float64 {
	if pid <= 0 {
		return 0
	}
	raw, err := os.ReadFile(fmt.Sprintf("/proc/%d/status", pid))
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "VmRSS:") {
			f := strings.Fields(line)
			kb, _ := strconv.ParseFloat(f[1], 64)
			return kb / 1024
		}
	}
	return 0
}

func fail(msg string) {
	fmt.Fprintln(os.Stderr, msg)
	os.Exit(2)
}
