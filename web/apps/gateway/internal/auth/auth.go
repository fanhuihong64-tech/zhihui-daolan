// Package auth 是设备鉴权的占位：M1 接入设备凭据（激活后下发的设备令牌）后替换 DenyAll。
package auth

import (
	"context"
	"errors"
)

// Device 是通过鉴权的终端身份。字段与契约 device.* 命名空间对齐（M1 由 JSON Schema 生成）。
type Device struct {
	DeviceID string
	TenantID string
}

// ErrUnauthenticated 表示凭据缺失或无效。
var ErrUnauthenticated = errors.New("unauthenticated")

// ErrNotImplemented 表示鉴权尚未接入（M0 骨架）。
var ErrNotImplemented = errors.New("device auth not implemented")

// Authenticator 校验设备凭据。实现必须是并发安全的。
type Authenticator interface {
	Authenticate(ctx context.Context, token string) (Device, error)
}

// DenyAll 拒绝一切连接：M0 网关不接受任何设备，只证明链路与边界。
type DenyAll struct{}

// Authenticate 对空令牌返回 ErrUnauthenticated，其余返回 ErrNotImplemented。
func (DenyAll) Authenticate(_ context.Context, token string) (Device, error) {
	if token == "" {
		return Device{}, ErrUnauthenticated
	}
	return Device{}, ErrNotImplemented
}
