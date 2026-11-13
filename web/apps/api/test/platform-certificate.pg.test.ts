import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CertificateMonitor } from '../src/modules/platform/certificate.js'
import { PlatformService } from '../src/modules/platform/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const USER = '019a5d00-0000-7000-8000-0000000000f9'
const DAY = 86_400_000
const NOW = new Date('2026-11-13T00:00:00.000Z')

/** 证书到期日由用例给定：daysUntilExpiry 天后到期 */
const expiry = (daysUntilExpiry: number) => new Date(NOW.getTime() + daysUntilExpiry * DAY)

describe.skipIf(!hasTestDatabase())('平台服务：对外证书与到期提醒', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  const actor = { tenantId: TENANT, userId: USER }

  function service(daysUntilExpiry: number, now = NOW) {
    return new PlatformService({
      db: createDatabase(pool),
      version: 'test',
      ttsEdgeUrl: null,
      storageEnv: {},
      certificate: new CertificateMonitor({
        adminUrl: 'https://admin.example.com',
        apiPublicUrl: 'http://127.0.0.1:3000',
        certFile: null,
        now: () => now,
        readTls: async () => expiry(daysUntilExpiry),
      }),
    })
  }

  const reminderEvents = async () =>
    (
      await admin.query<{ type: string; payload: { host: string | null; daysLeft: number } }>(
        `select type, payload from outbox where tenant_id = $1 and type = 'system.certificate.expiring' order by occurred_at`,
        [TENANT],
      )
    ).rows

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'zhijing_certificate' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query(
      `insert into tenants (id, name, slug, kind) values ($1, '知径平台', 'platform', 'platform')`,
      [TENANT],
    )
    await admin.query(`insert into users (id, email, display_name) values ($1, 'c@a.test', 'c')`, [
      USER,
    ])
    pool = createPool({ url: database.appUrl })
  }, 60_000)

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('系统状态带出实测证书：域名、到期日、剩余天数、状态', async () => {
    const system = await service(90).system(actor)
    expect(system.certificate).toEqual({
      host: 'admin.example.com',
      source: 'tls',
      expiresAt: expiry(90).toISOString(),
      daysLeft: 90,
      status: 'ok',
      detail: '对 admin.example.com:443 做 TLS 握手读取',
    })
    // 还早，不发提醒
    expect(await reminderEvents()).toEqual([])
  })

  it('14 天内到期发一次提醒事件，重复打开系统状态页不重复发', async () => {
    await service(10).system(actor)
    const events = await reminderEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.payload).toEqual({
      host: 'admin.example.com',
      expiresAt: expiry(10).toISOString(),
      daysLeft: 10,
    })

    // 同一张证书：第二天再看，到期日没变，不再发
    await service(10, new Date(NOW.getTime() + DAY)).system(actor)
    expect(await reminderEvents()).toHaveLength(1)
  })

  it('换了证书（到期日变了）再提醒一次；读不到证书时不提醒', async () => {
    await service(7).system(actor)
    expect(await reminderEvents()).toHaveLength(2)

    const unknown = new PlatformService({
      db: createDatabase(pool),
      version: 'test',
      ttsEdgeUrl: null,
      storageEnv: {},
      certificate: new CertificateMonitor({
        adminUrl: 'https://admin.example.com',
        apiPublicUrl: 'http://127.0.0.1:3000',
        certFile: null,
        now: () => NOW,
        readTls: async () => {
          throw new Error('connect ECONNREFUSED')
        },
      }),
    })
    const system = await unknown.system(actor)
    expect(system.certificate.status).toBe('unknown')
    expect(await reminderEvents()).toHaveLength(2)
  })
})
