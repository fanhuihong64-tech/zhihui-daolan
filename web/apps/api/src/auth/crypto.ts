import { createHash, randomBytes } from 'node:crypto'
import { base32 } from '@better-auth/utils/base32'
import { createOTP } from '@better-auth/utils/otp'
import {
  constantTimeEqual,
  generateRandomString,
  hashPassword,
  symmetricDecrypt,
  symmetricEncrypt,
  verifyPassword,
} from 'better-auth/crypto'

/**
 * 认证用到的密码学原语全部来自 Better Auth（scrypt 口令哈希、TOTP、对称加密、随机串），
 * 这里只做薄封装，方便替换与测试。
 */

export { hashPassword }

export function checkPassword(hash: string, password: string): Promise<boolean> {
  return verifyPassword({ hash, password })
}

/** 未找到账号时也做一次同等耗时的哈希比较，避免按响应时间探测账号是否存在。 */
let dummyHash: Promise<string> | undefined
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword('zhijing-timing-equalizer')
  await verifyPassword({ hash: await dummyHash, password })
}

/** 会话、重设链接等不透明令牌：32 字节随机，base64url。库里只存 SHA-256。 */
export function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function sameDigest(a: string, b: string): boolean {
  return a.length === b.length && constantTimeEqual(a, b)
}

/** TOTP 密钥（20 字节，RFC 4226 推荐长度），返回 Base32 文本。 */
export function newTotpSecret(): string {
  return base32.encode(randomBytes(20), { padding: false })
}

function otp(secretBase32: string) {
  return createOTP(base32.decode(secretBase32), { digits: 6, period: 30 })
}

export function totpUrl(secretBase32: string, account: string): string {
  return otp(secretBase32).url('知径 Zhijing', account)
}

/** 允许前后各一个时间窗（±30 秒）的时钟偏差。 */
export function verifyTotp(secretBase32: string, code: string): Promise<boolean> {
  return otp(secretBase32).verify(code, { window: 1 })
}

export async function currentTotp(secretBase32: string): Promise<string> {
  return otp(secretBase32).totp()
}

export function encryptSecret(key: string, data: string): Promise<string> {
  return symmetricEncrypt({ key, data })
}

export function decryptSecret(key: string, data: string): Promise<string> {
  return symmetricDecrypt({ key, data })
}

/** 恢复码：10 位字母数字，展示为 xxxxx-xxxxx；存储前去掉横线、转小写再哈希。 */
export function newRecoveryCodes(count: number): string[] {
  return Array.from({ length: count }, () => {
    const raw = generateRandomString(10, 'a-z', '0-9')
    return `${raw.slice(0, 5)}-${raw.slice(5)}`
  })
}

export function recoveryDigest(code: string): string {
  return sha256(code.replace('-', '').toLowerCase())
}
