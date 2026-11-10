import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkDatasetReferences, type Dataset, datasetSchema } from '@zhijing/contract'
import { type CornerGeoref, type GeoCrs, type LngLat, pixelToGeo, toWgs84 } from '@zhijing/core'
import type { ObjectStorage } from '@zhijing/storage'
import type pg from 'pg'
import { assetStorageKey, type DatasetFile, imageSize, readDatasetFile } from './files.ts'

export interface ImportTarget {
  /** 导入到哪个租户 */
  tenantId: string
  /** 租户不存在时用这个名称与 slug 新建 */
  tenantName: string
  tenantSlug: string
}

export interface ImportDeps {
  /** 管理账号连接：只用来确保租户存在（应用账号对 tenants 只有 SELECT） */
  admin: pg.ClientBase
  /** 应用账号连接（zhijing_app，RLS 生效）：所有业务数据以租户身份写入 */
  app: pg.ClientBase
  storage: ObjectStorage
  log?: (message: string) => void
}

export interface TableStats {
  inserted: number
  updated: number
  unchanged: number
  /** 库里有、本次数据集里已没有的对象（不自动删除，只报告） */
  stale: number
}

export interface ImportReport {
  projectId: string
  tenantCreated: boolean
  /** 本次为该项目补种的预置点位类型数（R17；数据集已带同名的不重种） */
  presetPoiTypesSeeded: number
  assets: { uploaded: number; reused: number }
  project: 'inserted' | 'updated' | 'unchanged'
  spaces: TableStats
  poiTypes: TableStats
  pois: TableStats & { geoFromGeoref: number; geoSurveyed: number }
  routes: TableStats
  devices: TableStats & { outsideGeoref: string[] }
}

export class DatasetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DatasetError'
  }
}

/** 读取并校验 dataset.json（结构 + 引用一致性） */
export async function loadDataset(dir: string): Promise<Dataset> {
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(join(dir, 'dataset.json'), 'utf8'))
  } catch (error) {
    throw new DatasetError(`读不了 ${join(dir, 'dataset.json')}：${(error as Error).message}`)
  }
  const parsed = datasetSchema.safeParse(raw)
  if (!parsed.success) {
    const lines = parsed.error.issues
      .slice(0, 20)
      .map((i) => `  - ${i.path.join('.') || '(根)'}：${i.message}`)
    throw new DatasetError(`dataset.json 不符合知径数据集格式 v1：\n${lines.join('\n')}`)
  }
  const issues = checkDatasetReferences(parsed.data)
  if (issues.length)
    throw new DatasetError(`dataset.json 引用不一致：\n  - ${issues.join('\n  - ')}`)
  return parsed.data
}

const emptyStats = (): TableStats => ({ inserted: 0, updated: 0, unchanged: 0, stale: 0 })

/** EWKT 点参数：null 或 'SRID=4326;POINT(lng lat)' */
const point = (p: LngLat | null) => (p ? `SRID=4326;POINT(${p.lng} ${p.lat})` : null)

function polylineLength(points: ReadonlyArray<readonly [number, number]>): number {
  let total = 0
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1] as readonly [number, number]
    const [x1, y1] = points[i] as readonly [number, number]
    total += Math.hypot(x1 - x0, y1 - y0)
  }
  return Math.round(total * 100) / 100
}

/**
 * 通用 upsert：按 (tenant_id, project_id, import_key) 冲突时更新；内容没变的行不更新（version 不涨）。
 * 返回该行 ID 与这次是新增、更新还是未变。
 */
