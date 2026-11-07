/**
 * 私有化部署的离线许可证（M0 骨架：只验签与读额度，不发证，不做功能降级）。
 *
 * 许可证文件是一个 JSON：
 *   { "format": "zhijing-license/1", "payload": "<base64url(JSON)>", "signature": "<base64url(Ed25519 签名)>" }
 * 签名对象是 payload 解码前的 base64url 字符串的 UTF-8 字节（避免 JSON 序列化差异）。
 * 私钥只在我方发证工具里（M1 起做），客户服务器只有公钥（LICENSE_PUBLIC_KEY，PEM 或单行 base64 SPKI）。
 * 全程离线：不连网，内网可用。
 */
import { createPublicKey, type KeyObject, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'

export const LICENSE_FORMAT = 'zhijing-license/1'

const envelopeSchema = z.object({
  format: z.literal(LICENSE_FORMAT),
  payload: z.string().min(1).max(16_384),
  signature: z.string().min(1).max(512),
})

export const licensePayloadSchema = z.object({
  licenseId: z.string().min(1).max(64),
  /** 被授权方（客户单位名称） */
  licensee: z.string().min(1).max(200),
  issuedAt: z.iso.datetime(),
  /** 生效时间，缺省等于签发时间 */
  notBefore: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime(),
  /** 可建的客户（租户）数上限 */
  maxTenants: z.int().positive(),
  /** 可激活的终端设备数上限 */
  maxDevices: z.int().nonnegative(),
  /** 开通的功能包（与租户 features 同名；core 恒开通不必写） */
  features: z.array(z.string().min(1).max(64)).max(64),
})

export type LicensePayload = z.infer<typeof licensePayloadSchema>

export type LicenseCheck =
  | { status: 'valid'; license: LicensePayload; daysRemaining: number }
  | { status: 'expired'; license: LicensePayload }
  | { status: 'not_yet_valid'; license: LicensePayload }
  | { status: 'invalid'; reason: string }

const DAY_MS = 86_400_000

/** 公钥：PEM，或去掉首尾行的单行 base64（SPKI DER），方便放进环境变量 */
export function loadPublicKey(text: string): KeyObject {
  const trimmed = text.trim()
  const key = trimmed.startsWith('-----BEGIN')
    ? createPublicKey(trimmed)
    : createPublicKey({ key: Buffer.from(trimmed, 'base64'), format: 'der', type: 'spki' })
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('许可证公钥必须是 Ed25519')
  return key
}

/** 验签并检查有效期。任何格式问题都归为 invalid（带原因），不抛异常。 */
export function verifyLicense(text: string, publicKey: KeyObject, now = new Date()): LicenseCheck {
  let envelope: z.infer<typeof envelopeSchema>
  try {
    envelope = envelopeSchema.parse(JSON.parse(text))
  } catch {
    return { status: 'invalid', reason: '许可证文件格式不对' }
  }
  const ok = verify(
    null,
    Buffer.from(envelope.payload, 'utf8'),
    publicKey,
    Buffer.from(envelope.signature, 'base64url'),
  )
  if (!ok) return { status: 'invalid', reason: '签名校验失败（文件被改动或不是本产品签发）' }

  let license: LicensePayload
  try {
    license = licensePayloadSchema.parse(
      JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8')),
    )
  } catch {
    return { status: 'invalid', reason: '许可证内容缺字段或字段不合法' }
  }
  const t = now.getTime()
  if (t < Date.parse(license.notBefore ?? license.issuedAt))
    return { status: 'not_yet_valid', license }
  const expires = Date.parse(license.expiresAt)
  if (t >= expires) return { status: 'expired', license }
  return { status: 'valid', license, daysRemaining: Math.floor((expires - t) / DAY_MS) }
}

export async function readLicenseFile(path: string, publicKey: KeyObject, now = new Date()) {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return { status: 'invalid', reason: `读不到许可证文件 ${path}` } satisfies LicenseCheck
  }
  return verifyLicense(text, publicKey, now)
}

/** 设备额度：还能再激活几台（M1 设备激活时调用；超额拒绝激活） */
export function devicesRemaining(check: LicenseCheck, activeDevices: number): number {
  if (check.status !== 'valid') return 0
  return Math.max(check.license.maxDevices - activeDevices, 0)
}

/** 客户（租户）额度 */
export function tenantsRemaining(check: LicenseCheck, tenants: number): number {
  if (check.status !== 'valid') return 0
  return Math.max(check.license.maxTenants - tenants, 0)
}
