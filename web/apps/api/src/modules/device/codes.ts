import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { DEVICE_CODE_ALPHABET } from '@zhijing/contract'

/** 从去掉易混字符的字母表里取 length 位（密码学随机，无取模偏差）。 */
export function randomCode(length: number): string {
  let out = ''
  for (let i = 0; i < length; i++)
    out += DEVICE_CODE_ALPHABET[randomInt(DEVICE_CODE_ALPHABET.length)]
  return out
}

/** 码与令牌只存 SHA-256 摘要（十六进制）。码本身熵足够且短时 / 一次性，不需要慢哈希。 */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** pollToken：32 字节随机，base64url。 */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function sameHash(givenPlain: string, storedHash: string): boolean {
  const a = Buffer.from(sha256Hex(givenPlain), 'hex')
  const b = Buffer.from(storedHash, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}
