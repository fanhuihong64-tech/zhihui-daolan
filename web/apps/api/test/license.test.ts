import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  devicesRemaining,
  LICENSE_FORMAT,
  type LicensePayload,
  loadPublicKey,
  tenantsRemaining,
  verifyLicense,
} from '../src/license/license.js'

// 测试里现生成一对密钥代替发证工具（真实私钥不进仓库）
const { privateKey, publicKey } = generateKeyPairSync('ed25519')

const payload: LicensePayload = {
  licenseId: 'LIC-TEST-0001',
  licensee: '测试单位',
  issuedAt: '2026-11-01T00:00:00.000Z',
  expiresAt: '2027-11-01T00:00:00.000Z',
  maxTenants: 3,
  maxDevices: 50,
  features: ['release', 'ops'],
}

function issue(p: unknown, key: KeyObject = privateKey) {
  const encoded = Buffer.from(JSON.stringify(p)).toString('base64url')
  const signature = sign(null, Buffer.from(encoded, 'utf8'), key).toString('base64url')
  return JSON.stringify({ format: LICENSE_FORMAT, payload: encoded, signature })
}

const now = new Date('2026-11-08T00:00:00.000Z')

describe('离线许可证', () => {
  it('签名正确且在有效期内：valid，额度可算', () => {
    const check = verifyLicense(issue(payload), publicKey, now)
    expect(check).toMatchObject({ status: 'valid', license: { maxDevices: 50 } })
    expect(check.status === 'valid' && check.daysRemaining).toBe(358)
    expect(devicesRemaining(check, 48)).toBe(2)
    expect(devicesRemaining(check, 60)).toBe(0)
    expect(tenantsRemaining(check, 1)).toBe(2)
  })

  it('改了内容或换了私钥：签名校验失败', () => {
    const text = JSON.parse(issue(payload))
    const tampered = Buffer.from(JSON.stringify({ ...payload, maxDevices: 9999 })).toString(
      'base64url',
    )
    expect(
      verifyLicense(JSON.stringify({ ...text, payload: tampered }), publicKey, now),
    ).toMatchObject({ status: 'invalid' })
    const other = generateKeyPairSync('ed25519').privateKey
    expect(verifyLicense(issue(payload, other), publicKey, now).status).toBe('invalid')
  })

  it('过期与未生效；无效许可证额度为 0', () => {
    const expired = verifyLicense(issue(payload), publicKey, new Date('2027-11-01T00:00:00.000Z'))
    expect(expired.status).toBe('expired')
    expect(devicesRemaining(expired, 0)).toBe(0)
    expect(
      verifyLicense(issue({ ...payload, notBefore: '2026-12-01T00:00:00.000Z' }), publicKey, now)
        .status,
    ).toBe('not_yet_valid')
  })

  it('格式不对、缺字段都归为 invalid，不抛异常', () => {
    expect(verifyLicense('not json', publicKey, now).status).toBe('invalid')
    expect(verifyLicense(issue({ licenseId: 'x' }), publicKey, now).status).toBe('invalid')
  })

  it('公钥支持 PEM 与单行 base64；非 Ed25519 拒绝', () => {
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const der = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    expect(verifyLicense(issue(payload), loadPublicKey(pem), now).status).toBe('valid')
    expect(verifyLicense(issue(payload), loadPublicKey(der), now).status).toBe('valid')
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey
    expect(() => loadPublicKey(rsa.export({ type: 'spki', format: 'pem' }).toString())).toThrow()
  })
})
