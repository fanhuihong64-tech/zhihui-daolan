import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  randomUUID,
  sign,
  verify,
} from 'node:crypto'

/** 访问令牌载荷（docs/历史/M1-实施计划.md §3.3）。网关只读这些字段。 */
export interface DeviceTokenClaims {
  /** 设备 ID */
  sub: string
  tid: string
  pid: string
  sid: string | null
  cid: string
  iat: number
  exp: number
  jti: string
}

const b64u = (value: Buffer | string) => Buffer.from(value).toString('base64url')

/**
 * 设备访问令牌签发：紧凑 JWS，alg EdDSA（Ed25519）。私钥只在 api；网关按 kid 用公钥离线验签。
 * 公钥对外格式：原始 32 字节的 base64url（Go 的 ed25519.PublicKey 直接可用）。
 */
export class DeviceTokenSigner {
  readonly kid: string
  readonly #privateKey: KeyObject
  readonly #publicKey: KeyObject

  constructor(privateKey: KeyObject, kid: string) {
    if (privateKey.asymmetricKeyType !== 'ed25519')
      throw new Error('设备令牌签名密钥必须是 Ed25519')
    this.kid = kid
    this.#privateKey = privateKey
    this.#publicKey = createPublicKey(privateKey)
  }

  /** 从 PKCS#8 PEM 或其 base64（便于放进单行环境变量）读取。 */
  static fromEnv(value: string, kid: string): DeviceTokenSigner {
    const pem = value.includes('BEGIN') ? value : Buffer.from(value, 'base64').toString('utf8')
    return new DeviceTokenSigner(createPrivateKey(pem.replace(/\\n/g, '\n')), kid)
  }

  /** 生成临时密钥（开发环境未配置时；进程重启后旧令牌全部失效）。 */
  static ephemeral(kid = 'dev'): DeviceTokenSigner {
    return new DeviceTokenSigner(generateKeyPairSync('ed25519').privateKey, kid)
  }

  /** 原始公钥 base64url（给网关 GATEWAY_TOKEN_PUBLIC_KEYS 用，格式 kid:key） */
  publicKeyRaw(): string {
    const jwk = this.#publicKey.export({ format: 'jwk' }) as { x: string }
    return jwk.x
  }

  privateKeyPem(): string {
    return this.#privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  }

  sign(
    claims: Omit<DeviceTokenClaims, 'iat' | 'exp' | 'jti'>,
    ttlSeconds: number,
    now = new Date(),
  ) {
    const iat = Math.floor(now.getTime() / 1000)
    const payload: DeviceTokenClaims = { ...claims, iat, exp: iat + ttlSeconds, jti: randomUUID() }
    const header = { alg: 'EdDSA', typ: 'JWT', kid: this.kid }
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`
    const signature = sign(null, Buffer.from(input), this.#privateKey)
    return { token: `${input}.${b64u(signature)}`, claims: payload }
  }

  /** 校验（api 自测与协议客户端用；网关有自己的 Go 实现）。 */
  verify(token: string, now = new Date()): DeviceTokenClaims | null {
    const [h, p, s] = token.split('.')
    if (!h || !p || !s) return null
    const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as {
      alg?: string
      kid?: string
    }
    if (header.alg !== 'EdDSA' || header.kid !== this.kid) return null
    if (!verify(null, Buffer.from(`${h}.${p}`), this.#publicKey, Buffer.from(s, 'base64url')))
      return null
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as DeviceTokenClaims
    return claims.exp * 1000 > now.getTime() ? claims : null
  }
}

/** 校验终端用设备私钥（ES256）对换令牌原文的签名。签名为 DER 编码的 base64。 */
export function verifyDeviceSignature(
  spkiBase64: string,
  message: string,
  signatureBase64: string,
): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(spkiBase64, 'base64'),
      format: 'der',
      type: 'spki',
    })
    if (key.asymmetricKeyType !== 'ec') return false
    return verify(
      'sha256',
      Buffer.from(message, 'utf8'),
      { key, dsaEncoding: 'der' },
      Buffer.from(signatureBase64, 'base64'),
    )
  } catch {
    return false
  }
}

/** 公钥是否为可用的 P-256 SPKI（注册时校验，坏公钥不进库）。 */
export function isP256Spki(spkiBase64: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(spkiBase64, 'base64'),
      format: 'der',
      type: 'spki',
    })
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
  } catch {
    return false
  }
}
