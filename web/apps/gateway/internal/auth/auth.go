// Package auth 校验设备访问令牌（docs/历史/M1-实施计划.md §3.3）：api 用 Ed25519 签发紧凑 JWS，网关按 kid 用公钥离线验签，
// 再查 Redis 吊销表。网关不读业务库。
package auth

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Device 是通过鉴权的终端身份，字段来自令牌载荷。
type Device struct {
	DeviceID     string
	TenantID     string
	ProjectID    string
	SlotID       string
	CredentialID string
	ExpiresAt    time.Time
}

var (
	// ErrUnauthenticated 表示凭据缺失、格式不对、签名不对或已过期。
	ErrUnauthenticated = errors.New("unauthenticated")
	// ErrRevoked 表示凭据已被吊销（设备退役、换机或后台吊销）。
	ErrRevoked = errors.New("revoked")
	// ErrNotImplemented 保留给 DenyAll（未配置公钥时网关不接受任何设备）。
	ErrNotImplemented = errors.New("device auth not configured")
)

// Authenticator 校验设备凭据。实现必须是并发安全的。
type Authenticator interface {
	Authenticate(ctx context.Context, token string) (Device, error)
}

// DenyAll 拒绝一切连接：未配置 GATEWAY_TOKEN_PUBLIC_KEYS 时使用。
type DenyAll struct{}

// Authenticate 对空令牌返回 ErrUnauthenticated，其余返回 ErrNotImplemented。
func (DenyAll) Authenticate(_ context.Context, token string) (Device, error) {
	if token == "" {
		return Device{}, ErrUnauthenticated
	}
	return Device{}, ErrNotImplemented
}

// RevocationList 查凭据是否已吊销。
type RevocationList interface {
	IsRevoked(ctx context.Context, credentialID string) (bool, error)
}

// ParsePublicKeys 解析 "kid:base64url原始公钥,kid2:…"（与 api 打印的格式一致）。
func ParsePublicKeys(value string) (map[string]ed25519.PublicKey, error) {
	keys := map[string]ed25519.PublicKey{}
	for _, part := range strings.Split(value, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		kid, raw, ok := strings.Cut(part, ":")
		if !ok {
			return nil, fmt.Errorf("公钥 %q 缺少 kid: 前缀", part)
		}
		key, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(raw, "="))
		if err != nil || len(key) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("公钥 %s 不是 32 字节的 base64url", kid)
		}
		keys[kid] = ed25519.PublicKey(key)
	}
	if len(keys) == 0 {
		return nil, errors.New("没有可用的公钥")
	}
	return keys, nil
}

type claims struct {
	Sub string  `json:"sub"`
	Tid string  `json:"tid"`
	Pid string  `json:"pid"`
	Sid *string `json:"sid"`
	Cid string  `json:"cid"`
	Exp int64   `json:"exp"`
}

// TokenVerifier 验签 + 过期 + 吊销。吊销结果本地缓存 10 秒，减少每次连接都打 Redis。
type TokenVerifier struct {
	keys    map[string]ed25519.PublicKey
	revoked RevocationList
	now     func() time.Time

	mu    sync.Mutex
	cache map[string]cacheEntry
}

type cacheEntry struct {
	revoked bool
	until   time.Time
}

// NewTokenVerifier 创建校验器；revoked 为 nil 时不查吊销表（仅测试）。
func NewTokenVerifier(keys map[string]ed25519.PublicKey, revoked RevocationList) *TokenVerifier {
	return &TokenVerifier{keys: keys, revoked: revoked, now: time.Now, cache: map[string]cacheEntry{}}
}

// Authenticate 实现 Authenticator。
func (v *TokenVerifier) Authenticate(ctx context.Context, token string) (Device, error) {
	d, err := v.Verify(token)
	if err != nil {
		return Device{}, err
	}
	if revoked, err := v.isRevoked(ctx, d.CredentialID); err != nil {
		return Device{}, err
	} else if revoked {
		return Device{}, ErrRevoked
	}
	return d, nil
}

// AuthenticateFresh 同 Authenticate，但吊销表不走缓存：在线续期用（每台每小时一次，代价小），
// 凭据刚轮换或吊销时旧凭据的令牌立即续不上，不等 10 秒缓存过期。
func (v *TokenVerifier) AuthenticateFresh(ctx context.Context, token string) (Device, error) {
	d, err := v.Verify(token)
	if err != nil {
		return Device{}, err
	}
	v.Forget(d.CredentialID)
	return v.Authenticate(ctx, token)
}

// FreshAuthenticator 是可选能力：支持绕过吊销缓存的校验（TokenVerifier 实现）。
type FreshAuthenticator interface {
	AuthenticateFresh(ctx context.Context, token string) (Device, error)
}

// Verify 只验签与过期（不查吊销表）。
func (v *TokenVerifier) Verify(token string) (Device, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Device{}, ErrUnauthenticated
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := decodePart(parts[0], &header); err != nil || header.Alg != "EdDSA" {
		return Device{}, ErrUnauthenticated
	}
	key, ok := v.keys[header.Kid]
	if !ok {
		return Device{}, ErrUnauthenticated
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !ed25519.Verify(key, []byte(parts[0]+"."+parts[1]), sig) {
		return Device{}, ErrUnauthenticated
	}
	var c claims
	if err := decodePart(parts[1], &c); err != nil || c.Sub == "" || c.Tid == "" || c.Cid == "" {
		return Device{}, ErrUnauthenticated
	}
	exp := time.Unix(c.Exp, 0)
	if !exp.After(v.now()) {
		return Device{}, ErrUnauthenticated
	}
	d := Device{DeviceID: c.Sub, TenantID: c.Tid, ProjectID: c.Pid, CredentialID: c.Cid, ExpiresAt: exp}
	if c.Sid != nil {
		d.SlotID = *c.Sid
	}
	return d, nil
}

func (v *TokenVerifier) isRevoked(ctx context.Context, credentialID string) (bool, error) {
	if v.revoked == nil {
		return false, nil
	}
	now := v.now()
	v.mu.Lock()
	entry, ok := v.cache[credentialID]
	v.mu.Unlock()
	if ok && now.Before(entry.until) {
		return entry.revoked, nil
	}
	revoked, err := v.revoked.IsRevoked(ctx, credentialID)
	if err != nil {
		return false, err
	}
	v.mu.Lock()
	if len(v.cache) > 100_000 {
		v.cache = map[string]cacheEntry{}
	}
	v.cache[credentialID] = cacheEntry{revoked: revoked, until: now.Add(10 * time.Second)}
	v.mu.Unlock()
	return revoked, nil
}

// Forget 清掉某凭据的吊销缓存（收到 kick 时调用，保证新连接立即查到最新状态）。
func (v *TokenVerifier) Forget(credentialID string) {
	v.mu.Lock()
	delete(v.cache, credentialID)
	v.mu.Unlock()
}

func decodePart(part string, out any) error {
	raw, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}