async function upsert(
  client: pg.ClientBase,
  table: string,
  base: { tenantId: string; projectId: string; importKey: string },
  columns: Record<string, { value: unknown; cast?: string; merge?: string }>,
): Promise<{ id: string; outcome: 'inserted' | 'updated' | 'unchanged' }> {
  const names = Object.keys(columns)
  const values = [
    base.tenantId,
    base.projectId,
    base.importKey,
    ...names.map((n) => columns[n]?.value),
  ]
  const placeholders = names.map((n, i) => {
    const cast = columns[n]?.cast
    return cast ? `$${i + 4}::${cast}` : `$${i + 4}`
  })
  const target = (n: string) => columns[n]?.merge ?? `excluded.${n}`
  const sqlText = `
    insert into ${table} (tenant_id, project_id, import_key, ${names.join(', ')})
    values ($1, $2, $3, ${placeholders.join(', ')})
    on conflict (tenant_id, project_id, import_key) where import_key is not null
    do update set ${names.map((n) => `${n} = ${target(n)}`).join(', ')}, version = ${table}.version + 1
      where (${names.map((n) => `${table}.${n}`).join(', ')}) is distinct from (${names.map(target).join(', ')})
    returning id, (xmax = 0) as inserted`
  const { rows } = await client.query<{ id: string; inserted: boolean }>(sqlText, values)
  const row = rows[0]
  if (row) return { id: row.id, outcome: row.inserted ? 'inserted' : 'updated' }
  const existing = await client.query<{ id: string }>(
    `select id from ${table} where tenant_id = $1 and project_id = $2 and import_key = $3`,
    [base.tenantId, base.projectId, base.importKey],
  )
  const id = existing.rows[0]?.id
  if (!id) throw new Error(`${table} ${base.importKey} 写入后找不到`)
  return { id, outcome: 'unchanged' }
}

function count(stats: TableStats, outcome: 'inserted' | 'updated' | 'unchanged') {
  stats[outcome] += 1
}

async function countStale(
  client: pg.ClientBase,
  table: string,
  tenantId: string,
  projectId: string,
  keys: string[],
): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    `select count(*) as n from ${table}
      where tenant_id = $1 and project_id = $2 and import_key is not null
        and deleted_at is null and not (import_key = any($3::text[]))`,
    [tenantId, projectId, keys],
  )
  return Number(rows[0]?.n ?? 0)
}

/**
 * 把一个数据集目录幂等地导入到租户：
 * 1. 校验 dataset.json 与资源文件（底图尺寸与声明一致）
 * 2. 确保租户存在（管理账号）
 * 3. 资源按内容哈希写入对象存储（已存在的跳过），assets 表登记元数据
 * 4. 在一个事务里以租户身份 upsert 项目、空间、点位类型、点位、路线、设备
 *    （经纬度从 crs 转成 WGS-84；点位缺经纬度时按空间两角配准推算）
 * 重复执行同一数据集：不新增行，内容没变的行不更新。
 */
