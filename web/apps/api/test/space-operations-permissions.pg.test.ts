import type { AddressInfo } from 'node:net'
import { PERMISSIONS, type Permission } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, type Principal } from '../src/context.js'
import { InMemoryIdempotencyStore } from '../src/idempotency/memory-store.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { SpaceOperations } from '../src/modules/space/operations.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000c1'
const USER = '019a5d00-0000-7000-8000-0000000000c9'

/**
 * 返工一（a/c）：撤回接口的权限与幂等。
 * - 没有 space.poi.create：undo / undo-latest 被权限中间件拒绝；
 * - 有点位权限但没有 device.slot.manage：设备位操作不能撤回，list 里 canUndo=false / forbidden，
 *   undo-latest 跳过它去撤上一条点位操作；
 * - 同一个 Idempotency-Key 连续调两次 undo：第二次原样重放，对象只回滚一次。
 */
describe.skipIf(!hasTestDatabase())('空间撤回的权限与幂等（PostgreSQL + HTTP）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let active: Principal
  const ids = {} as Record<'project' | 'space' | 'poi' | 'slot', string>
  const op = {} as Record<'poi' | 'slot', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'c1',
      'c1',
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '权限员', 'c1@example.test')`,
      [USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '撤回权限园区', 'CP', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status, version)
       values ($1, $2, $3, '{"zh":"北门"}', 300, 100, 'active', 2) returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status, version)
       values ($1, $2, '大厅屏', $3, 40, 200, 0, 0, 'active', 2) returning id`,
      [TENANT, ids.project, ids.space],
    )
    // 点位操作在前、设备位操作在后（undo-latest 应先跳过设备位那条）
    op.poi = await one(
      `insert into space_edit_operations
         (tenant_id, project_id, space_id, batch_id, kind, target_type, target_ids, before, after, actor_user_id, created_at)
       values ($1,$2,$3,uuidv7(),'poi_move','poi',$4::uuid[],$5::jsonb,$6::jsonb,$7, now() - interval '2 minutes')
       returning id`,
      [
        TENANT,
        ids.project,
        ids.space,
        [ids.poi],
        JSON.stringify([{ id: ids.poi, version: 1, x: 100, y: 100 }]),
        JSON.stringify([{ id: ids.poi, version: 2, x: 300, y: 100 }]),
        USER,
      ],
    )
    op.slot = await one(
      `insert into space_edit_operations
         (tenant_id, project_id, space_id, batch_id, kind, target_type, target_ids, before, after, actor_user_id, created_at)
       values ($1,$2,$3,uuidv7(),'slot_move','slot',$4::uuid[],$5::jsonb,$6::jsonb,$7, now() - interval '1 minute')
       returning id`,
      [
        TENANT,
        ids.project,
        ids.space,
        [ids.slot],
        JSON.stringify([{ id: ids.slot, version: 1, x: 20, y: 200, floor: 0, heading: 0 }]),
        JSON.stringify([{ id: ids.slot, version: 2, x: 40, y: 200, floor: 0, heading: 0 }]),
        USER,
      ],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const storage = new MemoryObjectStorage()
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const spaceEditor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const operations = new SpaceOperations({ db, spaces: spaceEditor })
    active = createPrincipal({ userId: USER, tenantId: TENANT })
    app = await buildApp({
      logger: false,
      projects,
      spaces,
      spaceEditor,
      spaceOperations: operations,
      assets,
      storage,
      idempotency: new InMemoryIdempotencyStore(),
      resolvePrincipal: () => active,
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    })
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const asUser = (permissions: string[]) => {
    active = createPrincipal({
      userId: USER,
      tenantId: TENANT,
      permissions: new Set(permissions as Permission[]),
    })
  }

  it('没有 space.poi.create：undo / undo-latest 都被拒', async () => {
    asUser(['space.poi.read'])
    await expect(
      client.spaceOperation.undo({ spaceId: ids.space, id: op.poi }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    await expect(client.spaceOperation.undoLatest({ spaceId: ids.space })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
  })

  it('有点位权限、没有设备位权限：list 标 forbidden，撤回设备位被拒，undo-latest 跳过它', async () => {
    asUser(['space.poi.create', 'space.poi.read'])
    const listed = await client.spaceOperation.list({ spaceId: ids.space })
    const slotItem = listed.items.find((item) => item.id === op.slot)
    expect(slotItem).toMatchObject({
      targetType: 'slot',
      canUndo: false,
      undoBlockedReason: 'forbidden',
    })
    expect(listed.latestUndoableId).toBe(op.poi)

    await expect(
      client.spaceOperation.undo({ spaceId: ids.space, id: op.slot }),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      data: { permission: 'device.slot.manage' },
    })

    // 最近一条是不可撤的设备位操作 → 跳过它，撤上一条点位操作
    const undone = await client.spaceOperation.undoLatest({ spaceId: ids.space })
    expect(undone.operation.id).toBe(op.poi)
    expect(undone.restored.poiIds).toEqual([ids.poi])
    const poi = await admin.query<{ x: number }>('select x from pois where id = $1', [ids.poi])
    expect(poi.rows[0]?.x).toBe(100)
  })

  it('有设备位权限：可以撤回设备位操作（坐标/楼层/朝向回到改前）', async () => {
    asUser([...PERMISSIONS])
    const undone = await client.spaceOperation.undo({ spaceId: ids.space, id: op.slot })
    expect(undone.operation.id).toBe(op.slot)
    const slot = await admin.query<{ x: number; y: number; floor: number; heading: number }>(
      'select x, y, floor, heading from device_slots where id = $1',
      [ids.slot],
    )
    expect(slot.rows[0]).toMatchObject({ x: 20, y: 200, floor: 0, heading: 0 })
  })

  it('同一个 Idempotency-Key 连调两次 undo：只回滚一次，第二次原样重放', async () => {
    asUser([...PERMISSIONS])
    // 再挪一次设备位并记一条新操作
    await admin.query('update device_slots set x = 60, y = 210, version = 4 where id = $1', [
      ids.slot,
    ])
    const second = (
      await admin.query<{ id: string }>(
        `insert into space_edit_operations
           (tenant_id, project_id, space_id, batch_id, kind, target_type, target_ids, before, after, actor_user_id)
         values ($1,$2,$3,uuidv7(),'slot_move','slot',$4::uuid[],$5::jsonb,$6::jsonb,$7)
         returning id`,
        [
          TENANT,
          ids.project,
          ids.space,
          [ids.slot],
          JSON.stringify([{ id: ids.slot, version: 3, x: 20, y: 200, floor: 0, heading: 0 }]),
          JSON.stringify([{ id: ids.slot, version: 4, x: 60, y: 210, floor: 0, heading: 0 }]),
          USER,
        ],
      )
    ).rows[0]?.id as string
    const key = `undo-twice-${Date.now()}`
    const firstCall = await client.spaceOperation.undo(
      { spaceId: ids.space, id: second },
      { context: { idempotencyKey: key } },
    )
    const again = await client.spaceOperation.undo(
      { spaceId: ids.space, id: second },
      { context: { idempotencyKey: key } },
    )
    expect(again).toEqual(firstCall)
    const slot = await admin.query<{ x: number; version: number }>(
      'select x, version from device_slots where id = $1',
      [ids.slot],
    )
    expect(slot.rows[0]).toMatchObject({ x: 20, version: 5 })
    const undos = await admin.query<{ n: number }>(
      `select count(*)::int as n from space_edit_operations where kind = 'undo' and undo_of = $1`,
      [second],
    )
    expect(undos.rows[0]?.n).toBe(1)
  })
})
