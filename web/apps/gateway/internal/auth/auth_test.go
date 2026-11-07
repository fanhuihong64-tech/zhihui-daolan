package auth

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

// Sign 按 api 的格式签发令牌（测试与协议客户端共用的参考实现）。
func Sign(priv ed25519.PrivateKey, kid string, claims map[string]any) string {
	enc := func(v any) string {
		raw, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	input := enc(map[string]string{"alg": "EdDSA", "typ": "JWT", "kid": kid}) + "." + enc(claims)
	return input + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte(input)))
}

type fakeRevocations map[string]bool

func (f fakeRevocations) IsRevoked(_ context.Context, id string) (bool, error) { return f[id], nil }

func TestTokenVerifier(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	keys, err := ParsePublicKeys("k1:" + base64.RawURLEncoding.EncodeToString(pub))
	if err != nil {
		t.Fatal(err)
	}
	v := NewTokenVerifier(keys, fakeRevocations{"cred-revoked": true})
	claims := map[string]any{"sub": "dev", "tid": "ten", "pid": "pro", "sid": "slot", "cid": "cred", "exp": time.Now().Add(time.Hour).Unix()}

	d, err := v.Authenticate(context.Background(), Sign(priv, "k1", claims))
	if err != nil || d.DeviceID != "dev" || d.TenantID != "ten" || d.SlotID != "slot" || d.CredentialID != "cred" {
		t.Fatalf("合法令牌 = %+v %v", d, err)
	}
	if _, err := v.Authenticate(context.Background(), Sign(priv, "k2", claims)); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("未知 kid 应拒绝：%v", err)
	}
	expired := map[string]any{"sub": "dev", "tid": "ten", "cid": "cred", "exp": time.Now().Add(-time.Second).Unix()}
	if _, err := v.Authenticate(context.Background(), Sign(priv, "k1", expired)); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("过期令牌应拒绝：%v", err)
	}
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	if _, err := v.Authenticate(context.Background(), Sign(other, "k1", claims)); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("别的私钥签的令牌应拒绝：%v", err)
	}
	revoked := map[string]any{"sub": "dev", "tid": "ten", "cid": "cred-revoked", "exp": time.Now().Add(time.Hour).Unix()}
	if _, err := v.Authenticate(context.Background(), Sign(priv, "k1", revoked)); !errors.Is(err, ErrRevoked) {
		t.Fatalf("吊销的凭据应拒绝：%v", err)
	}
	if _, err := ParsePublicKeys("nokid"); err == nil {
		t.Fatal("缺 kid 应报错")
	}
}