export async function importDataset(
  dir: string,
  target: ImportTarget,
  deps: ImportDeps,
): Promise<ImportReport> {
  const log = deps.log ?? (() => {})
  const dataset = await loadDataset(dir)
  const crs: GeoCrs = dataset.crs
  const wgs = (p: { lng: number; lat: number } | null) => (p ? toWgs84(p, crs) : null)

  // ---- 1. 资源文件 ----
  const fileRefs = new Set<string>()
  for (const s of dataset.spaces) {
    if (s.basemap) fileRefs.add(s.basemap.file)
    if (s.compass) fileRefs.add(s.compass.file)
  }
  for (const t of dataset.poiTypes) if (t.icon) fileRefs.add(t.icon.file)
  for (const p of dataset.pois) if (p.icon) fileRefs.add(p.icon.file)
  const files = new Map<string, DatasetFile>()
  for (const path of fileRefs) files.set(path, await readDatasetFile(dir, path))
  for (const s of dataset.spaces) {
    if (!s.basemap) continue
    const size = imageSize((files.get(s.basemap.file) as DatasetFile).bytes)
    if (size && (size.width !== s.basemap.width || size.height !== s.basemap.height)) {
      throw new DatasetError(
        `空间 ${s.key} 的底图实际是 ${size.width}×${size.height}，dataset.json 写的是 ${s.basemap.width}×${s.basemap.height}`,
      )
    }
  }

  // ---- 2. 租户 ----
  const tenant = await deps.admin.query(
    `insert into tenants (id, name, slug) values ($1, $2, $3) on conflict (id) do nothing returning id`,
    [target.tenantId, target.tenantName, target.tenantSlug],
  )
  const tenantCreated = tenant.rowCount === 1
  if (tenantCreated) log(`新建租户「${target.tenantName}」`)

  const report: ImportReport = {
    projectId: '',
    tenantCreated,
    presetPoiTypesSeeded: 0,
    assets: { uploaded: 0, reused: 0 },
    project: 'unchanged',
    spaces: emptyStats(),
    poiTypes: emptyStats(),
    pois: { ...emptyStats(), geoFromGeoref: 0, geoSurveyed: 0 },
    routes: emptyStats(),
    devices: { ...emptyStats(), outsideGeoref: [] },
  }

  const { app } = deps
  await app.query('BEGIN')
  try {
    await app.query(`select set_config('app.tenant_id', $1, true)`, [target.tenantId])

    // ---- 3. 资源：先写对象存储，再登记元数据（同租户同哈希只存一份） ----
    const assetIds = new Map<string, string>()
    for (const file of files.values()) {
      const key = assetStorageKey(target.tenantId, file.sha256, file.path)
      const existing = await deps.storage.head(key)
      if (existing && existing.byteSize === file.bytes.byteLength) report.assets.reused += 1
      else {
        await deps.storage.put(key, file.bytes, { contentType: file.contentType })
        report.assets.uploaded += 1
      }
      const name = file.path.split('/').pop() ?? file.path
      const { rows } = await app.query<{ id: string }>(
        `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size, original_name)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (tenant_id, sha256) do update set storage_key = excluded.storage_key
           where assets.storage_key is distinct from excluded.storage_key
         returning id`,
        [target.tenantId, file.sha256, key, file.contentType, file.bytes.byteLength, name],
      )
      const id =
        rows[0]?.id ??
        (
          await app.query<{ id: string }>(
            'select id from assets where tenant_id = $1 and sha256 = $2',
            [target.tenantId, file.sha256],
          )
        ).rows[0]?.id
      if (!id) throw new Error(`资源 ${file.path} 登记失败`)
      assetIds.set(file.path, id)
    }
    const assetOf = (ref: { file: string } | null) =>
      ref ? (assetIds.get(ref.file) ?? null) : null

    // ---- 4. 项目（按租户内短码 upsert） ----
    const p = dataset.project
    const projectColumns = [
      p.name,
      p.status,
      p.kind,
      p.address,
      p.timeZone,
      p.languages,
      point(wgs(p.center)),
    ]
    const project = await app.query<{ id: string; inserted: boolean }>(
      `insert into projects (tenant_id, code, name, status, kind, address, time_zone, languages, center)
       values ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9::geometry)
       on conflict (tenant_id, code) where deleted_at is null
       do update set name = excluded.name, status = excluded.status, kind = excluded.kind,
         address = excluded.address, time_zone = excluded.time_zone, languages = excluded.languages,
         center = excluded.center, version = projects.version + 1
         where (projects.name, projects.status, projects.kind, projects.address, projects.time_zone, projects.languages, projects.center)
           is distinct from (excluded.name, excluded.status, excluded.kind, excluded.address, excluded.time_zone, excluded.languages, excluded.center)
       returning id, (xmax = 0) as inserted`,
      [target.tenantId, p.code, ...projectColumns],
    )
    let projectId = project.rows[0]?.id
    report.project = project.rows[0]
      ? project.rows[0].inserted
        ? 'inserted'
        : 'updated'
      : 'unchanged'
    if (!projectId) {
      const { rows } = await app.query<{ id: string }>(
        'select id from projects where tenant_id = $1 and code = $2 and deleted_at is null',
        [target.tenantId, p.code],
      )
      projectId = rows[0]?.id
    }
    if (!projectId) throw new Error(`项目 ${p.code} 写入后找不到`)
    report.projectId = projectId
    const scope = (importKey: string) => ({ tenantId: target.tenantId, projectId, importKey })

    // ---- 5. 空间 ----
    const spaceIds = new Map<string, string>()
    const georefs = new Map<string, CornerGeoref>()
    for (const s of dataset.spaces) {
      const topLeft = wgs(s.georef?.topLeft ?? null)
      const bottomRight = wgs(s.georef?.bottomRight ?? null)
      if (s.basemap && topLeft && bottomRight) {
        georefs.set(s.key, {
          width: s.basemap.width,
          height: s.basemap.height,
          topLeft,
          bottomRight,
        })
      }
      const r = await upsert(app, 'spaces', scope(s.key), {
        kind: { value: s.kind },
        name: { value: JSON.stringify(s.name), cast: 'jsonb' },
        floor: { value: s.floor },
        sort: { value: s.sort },
        basemap_asset_id: { value: assetOf(s.basemap), cast: 'uuid' },
        basemap_width: { value: s.basemap?.width ?? null, cast: 'int' },
        basemap_height: { value: s.basemap?.height ?? null, cast: 'int' },
        compass_asset_id: { value: assetOf(s.compass), cast: 'uuid' },
        georef_top_left: { value: point(topLeft), cast: 'geometry' },
        georef_bottom_right: { value: point(bottomRight), cast: 'geometry' },
        north_bearing: { value: s.northBearing },
        entrance_geo: { value: point(wgs(s.entrance?.geo ?? null)), cast: 'geometry' },
        entrance_x: { value: s.entrance?.pixel?.x ?? null, cast: 'float8' },
        entrance_y: { value: s.entrance?.pixel?.y ?? null, cast: 'float8' },
      })
      spaceIds.set(s.key, r.id)
      count(report.spaces, r.outcome)
    }

    // ---- 6. 点位类型 ----
    const typeIds = new Map<string, string>()
    for (const t of dataset.poiTypes) {
      const r = await upsert(app, 'poi_types', scope(t.key), {
        name: { value: JSON.stringify(t.name), cast: 'jsonb' },
        icon_asset_id: { value: assetOf(t.icon), cast: 'uuid' },
        sort: { value: t.sort },
      })
      typeIds.set(t.key, r.id)
      count(report.poiTypes, r.outcome)
    }

    // ---- 6b. 预置类型补种（R17）：与后台新建项目的预置清单保持一致
    // （apps/api 的 poi-type-presets.ts 与迁移 0026），数据集已带同名的不覆盖、不重种 ----
    const seeded = await app.query(
      `insert into poi_types (tenant_id, project_id, name, icon_key, sort)
       select $1, $2, preset.name, preset.icon_key, preset.sort
       from (values
         ('{"zh": "景点"}'::jsonb, 'ic_poi_scenic', 10),
         ('{"zh": "展馆"}'::jsonb, 'ic_poi_exhibition', 20),
         ('{"zh": "纪念馆"}'::jsonb, 'ic_poi_memorial', 30),
         ('{"zh": "游客中心"}'::jsonb, 'ic_poi_visitor_center', 40),
         ('{"zh": "售票处"}'::jsonb, 'ic_poi_ticket', 50),
         ('{"zh": "卫生间"}'::jsonb, 'ic_poi_toilet', 60),
         ('{"zh": "停车场"}'::jsonb, 'ic_poi_parking', 70),
         ('{"zh": "出入口"}'::jsonb, 'ic_poi_entrance', 80),
         ('{"zh": "餐饮"}'::jsonb, 'ic_poi_food', 90),
         ('{"zh": "购物"}'::jsonb, 'ic_poi_shop', 100),
         ('{"zh": "医务室"}'::jsonb, 'ic_poi_medical', 110),
         ('{"zh": "休息区"}'::jsonb, 'ic_poi_rest', 120),
         ('{"zh": "观景台"}'::jsonb, 'ic_poi_viewpoint', 130)
       ) as preset(name, icon_key, sort)
       where not exists (
         select 1 from poi_types t
         where t.project_id = $2 and t.deleted_at is null and t.name ->> 'zh' = preset.name ->> 'zh'
       )
       returning id`,
      [target.tenantId, projectId],
    )
    report.presetPoiTypesSeeded = seeded.rowCount ?? 0
    if (report.presetPoiTypesSeeded) log(`补种预置点位类型 ${report.presetPoiTypesSeeded} 个`)

    // ---- 7. 点位：有实测经纬度用实测，否则按空间配准推算 ----
    for (const poi of dataset.pois) {
      let geo = wgs(poi.geo)
      let geoSource: 'surveyed' | 'georef' | null = geo ? 'surveyed' : null
      const ref = georefs.get(poi.space)
      if (!geo && ref) {
        geo = pixelToGeo(ref, poi.pixel)
        geoSource = 'georef'
      }
      if (geoSource === 'georef') report.pois.geoFromGeoref += 1
      if (geoSource === 'surveyed') report.pois.geoSurveyed += 1
      const r = await upsert(app, 'pois', scope(poi.key), {
        space_id: { value: spaceIds.get(poi.space), cast: 'uuid' },
        type_id: { value: poi.type ? typeIds.get(poi.type) : null, cast: 'uuid' },
        name: { value: JSON.stringify(poi.name), cast: 'jsonb' },
        intro: { value: poi.intro ? JSON.stringify(poi.intro) : null, cast: 'jsonb' },
        x: { value: poi.pixel.x, cast: 'float8' },
        y: { value: poi.pixel.y, cast: 'float8' },
        floor: { value: poi.floor },
        location: { value: point(geo), cast: 'geometry' },
        geo_source: { value: geoSource },
        icon_asset_id: { value: assetOf(poi.icon), cast: 'uuid' },
      })
      count(report.pois, r.outcome)
    }

    // ---- 8. 路线 ----
    for (const route of dataset.routes) {
      const r = await upsert(app, 'routes', scope(route.key), {
        space_id: { value: spaceIds.get(route.space), cast: 'uuid' },
        kind: { value: route.kind },
        name: { value: route.name ? JSON.stringify(route.name) : null, cast: 'jsonb' },
        points: { value: JSON.stringify(route.points), cast: 'jsonb' },
        length_px: { value: polylineLength(route.points), cast: 'float8' },
      })
      count(report.routes, r.outcome)
    }

    // ---- 9. 设备：最后在线时间只前进不后退（设备接入网关后，旧数据集不会把它改回去） ----
    for (const d of dataset.devices) {
      const geo = wgs(d.geo)
      const ref = d.space ? georefs.get(d.space) : undefined
      if (geo && ref) {
        const inside =
          geo.lng >= Math.min(ref.topLeft.lng, ref.bottomRight.lng) &&
          geo.lng <= Math.max(ref.topLeft.lng, ref.bottomRight.lng) &&
          geo.lat >= Math.min(ref.topLeft.lat, ref.bottomRight.lat) &&
          geo.lat <= Math.max(ref.topLeft.lat, ref.bottomRight.lat)
        if (!inside) report.devices.outsideGeoref.push(d.name)
      }
      const r = await upsert(app, 'devices', scope(d.key), {
        space_id: { value: d.space ? spaceIds.get(d.space) : null, cast: 'uuid' },
        name: { value: d.name },
        model: { value: d.model },
        serial_number: { value: d.serialNumber },
        asset_tag: { value: d.assetTag },
        x: { value: d.pixel?.x ?? null, cast: 'float8' },
        y: { value: d.pixel?.y ?? null, cast: 'float8' },
        floor: { value: d.floor },
        location: { value: point(geo), cast: 'geometry' },
        last_seen_at: {
          value: d.lastSeenAt,
          cast: 'timestamptz',
          merge: 'greatest(devices.last_seen_at, excluded.last_seen_at)',
        },
        software_version: { value: d.softwareVersion },
        content_version: { value: d.contentVersion },
        ip_address: { value: d.ipAddress },
        os: { value: d.os },
      })
      count(report.devices, r.outcome)
    }

    // ---- 10. 报告库里多出来的对象（不删除） ----
    report.spaces.stale = await countStale(
      app,
      'spaces',
      target.tenantId,
      projectId,
      dataset.spaces.map((s) => s.key),
    )
    report.poiTypes.stale = await countStale(
      app,
      'poi_types',
      target.tenantId,
      projectId,
      dataset.poiTypes.map((t) => t.key),
    )
    report.pois.stale = await countStale(
      app,
      'pois',
      target.tenantId,
      projectId,
      dataset.pois.map((x) => x.key),
    )
    report.routes.stale = await countStale(
      app,
      'routes',
      target.tenantId,
      projectId,
      dataset.routes.map((x) => x.key),
    )
    report.devices.stale = await countStale(
      app,
      'devices',
      target.tenantId,
      projectId,
      dataset.devices.map((x) => x.key),
    )

    await app.query('COMMIT')
  } catch (error) {
    await app.query('ROLLBACK')
    throw error
  }
  return report
}
