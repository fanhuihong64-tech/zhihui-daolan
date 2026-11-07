import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { randomCode, sameHash, sha256Hex } from '../src/modules/device/codes.js'
import { assessHealthByRules, combineAssessors } from '../src/modules/device/health.js'
import { MemoryDeviceGuards } from '../src/modules/device/limits.js'
import {
  DeviceTokenSigner,
  isP256Spki,
  verifyDeviceSignature,
} from '../src/modules/device/tokens.js'

const healthy = {
  seq: 1,
  uptimeSeconds: 100,
  network: { type: 'ethernet' as const, signal: null, ip: '10.0.0.2' },
  storageTotalMb: 32_000,
  storageFreeMb: 16_000,
  memoryTotalMb: 4096,
  memoryFreeMb: 2000,
  cpuPercent: 10,
  temperatureC: 45,
  volume: 50,
  brightness: 80,
  screenOn: true,
  appVersion: '0.3.0',
  contentVersion: null,
  clockSkewMs: 0,
}
const calm = { rebootsLastHour: 0, connectsLastHour: 1 }

describe('设备码与摘要', () => {
  it('只用去掉 0/O/1/I 的字母表', () => {
    for (let i = 0; i < 200; i++) expect(randomCode(12)).toMatch(/^[2-9A-HJ-NP-Z]{12}$/)
  })
  it('摘要比较', () => {
    expect(sameHash('ABCD', sha256Hex('ABCD'))).toBe(true)
    expect(sameHash('ABCE', sha256Hex('ABCD'))).toBe(false)
  })
})

describe('设备令牌', () => {
  it('Ed25519 签发与校验；改一个字节就失效；过期失效', () => {
    const signer = DeviceTokenSigner.ephemeral('k9')
    const { token } = signer.sign({ sub: 'd', tid: 't', pid: 'p', sid: null, cid: 'c' }, 60)
    expect(signer.verify(token)?.sub).toBe('d')
    // 真正翻转签名里的一个字节（原先把末两位换成 AA，签名恰好以 AA 结尾或末位只差填充位时不变，约 1/256 偶发失败）
    const [head, body, sig] = token.split('.') as [string, string, string]
    const bytes = Buffer.from(sig, 'base64url')
    bytes[0] = (bytes[0] ?? 0) ^ 0xff
    expect(signer.verify(`${head}.${body}.${bytes.toString('base64url')}`)).toBeNull()
    expect(signer.verify(token, new Date(Date.now() + 61_000))).toBeNull()
    expect(signer.publicKeyRaw()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // 私钥 PEM 往返（部署时放环境变量）
    const again = DeviceTokenSigner.fromEnv(
      Buffer.from(signer.privateKeyPem()).toString('base64'),
      'k9',
    )
    expect(again.verify(token)?.cid).toBe('c')
  })
  it('ES256 设备签名校验与公钥格式检查', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const sig = sign('sha256', Buffer.from('hello'), {
      key: privateKey,
      dsaEncoding: 'der',
    }).toString('base64')
    expect(isP256Spki(spki)).toBe(true)
    expect(verifyDeviceSignature(spki, 'hello', sig)).toBe(true)
    expect(verifyDeviceSignature(spki, 'hellp', sig)).toBe(false)
    const ed = generateKeyPairSync('ed25519')
      .publicKey.export({ format: 'der', type: 'spki' })
      .toString('base64')
    expect(isP256Spki(ed)).toBe(false)
  })
})

describe('健康规则', () => {
  it('正常 → ok', () => {
    expect(assessHealthByRules(healthy, calm)).toEqual({ health: 'ok', issues: [] })
  })
  it('过热、存储不足、时钟偏差、重启循环、频繁重连', () => {
    const r = assessHealthByRules(
      { ...healthy, temperatureC: 72, storageFreeMb: 300, clockSkewMs: -90_000 },
      { rebootsLastHour: 3, connectsLastHour: 7 },
    )
    expect(r.health).toBe('critical')
    expect(r.issues.map((i) => i.code)).toEqual([
      'temperature_high',
      'storage_low',
      'clock_skew',
      'reboot_loop',
      'connection_flapping',
    ])
  })
  it('合并评估器取最严重的结论（预留模型版）', () => {
    const model = () => ({
      health: 'warning' as const,
      issues: [{ code: 'model_anomaly', level: 'warning' as const, message: '模型判定异常' }],
    })
    const r = combineAssessors(assessHealthByRules, model)(healthy, calm)
    expect(r).toMatchObject({ health: 'warning', issues: [{ code: 'model_anomaly' }] })
  })
})

describe('进程内限流与 nonce', () => {
  it('超限返回等待秒数；nonce 只能用一次', async () => {
    const guards = new MemoryDeviceGuards()
    expect(await guards.hit('k', 2, 60)).toBe(0)
    expect(await guards.hit('k', 2, 60)).toBe(0)
    expect(await guards.hit('k', 2, 60)).toBeGreaterThan(0)
    expect(await guards.claimNonce('n', 60)).toBe(true)
    expect(await guards.claimNonce('n', 60)).toBe(false)
  })
})
