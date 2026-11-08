package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/hub"
)

// uplinkData 读上行流里本设备某种条目的 data（按顺序）。
func (f *fixture) uplinkData(device, kind string) []string {
	entries, _ := f.rdb.XRange(context.Background(), hub.UplinkStream, "-", "+").Result()
	var out []string
	for _, e := range entries {
		if e.Values["deviceId"] == device && e.Values["node"] == f.node && e.Values["kind"] == kind {
			out = append(out, e.Values["data"].(string))
		}
	}
	return out
}

func (f *fixture) connect(t *testing.T) (string, *websocket.Conn) {
	t.Helper()
	device := "dev-" + hub.NewID()
	c, _, err := f.dial(f.token(device, "cred-"+device, time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if hello := read(t, c); hello.Type != "hello" {
		t.Fatalf("应先收到 hello：%+v", hello)
	}
	return device, c
}

var testCapabilities = map[string]any{
	"camera":      "external",
	"cameraCount": 1,
	"microphone":  "usb",
	"speaker":     true,
	"board":       map[string]any{"soc": "rk3568", "key": "rk3568", "name": "RK3568", "notes": []string{}},
	"tier":        "video",
	"detectedAt":  "2026-11-09T00:00:00.000Z",
}

// 心跳带设备能力：网关原样写进上行流，api 据此写设备硬件信息并显示求助档。
func TestHeartbeatCarriesCapabilities(t *testing.T) {
	f := newFixture(t)
	device, c := f.connect(t)
	defer c.CloseNow()
	send(t, c, "heartbeat", map[string]any{
		"seq": 1, "uptimeSeconds": 5, "appVersion": "0.4.0",
		"network":      map[string]any{"type": "ethernet"},
		"capabilities": testCapabilities,
	})
	waitFor(t, "心跳进上行流", func() bool { return len(f.uplinkData(device, "heartbeat")) == 1 })
	var hb struct {
		Capabilities struct {
			Camera string `json:"camera"`
			Tier   string `json:"tier"`
			Board  struct {
				Soc string `json:"soc"`
			} `json:"board"`
		} `json:"capabilities"`
	}
	if err := json.Unmarshal([]byte(f.uplinkData(device, "heartbeat")[0]), &hb); err != nil {
		t.Fatal(err)
	}
	if hb.Capabilities.Camera != "external" || hb.Capabilities.Tier != "video" || hb.Capabilities.Board.Soc != "rk3568" {
		t.Fatalf("能力没原样上行：%+v", hb)
	}
	// 上行条目时间是 RFC 3339（api 解析不了会当毒消息丢弃）
	entries, _ := f.rdb.XRange(context.Background(), hub.UplinkStream, "-", "+").Result()
	for _, e := range entries {
		if e.Values["deviceId"] == device {
			if _, err := time.Parse(time.RFC3339Nano, e.Values["at"].(string)); err != nil {
				t.Fatalf("上行时间不是 RFC 3339：%v", e.Values["at"])
			}
		}
	}
}

// assist.raise 与 assist.signal 写进上行流（种类 assist / signal）；api 经 Redis 下发的 assist.ack / assist.reply 原样转给终端。
func TestAssistRaiseSignalAndDownlink(t *testing.T) {
	f := newFixture(t)
	device, c := f.connect(t)
	defer c.CloseNow()
	send(t, c, "assist.raise", map[string]any{
		"localId": "local-0001", "reason": "unwell", "tier": "video",
		"raisedAt": "2026-11-09T00:00:00.000Z", "queued": true, "lang": "zh-Hans",
		"capabilities": testCapabilities,
	})
	send(t, c, "assist.signal", map[string]any{"requestId": "req-1", "callId": "call-1", "kind": "hangup", "media": "audio"})
	waitFor(t, "求助与信令进上行流", func() bool {
		return strings.HasSuffix(strings.Join(f.uplinks(device), ","), "assist,signal")
	})
	raise := f.uplinkData(device, "assist")
	if len(raise) != 1 || !strings.Contains(raise[0], `"localId":"local-0001"`) || !strings.Contains(raise[0], `"queued":true`) {
		t.Fatalf("求助上行内容不对：%v", raise)
	}

	for _, typ := range []string{"assist.ack", "assist.reply"} {
		env := json.RawMessage(`{"v":1,"id":"x","type":"` + typ + `","ts":"t","payload":{"requestId":"req-1","localId":"local-0001","replyId":"r1","text":"测试文本：请在原地稍候","at":"t"}}`)
		if err := f.h.Store().Publish(context.Background(), f.node, hub.NodeMessage{Op: "command", DeviceID: device, Envelope: env}); err != nil {
			t.Fatal(err)
		}
		if m := read(t, c); m.Type != typ || !strings.Contains(string(m.Payload), `"requestId":"req-1"`) {
			t.Fatalf("应收到 %s，实际 %+v", typ, m)
		}
	}
}

// 字段缺失的求助、没有 requestId 的信令、终端上发只该下行的 assist.ack：都按协议错误 4400 断开，不写上行。
func TestAssistProtocolErrors(t *testing.T) {
	f := newFixture(t)
	cases := []struct {
		name    string
		typ     string
		payload map[string]any
	}{
		{"求助缺本地去重键", "assist.raise", map[string]any{"reason": "lost", "raisedAt": "2026-11-09T00:00:00.000Z"}},
		{"求助缺原因", "assist.raise", map[string]any{"localId": "l1", "raisedAt": "2026-11-09T00:00:00.000Z"}},
		{"信令缺单号", "assist.signal", map[string]any{"kind": "ring"}},
		{"终端上发回执", "assist.ack", map[string]any{"requestId": "r", "localId": "l"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			device, c := f.connect(t)
			send(t, c, tc.typ, tc.payload)
			if m := read(t, c); m.Type != "error" {
				t.Fatalf("应先收到 error 消息：%+v", m)
			}
			if code := closeCode(t, c); code != 4400 {
				t.Fatalf("关闭码 = %d", code)
			}
			for _, k := range f.uplinks(device) {
				if k == "assist" || k == "signal" {
					t.Fatalf("不该写上行：%v", f.uplinks(device))
				}
			}
		})
	}
}
