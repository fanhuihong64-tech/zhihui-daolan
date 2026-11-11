import { createDatabase, createPool, devices, inArray, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withConfigState } from '../src/modules/device/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d6'
const T0 = new Date('2026-11-10T00:00:00.000Z')
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000)

/**
 * F6：R7 的「失败后曾追上」心跳取证旧实现把全部候选设备的心跳按时间全局取 5000 条
 * 封顶——设备/心跳一多，靠后设备的达标心跳被挤掉，误判 failed。改成 SQL 按设备
 * 聚合后：每台候选设备只判自己的失败后心跳。本套件构造 6000 条填充心跳把旧封顶
 * 挤爆，断言靠后设备仍判 syncing；另有一台「追上又漂移」（达标心跳不是最新一条）
 * 断言语义不缩水。
 */
describe.skipIf(!hasTestDatabase())('F6 配置心跳取证按设备聚合（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>
  const ids = {} as Record<'project' | 'space' | 'a' | 'b' | 'c', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'd6',
      'd6',
      ['release'],
    ])
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '心跳取证园区', 'HB', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    // 三台设备同口径：期望音量 66、实际停在 40（漂移），都有一条已失败完结的配置指令
    for (const k of ['a', 'b', 'c'] as const) {
      ids[k] = await one(
        `insert into devices (tenant_id, project_id, name, lifecycle, space_id, desired_config, applied_config)
         values ($1, $2, $3, 'active', $4, '{"volume": 66}'::jsonb, '{"volume": 40}'::jsonb) returning id`,
        [TENANT, ids.project, `屏-${k}`, ids.space],
      )
      await admin.query(
        `insert into device_commands (tenant_id, device_id, kind, params, status, expires_at, completed_at)
         values ($1, $2, 'setVolume', '{"level": 66}'::jsonb, 'failed', $3, $4)`,
        [TENANT, ids[k], at(86_400), T0],
      )
    }
    // A：6000 条失败后心跳，全不达标——既是填充（挤爆旧的全局 5000 封顶），也验证不误判
    await admin.query(
      `insert into device_heartbeats (tenant_id, device_id, received_at, payload)
       select $1, $2, $3::timestamptz + (i || ' seconds')::interval, '{"volume": 10}'::jsonb
         from generate_series(1, 6000) as i`,
      [TENANT, ids.a, T0],
    )
    // B：达标心跳排在 A 的 6000 条之后（旧实现取不到）→ 曾追上
    await admin.query(
      `insert into device_heartbeats (tenant_id, device_id, received_at, payload) values
         ($1, $2, $3, '{"volume": 10}'::jsonb),
         ($1, $2, $4, '{"volume": 66}'::jsonb)`,
      [TENANT, ids.b, at(7000), at(8000)],
    )
    // C：先达标、最新一条又漂移——「曾追上」看的是失败后出现过，不是只看最新一条
    await admin.query(
      `insert into device_heartbeats (tenant_id, device_id, received_at, payload) values
         ($1, $2, $3, '{"volume": 66}'::jsonb),
         ($1, $2, $4, '{"volume": 30}'::jsonb)`,
      [TENANT, ids.c, at(100), at(200)],
    )
    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
  })

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('6000 条填充心跳之外：靠后设备的达标心跳仍算追上（syncing），从未达标的是 failed', async () => {
    const rows = await withTenant(db, TENANT, (tx) =>
      tx
        .select()
        .from(devices)
        .where(inArray(devices.id, [ids.a, ids.b, ids.c])),
    )
    const out = await withConfigState(db, TENANT, rows, at(9000))
    const byId = new Map(out.map((d) => [d.id, d.configStatus]))
    expect(byId.get(ids.a)).toBe('failed')
    expect(byId.get(ids.b)).toBe('syncing')
    expect(byId.get(ids.c)).toBe('syncing')
  })
})
