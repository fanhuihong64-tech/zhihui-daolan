// Package assistsig 是网关对通话信令 assist.signal 的最少校验（上行与下行共用）。
//
// 网关不解析 SDP、候选，只看信封里能决定「转不转」的字段：单号、通话 ID、信令种类、媒体与整条大小。
// 完整校验（租户、求助单、接单人）在 api。日志与错误里绝不带 data（SDP 含内网地址与指纹）。
package assistsig

import (
	"encoding/json"
	"errors"

	"github.com/fanhuihong64-tech/zhihui-daolan/web/apps/gateway/internal/protocol"
)

// MaxBytes 一条信令 payload 的上限，与契约 ASSIST_SIGNAL_MAX_BYTES（32 KB）一致。
const MaxBytes = 32 * 1024

// 拒绝原因（日志与指标用的短码，不含信令内容）。
var (
	ErrTooLarge  = errors.New("signal_too_large")
	ErrMalformed = errors.New("signal_malformed")
	ErrRequestID = errors.New("signal_no_request")
	ErrCallID    = errors.New("signal_no_call")
	ErrKind      = errors.New("signal_bad_kind")
	ErrMedia     = errors.New("signal_bad_media")
)

var kinds = map[protocol.AssistSignalKind]bool{
	protocol.AssistSignalKindRing:      true,
	protocol.AssistSignalKindOffer:     true,
	protocol.AssistSignalKindAnswer:    true,
	protocol.AssistSignalKindCandidate: true,
	protocol.AssistSignalKindDegrade:   true,
	protocol.AssistSignalKindHangup:    true,
}

var media = map[protocol.AssistSignalPayloadMedia]bool{
	protocol.AssistSignalPayloadMediaVideo: true,
	protocol.AssistSignalPayloadMediaVoice: true,
}

// Validate 校验一条信令 payload；通过时返回解出的信令（data 原样留着，调用方不要打印）。
func Validate(raw json.RawMessage) (protocol.AssistSignalPayload, error) {
	var sig protocol.AssistSignalPayload
	if len(raw) > MaxBytes {
		return sig, ErrTooLarge
	}
	if err := json.Unmarshal(raw, &sig); err != nil {
		return sig, ErrMalformed
	}
	switch {
	case sig.RequestID == "":
		return sig, ErrRequestID
	case sig.CallID == "":
		return sig, ErrCallID
	case !kinds[sig.Kind]:
		return sig, ErrKind
	case !media[sig.Media]:
		return sig, ErrMedia
	}
	return sig, nil
}
