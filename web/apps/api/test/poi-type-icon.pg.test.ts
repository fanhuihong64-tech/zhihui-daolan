import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import {
  monochromeSvg,
  normalizeTypeIconPng,
  POI_TYPE_ICON_SIZE,
  PoiIconLibrary,
} from '../src/modules/space/poi-icons.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d9'

/** 彩色测试图（左红右绿、底部半透明蓝），只用于验证单色化，不代表任何真实素材 */
async function colorPng(w = 96, h = 64) {
  const raw = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      raw[i] = x < w / 2 ? 220 : 30
      raw[i + 1] = x < w / 2 ? 40 : 200
      raw[i + 2] = y > h / 2 ? 200 : 60
      raw[i + 3] = y > h / 2 ? 128 : 255
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer()
}

describe('类型图标单色化（纯函数）', () => {
  it('normalizeTypeIconPng：统一 128×128，像素只有纯黑 + 透明（单色）', async () => {
    const out = await normalizeTypeIconPng(await colorPng())
    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(POI_TYPE_ICON_SIZE)
    expect(meta.height).toBe(POI_TYPE_ICON_SIZE)
    const { data, info } = await sharp(out)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(info.width).toBe(POI_TYPE_ICON_SIZE)
    let sawOpaque = false
    let sawTransparent = false
    for (let i = 0; i + 3 < data.length; i += 4) {
      if (data[i + 3] === 0) {
        sawTransparent = true
        continue
      }
      sawOpaque = true
      expect([data[i], data[i + 1], data[i + 2]]).toEqual([0, 0, 0])
    }
    expect(sawOpaque).toBe(true)
    expect(sawTransparent).toBe(true) // 96×64 等比居中到 128 画布，上下留透明
  })

  it('monochromeSvg：fill/stroke 颜色统一 currentColor，none 保留，脚本仍拒收', () => {
    const out = monochromeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="#B4412A" stroke="red"/><circle r="4" fill="none"/></svg>',
    )
    expect(out).toContain('fill="currentColor"')
    expect(out).toContain('stroke="currentColor"')
    expect(out).toContain('fill="none"')
    expect(out).not.toContain('#B4412A')
    expect(() => monochromeSvg('<svg onload="alert(1)"></svg>')).toThrow()
  })
})

describe.skipIf(!hasTestDatabase())('类型自定义图标上传（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  const storage = new MemoryObjectStorage()
  const ids = {} as Record<'project' | 'type', string>

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'poi_type_icon' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'd9',
      'd9',
    ])
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const created = await projects.create({ tenantId: TENANT, name: '图标测试园区', code: 'TI' })
    if (!created.ok) throw new Error('建项目失败')
    ids.project = created.value.id
    app = await buildApp({
      logger: false,
      projects,
      spaces,
      spaceEditor: editor,
      poiEditor: new PoiEditor({ db, assets, spaces: editor }),
      poiIcons: new PoiIconLibrary({ db, storage, assets, spaces: editor }),
      assets,
      storage,
      resolvePrincipal: () =>
        createPrincipal({ userId: null as never, tenantId: TENANT, stepUpAt: new Date() }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    })
    const type = await client.poi.createType({ projectId: ids.project, name: { zh: '茶室' } })
    ids.type = type.id
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  async function storedBytes(assetId: string) {
    const key = (
      await admin.query<{ storage_key: string }>('select storage_key from assets where id = $1', [
        assetId,
      ])
    ).rows[0]?.storage_key as string
    return storage.get(key).then((o) => o?.body as Uint8Array)
  }

  it('上传彩色 PNG：存下来的图标是单色 128×128，类型能引用（types 列表回读 icon）', async () => {
    const updated = await client.poi.uploadTypeIcon({
      id: ids.type,
      file: new File([await colorPng()], 'tea.png', { type: 'image/png' }),
    })
    expect(updated.id).toBe(ids.type)
    expect(updated.icon).not.toBeNull()
    const bytes = await storedBytes(updated.icon?.assetId as string)
    const meta = await sharp(bytes).metadata()
    expect(meta.width).toBe(POI_TYPE_ICON_SIZE)
    expect(meta.height).toBe(POI_TYPE_ICON_SIZE)
    const { data } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    for (let i = 0; i + 3 < data.length; i += 4) {
      if (data[i + 3] !== 0) expect([data[i], data[i + 1], data[i + 2]]).toEqual([0, 0, 0])
    }
    const listed = await client.poi.types({ projectId: ids.project })
    expect(listed.items.find((t) => t.id === ids.type)?.icon?.assetId).toBe(updated.icon?.assetId)
  })

  it('上传 SVG：存下来的 fill 已单色化为 currentColor，类型改指 SVG 资源', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z" fill="#2B5F92"/></svg>'
    const updated = await client.poi.uploadTypeIcon({
      id: ids.type,
      file: new File([svg], 'tea.svg', { type: 'image/svg+xml' }),
    })
    const text = new TextDecoder().decode(await storedBytes(updated.icon?.assetId as string))
    expect(text).toContain('currentColor')
    expect(text).not.toContain('#2B5F92')
  })

  it('类型不存在返回 POI_TYPE_NOT_FOUND；太小的 PNG 返回 POI_ICON_INVALID', async () => {
    const missing = await client.poi
      .uploadTypeIcon({
        id: '019a5d00-0000-7000-8000-000000000099',
        file: new File([await colorPng()], 'x.png', { type: 'image/png' }),
      })
      .catch((e) => e)
    expect(toUserFacingError(missing).key).toBe('POI_TYPE_NOT_FOUND')
    const tiny = await client.poi
      .uploadTypeIcon({
        id: ids.type,
        file: new File([await colorPng(16, 16)], 'tiny.png', { type: 'image/png' }),
      })
      .catch((e) => e)
    expect(toUserFacingError(tiny).key).toBe('POI_ICON_INVALID')
  })
})
