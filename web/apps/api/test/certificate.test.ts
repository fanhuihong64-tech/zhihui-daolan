import { describe, expect, it } from 'vitest'
import {
  CERT_ALERT_DAYS,
  CERT_WARN_DAYS,
  CertificateMonitor,
  classify,
  hostOf,
  tlsTargetOf,
} from '../src/modules/platform/certificate.js'

const DAY = 86_400_000
const now = new Date('2026-11-13T00:00:00.000Z')
const after = (days: number) => new Date(now.getTime() + days * DAY)

describe('证书目标与状态', () => {
  it('只有 https 地址能握手：默认 443，自定义端口照用，http 返回 null', () => {
    expect(tlsTargetOf('https://admin.example.com')).toEqual({
      host: 'admin.example.com',
      port: 443,
    })
    expect(tlsTargetOf('https://admin.example.com:8443/x')).toEqual({
      host: 'admin.example.com',
      port: 8443,
    })
    expect(tlsTargetOf('http://localhost:5173')).toBeNull()
    expect(tlsTargetOf('不是网址')).toBeNull()
    expect(hostOf('http://localhost:5173')).toBe('localhost')
    expect(hostOf('不是网址')).toBeNull()
  })

  it('剩余天数：没过期向上取整，已过期为负数', () => {
    expect(classify(after(90), now).daysLeft).toBe(90)
    expect(classify(new Date(now.getTime() + 13.5 * DAY), now).daysLeft).toBe(14)
    expect(classify(new Date(now.getTime() - 0.5 * DAY), now).daysLeft).toBe(-1)
    expect(classify(new Date(now.getTime() - 3 * DAY), now).daysLeft).toBe(-3)
  })

  it('阈值：30 天内 expiring、14 天内 critical、过期 expired、其余 ok', () => {
    expect(classify(after(CERT_WARN_DAYS + 1), now).status).toBe('ok')
    expect(classify(after(CERT_WARN_DAYS), now).status).toBe('expiring')
    expect(classify(after(CERT_ALERT_DAYS + 1), now).status).toBe('expiring')
    expect(classify(after(CERT_ALERT_DAYS), now).status).toBe('critical')
    expect(classify(after(1), now).status).toBe('critical')
    expect(classify(after(0), now).status).toBe('expired')
  })
})

describe('证书监视器', () => {
  const base = { adminUrl: 'https://admin.example.com', apiPublicUrl: 'http://127.0.0.1:3000' }

  it('对后台域名握手读取，并给出域名、来源与剩余天数', async () => {
    const seen: string[] = []
    const monitor = new CertificateMonitor({
      ...base,
      certFile: null,
      now: () => now,
      readTls: async (host, port) => {
        seen.push(`${host}:${port}`)
        return after(20)
      },
    })
    expect(await monitor.read()).toEqual({
      host: 'admin.example.com',
      source: 'tls',
      expiresAt: after(20).toISOString(),
      daysLeft: 20,
      status: 'expiring',
      detail: '对 admin.example.com:443 做 TLS 握手读取',
    })
    expect(seen).toEqual(['admin.example.com:443'])
  })

  it('配了证书文件就读文件，不再握手', async () => {
    const monitor = new CertificateMonitor({
      ...base,
      certFile: '/etc/ssl/fullchain.pem',
      now: () => now,
      readPemFile: async () => after(200),
      readTls: async () => {
        throw new Error('不该握手')
      },
    })
    const reading = await monitor.read()
    expect(reading.source).toBe('file')
    expect(reading.status).toBe('ok')
    expect(reading.detail).toContain('/etc/ssl/fullchain.pem')
  })

  it('读不到证书时是「无法读取」，不抛错；过期的证书照样读得出到期日', async () => {
    const broken = new CertificateMonitor({
      ...base,
      certFile: null,
      now: () => now,
      readTls: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    })
    expect(await broken.read()).toEqual({
      host: 'admin.example.com',
      source: null,
      expiresAt: null,
      daysLeft: null,
      status: 'unknown',
      detail: '无法读取：connect ECONNREFUSED',
    })

    const expired = new CertificateMonitor({
      ...base,
      certFile: null,
      now: () => now,
      readTls: async () => after(-2),
    })
    const reading = await expired.read()
    expect(reading.status).toBe('expired')
    expect(reading.daysLeft).toBe(-2)
  })

  it('对外地址不是 https 时不握手，直接说没有证书可读', async () => {
    const monitor = new CertificateMonitor({
      adminUrl: 'http://admin.example.com',
      apiPublicUrl: 'http://127.0.0.1:3000',
      certFile: null,
      now: () => now,
    })
    const reading = await monitor.read()
    expect(reading.status).toBe('unknown')
    expect(reading.host).toBe('admin.example.com')
    expect(reading.detail).toContain('不是 https')
  })

  it('结果在进程内缓存，过了有效期才重新读', async () => {
    let calls = 0
    let clock = now
    const monitor = new CertificateMonitor({
      ...base,
      certFile: null,
      ttlMs: 10 * 60_000,
      now: () => clock,
      readTls: async () => {
        calls += 1
        return after(20)
      },
    })
    await monitor.read()
    await monitor.read()
    expect(calls).toBe(1)
    clock = new Date(now.getTime() + 11 * 60_000)
    await monitor.read()
    expect(calls).toBe(2)
  })

  it('读失败也缓存，避免每次开页面都卡 5 秒', async () => {
    let calls = 0
    const monitor = new CertificateMonitor({
      ...base,
      certFile: null,
      now: () => now,
      readTls: async () => {
        calls += 1
        throw new Error('握手超时')
      },
    })
    await monitor.read()
    await monitor.read()
    expect(calls).toBe(1)
  })
})
