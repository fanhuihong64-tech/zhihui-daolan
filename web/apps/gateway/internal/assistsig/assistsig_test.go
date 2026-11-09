package assistsig

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestValidate(t *testing.T) {
	cases := []struct {
		name    string
		payload string
		want    error
	}{
		{"合法 offer", `{"requestId":"r","callId":"c","kind":"offer","media":"video","data":{"type":"offer","sdp":"测试文本"}}`, nil},
		{"合法 degrade", `{"requestId":"r","callId":"c","kind":"degrade","media":"voice","data":{"reason":"weak_network"}}`, nil},
		{"合法 hangup 无 data", `{"requestId":"r","callId":"c","kind":"hangup","media":"voice","data":null}`, nil},
		{"不是 JSON", `"x"`, ErrMalformed},
		{"缺单号", `{"callId":"c","kind":"offer","media":"video"}`, ErrRequestID},
		{"空通话 ID", `{"requestId":"r","callId":"","kind":"offer","media":"video"}`, ErrCallID},
		{"非法种类", `{"requestId":"r","callId":"c","kind":"mute","media":"video"}`, ErrKind},
		{"媒体 audio 不在契约里", `{"requestId":"r","callId":"c","kind":"hangup","media":"audio"}`, ErrMedia},
		{"缺媒体", `{"requestId":"r","callId":"c","kind":"hangup"}`, ErrMedia},
		{"超过 32 KB", `{"requestId":"r","callId":"c","kind":"offer","media":"video","data":{"sdp":"` + strings.Repeat("x", MaxBytes) + `"}}`, ErrTooLarge},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Validate(json.RawMessage(tc.payload)); !errors.Is(err, tc.want) {
				t.Fatalf("Validate = %v，应为 %v", err, tc.want)
			}
		})
	}
}

// 正好 32 KB 的信令放行（上限含本身）。
func TestValidateBoundary(t *testing.T) {
	head := `{"requestId":"r","callId":"c","kind":"offer","media":"video","data":{"sdp":"`
	tail := `"}}`
	raw := head + strings.Repeat("x", MaxBytes-len(head)-len(tail)) + tail
	if len(raw) != MaxBytes {
		t.Fatalf("构造长度 %d", len(raw))
	}
	if _, err := Validate(json.RawMessage(raw)); err != nil {
		t.Fatalf("正好上限应放行：%v", err)
	}
}
