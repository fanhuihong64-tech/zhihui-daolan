import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  BasemapProgress,
  BasemapVersion,
  EventType,
  I18nText,
  Permission,
  Space,
} from '@zhijing/contract'
import {
  BASEMAP_ZOOM_OFFSET,
  basemapMaxLevel,
  fitGeoref,
  georefPixelToGeo,
  uuidv7,
} from '@zhijing/core'
import {
  and,
  appendToOutbox,
  assets,
  type BasemapVersionRow,
  basemapVersions,
  count,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  type OutboxEvent,
  pois,
  projects,
  type SpaceGeorefValue,
  spaces,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import { PMTiles, type RangeResponse, type Source } from 'pmtiles'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { buildEvent } from '../../events.js'
import type { AssetRepository } from '../content/repository.js'
import type { ProjectRepository } from '../project/repository.js'
import { type PgSpaceRepository, toBasemapVersion } from './repository.pg.js'
import { BASEMAP_MAX_PIXELS, probeBasemap, tileBasemap } from './tiles/tiler.js'

export interface SpaceActor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  /** 调用者的权限点（路由层从会话填入；内部系统调用不传）。撤回设备位操作时再校验一次 */
  permissions?: ReadonlySet<Permission> | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

const IMAGE_TYPES: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
}

/** PMTiles 读取端的数据源：对象存储按字节范围读 */
class StorageSource implements Source {
  constructor(
    readonly storage: ObjectStorage,
    readonly key: string,
  ) {}
  getKey() {
    return this.key
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const bytes = await this.storage.getRange(this.key, offset, length)
    if (!bytes) throw new Error(`瓦片包不存在：${this.key}`)
    const copy = new Uint8Array(bytes)
    return { data: copy.buffer }
  }
}

/**
 * 从缓存的 PMTiles 读一块瓦片。pmtiles 的 SharedPromiseCache 会把「读文件头 / 目录」的 Promise 连同失败一起缓存：
 * 一次读失败（对象存储抖一下、切片刚写完还没落盘）之后这张底图的每块瓦片都会一直失败，后台看就是黑屏，
 * 直到 api 重启。所以读失败时把这个归档整个丢掉、重新打开再试一次（第三轮 route-engine 修复）。
 */
export async function readArchiveTile(
  archives: Map<string, PMTiles>,
  key: string,
  z: number,
  x: number,
  y: number,
  open: () => Promise<PMTiles | null>,
): Promise<Uint8Array | null> {
  for (let attempt = 0; ; attempt++) {
    let archive = archives.get(key)
    if (!archive) {
      const opened = await open()
      if (!opened) return null
      archive = opened
      if (archives.size >= 32) archives.delete(archives.keys().next().value as string)
      archives.set(key, archive)
    }
    try {
      const tile = await archive.getZxy(z, x, y)
      return tile ? new Uint8Array(tile.data) : null
    } catch (error) {
      if (archives.get(key) === archive) archives.delete(key)
      if (attempt >= 1) throw error
    }
  }
}

/**
 * 空间编辑（M2）：空间树增删改与拖拽排序、控制点配准、底图上传 / 版本 / 切片 / 瓦片读取。
 * 写操作都在 withTenant 事务里（RLS 生效），同事务写审计与 Outbox 事件。
 */
export class SpaceEditor {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #assets: AssetRepository
  readonly #spaces: PgSpaceRepository
  readonly #projects: ProjectRepository
  /** 打开过的 PMTiles（目录缓存在实例里）；按资源 ID，最多留 32 个 */
  readonly #archives = new Map<string, PMTiles>()
  /**
   * 瓦片解析缓存（第七件·13）：底图版本 ID → 归档资源与所属项目（含 region / createdBy，
   * 供命中时在内存里复核数据范围）。底图版本一旦就绪，归档永不变（重新切片是新版本新 ID），
   * 故解析结果可缓存；TTL 60 秒兜住「版本被删 / 项目归属刚调整」的陈旧窗口。命中时一块
   * 瓦片零查库——此前每块瓦片都要走 getBasemap 的约 4 个事务（版本行、空间行、资源描述、
   * 项目范围校验），一张地图几十块瓦片就是几百次往返，全压在连接池与慢 CPU 上。
   */
  readonly #tileSources = new Map<
    string,
    {
      archiveAssetId: string
      projectId: string
      region: string | null
      createdBy: string | null
      expiresAt: number
    }
  >()

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    assets: AssetRepository
    spaces: PgSpaceRepository
    projects: ProjectRepository
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#assets = deps.assets
    this.#spaces = deps.spaces
    this.#projects = deps.projects
  }

  // ───────────────────────── 读取与范围 ─────────────────────────

  /** 项目存在且在调用者数据范围内（点位图标等项目级接口用） */
  async project(actor: SpaceActor, projectId: string) {
    return this.#project(actor, projectId)
  }

  async #project(actor: SpaceActor, projectId: string) {
    const project = await this.#projects.get(actor.tenantId, projectId, actor.scope)
    if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return project
  }

  /** 空间存在且所在项目在调用者的数据范围内 */
  async space(actor: SpaceActor, id: string): Promise<Space> {
    const space = await this.#spaces.getSpace(actor.tenantId, id)
    if (!space || !(await this.#projects.get(actor.tenantId, space.projectId, actor.scope)))
      throw contractError('SPACE_NOT_FOUND', { spaceId: id })
    return space
  }

  #event<T extends EventType>(type: T, actor: SpaceActor, payload: unknown): OutboxEvent {
    return buildEvent(type, {
      tenantId: actor.tenantId,
      traceId: actor.traceId,
      payload: payload as never,
    })
  }

  async #audit(tx: Transaction, actor: SpaceActor, entry: Parameters<typeof appendAudit>[1]) {
    await appendAudit(tx, {
      ...entry,
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  #conflict(row: { version: number; updatedAt: Date }) {
    return contractError('VERSION_CONFLICT', {
      currentVersion: row.version,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: null,
    })
  }

  // ───────────────────────── 空间树 ─────────────────────────

  async createSpace(
    actor: SpaceActor,
    input: {
      projectId: string
      parentId: string | null
      kind: Space['kind']
      name: I18nText
      floor: number
    },
  ): Promise<Space> {
    await this.#project(actor, input.projectId)
    if (input.parentId) {
      const parent = await this.space(actor, input.parentId)
      if (parent.projectId !== input.projectId) throw contractError('SPACE_TREE_INVALID')
    }
    const id = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [last] = await tx
        .select({ max: sql<number | null>`max(${spaces.sort})` })
        .from(spaces)
        .where(
          and(
            eq(spaces.projectId, input.projectId),
            input.parentId ? eq(spaces.parentId, input.parentId) : isNull(spaces.parentId),
            isNull(spaces.deletedAt),
          ),
        )
      const [row] = await tx
        .insert(spaces)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          parentId: input.parentId,
          kind: input.kind,
          name: input.name,
          floor: input.floor,
          sort: (last?.max ?? -1) + 1,
        })
        .returning({ id: spaces.id })
      const spaceId = (row as { id: string }).id
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.created',
        targetType: 'space',
        targetId: spaceId,
        targetLabel: input.name.zh,
        after: { kind: input.kind, parentId: input.parentId, floor: input.floor },
      })
      await appendToOutbox(tx, [
        this.#event('space.space.changed', actor, {
          spaceId,
          projectId: input.projectId,
          change: 'created',
          actorUserId: actor.userId,
        }),
      ])
      return spaceId
    })
    return this.space(actor, id)
  }

  async updateSpace(
    actor: SpaceActor,
    input: {
      id: string
      expectedVersion: number
      name?: I18nText | undefined
      kind?: Space['kind'] | undefined
      floor?: number | undefined
      northBearing?: number | undefined
    },
  ): Promise<Space> {
    const before = await this.space(actor, input.id)
    const patch: Partial<typeof spaces.$inferInsert> = {}
    if (input.name) patch.name = input.name
    if (input.kind) patch.kind = input.kind
    if (input.floor !== undefined) patch.floor = input.floor
    if (input.northBearing !== undefined) patch.northBearing = input.northBearing
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const updated = await tx
        .update(spaces)
        .set({ ...patch, version: sql`${spaces.version} + 1` })
        .where(and(eq(spaces.id, input.id), eq(spaces.version, input.expectedVersion)))
        .returning({ id: spaces.id })
      if (!updated.length) {
        const [row] = await tx.select().from(spaces).where(eq(spaces.id, input.id))
        throw row ? this.#conflict(row) : contractError('SPACE_NOT_FOUND', { spaceId: input.id })
      }
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.updated',
        targetType: 'space',
        targetId: input.id,
        targetLabel: (input.name ?? before.name).zh,
        before: {
          name: before.name,
          kind: before.kind,
          floor: before.floor,
          northBearing: before.northBearing,
        },
        after: patch,
      })
      await appendToOutbox(tx, [
        this.#event('space.space.changed', actor, {
          spaceId: input.id,
          projectId: before.projectId,
          change: 'updated',
          actorUserId: actor.userId,
        }),
      ])
    })
    return this.space(actor, input.id)
  }

  /** 拖拽：放到 parentId 下第 index 位；同级重新编号 0..n-1。不能放进自己或自己的下级。 */
  async moveSpace(
    actor: SpaceActor,
    input: { id: string; parentId: string | null; index: number },
  ): Promise<Space[]> {
    const moving = await this.space(actor, input.id)
    const all = await this.#spaces.listSpaces(actor.tenantId, moving.projectId)
    if (input.parentId) {
      const parent = all.find((s) => s.id === input.parentId)
      if (!parent) throw contractError('SPACE_TREE_INVALID')
      // 沿上级链往上走，碰到自己就是成环
      for (let p: Space | undefined = parent; p; p = all.find((s) => s.id === p?.parentId)) {
        if (p.id === input.id) throw contractError('SPACE_TREE_INVALID')
      }
    }
    const siblings = all
      .filter((s) => s.parentId === input.parentId && s.id !== input.id)
      .sort((a, b) => a.sort - b.sort)
    siblings.splice(Math.min(input.index, siblings.length), 0, moving)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      for (const [sort, s] of siblings.entries()) {
        const parentChanged = s.id === input.id && moving.parentId !== input.parentId
        if (s.sort === sort && !parentChanged) continue
        await tx
          .update(spaces)
          .set({
            sort,
            ...(s.id === input.id ? { parentId: input.parentId } : {}),
            version: sql`${spaces.version} + 1`,
          })
          .where(eq(spaces.id, s.id))
      }
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.moved',
        targetType: 'space',
        targetId: input.id,
        targetLabel: moving.name.zh,
        before: { parentId: moving.parentId, sort: moving.sort },
        after: { parentId: input.parentId, index: input.index },
      })
      await appendToOutbox(tx, [
        this.#event('space.space.changed', actor, {
          spaceId: input.id,
          projectId: moving.projectId,
          change: 'moved',
          actorUserId: actor.userId,
        }),
      ])
    })
    return this.#spaces.listSpaces(actor.tenantId, moving.projectId)
  }

  async deleteSpace(actor: SpaceActor, input: { id: string; expectedVersion: number }) {
    const space = await this.space(actor, input.id)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [children] = await tx
        .select({ n: count() })
        .from(spaces)
        .where(and(eq(spaces.parentId, input.id), isNull(spaces.deletedAt)))
      const [poiRows] = await tx
        .select({ n: count() })
        .from(pois)
        .where(and(eq(pois.spaceId, input.id), isNull(pois.deletedAt)))
      if ((children?.n ?? 0) > 0 || (poiRows?.n ?? 0) > 0)
        throw contractError('SPACE_NOT_EMPTY', {
          spaceId: input.id,
          children: children?.n ?? 0,
          pois: poiRows?.n ?? 0,
        })
      const deleted = await tx
        .update(spaces)
        .set({ deletedAt: new Date(), version: sql`${spaces.version} + 1` })
        .where(and(eq(spaces.id, input.id), eq(spaces.version, input.expectedVersion)))
        .returning({ id: spaces.id })
      if (!deleted.length) {
        const [row] = await tx.select().from(spaces).where(eq(spaces.id, input.id))
        throw row ? this.#conflict(row) : contractError('SPACE_NOT_FOUND', { spaceId: input.id })
      }
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.deleted',
        targetType: 'space',
        targetId: input.id,
        targetLabel: space.name.zh,
      })
      await appendToOutbox(tx, [
        this.#event('space.space.changed', actor, {
          spaceId: input.id,
          projectId: space.projectId,
          change: 'deleted',
          actorUserId: actor.userId,
        }),
      ])
    })
    return { id: input.id }
  }

  /** 控制点配准；同事务把「按配准推算」的点位经纬度全部重算（实测点位不动）。 */
  async setGeoref(
    actor: SpaceActor,
    input: {
      id: string
      expectedVersion: number
      controlPoints: { pixel: { x: number; y: number }; geo: { lng: number; lat: number } }[]
    },
  ) {
    const space = await this.space(actor, input.id)
    let fit: ReturnType<typeof fitGeoref>
    try {
      fit = fitGeoref(input.controlPoints)
    } catch (error) {
      throw contractError('GEOREF_INVALID', { detail: (error as Error).message })
    }
    const value: SpaceGeorefValue = {
      method: fit.method,
      controlPoints: input.controlPoints,
      transform: fit.transform,
      residualsMeters: fit.residualsMeters,
      rmsMeters: fit.rmsMeters,
    }
    const w = space.basemap?.width
    const h = space.basemap?.height
    const corner = (x: number, y: number) => georefPixelToGeo(fit.transform, x, y)
    const recomputed = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const updated = await tx
        .update(spaces)
        .set({
          georef: value,
          // 两角列保留为推算值，M0 的读取方（数据集导出、旧终端）照常可用
          ...(w && h ? { georefTopLeft: corner(0, 0), georefBottomRight: corner(w, h) } : {}),
          version: sql`${spaces.version} + 1`,
        })
        .where(and(eq(spaces.id, input.id), eq(spaces.version, input.expectedVersion)))
        .returning({ id: spaces.id })
      if (!updated.length) {
        const [row] = await tx.select().from(spaces).where(eq(spaces.id, input.id))
        throw row ? this.#conflict(row) : contractError('SPACE_NOT_FOUND', { spaceId: input.id })
      }
      const targets = await tx
        .select({ id: pois.id, x: pois.x, y: pois.y })
        .from(pois)
        .where(
          and(
            eq(pois.spaceId, input.id),
            isNull(pois.deletedAt),
            sql`(${pois.geoSource} is null or ${pois.geoSource} = 'georef')`,
          ),
        )
      for (const p of targets) {
        await tx
          .update(pois)
          .set({ location: corner(p.x, p.y), geoSource: 'georef' })
          .where(eq(pois.id, p.id))
      }
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.georef_set',
        targetType: 'space',
        targetId: input.id,
        targetLabel: space.name.zh,
        ...(space.georef
          ? { before: { method: space.georef.method, rmsMeters: space.georef.rmsMeters } }
          : {}),
        after: { method: fit.method, points: input.controlPoints.length, rmsMeters: fit.rmsMeters },
      })
      await appendToOutbox(tx, [
        this.#event('space.space.changed', actor, {
          spaceId: input.id,
          projectId: space.projectId,
          change: 'georef',
          actorUserId: actor.userId,
        }),
      ])
      return targets.length
    })
    return { ...(await this.space(actor, input.id)), recomputedPois: recomputed }
  }

  // ───────────────────────── 底图版本 ─────────────────────────

  async #versions(tenantId: string, where: ReturnType<typeof eq>) {
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(basemapVersions)
        .where(
          and(eq(basemapVersions.tenantId, tenantId), isNull(basemapVersions.deletedAt), where),
        )
        .orderBy(desc(basemapVersions.seq)),
    )
    const active = new Map<string, string | null>()
    if (rows.length) {
      const spaceRows = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ id: spaces.id, current: spaces.basemapVersionId })
          .from(spaces)
          .where(inArray(spaces.id, [...new Set(rows.map((r) => r.spaceId))])),
      )
      for (const s of spaceRows) active.set(s.id, s.current)
    }
    const assetsById = await this.#assets.describe(
      tenantId,
      rows.flatMap((r) => [r.sourceAssetId, r.archiveAssetId]).filter((id): id is string => !!id),
    )
    return rows.map((r) => toBasemapVersion(r, assetsById, active.get(r.spaceId) ?? null))
  }

  async listBasemaps(actor: SpaceActor, spaceId: string) {
    await this.space(actor, spaceId)
    return this.#versions(actor.tenantId, eq(basemapVersions.spaceId, spaceId))
  }

  async getBasemap(actor: SpaceActor, id: string): Promise<BasemapVersion> {
    const [version] = await this.#versions(actor.tenantId, eq(basemapVersions.id, id))
    if (!version || !(await this.#projects.get(actor.tenantId, version.projectId, actor.scope)))
      throw contractError('BASEMAP_NOT_FOUND', { basemapId: id })
    return version
  }

  async #storeAsset(
    tenantId: string,
    bytes: Uint8Array,
    contentType: string,
    ext: string,
    name: string,
  ) {
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const key = `t/${tenantId}/sha256/${sha256.slice(0, 2)}/${sha256}${ext}`
    const existing = await this.#storage.head(key)
    if (!existing || existing.byteSize !== bytes.byteLength)
      await this.#storage.put(key, bytes, { contentType })
    return withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(assets)
        .values({
          tenantId,
          sha256,
          storageKey: key,
          contentType,
          byteSize: bytes.byteLength,
          originalName: name.slice(0, 200),
        })
        .onConflictDoUpdate({
          target: [assets.tenantId, assets.sha256],
          set: { storageKey: key, deletedAt: null },
        })
        .returning({ id: assets.id })
      return (row as { id: string }).id
    })
  }

  /**
   * 上传原图：先落临时文件探测格式与尺寸（libvips 只读文件头），通过后存对象存储、建版本行，
   * 同事务写 space.basemap.uploaded 事件；worker 收到后切片。
   */
  async uploadBasemap(
    actor: SpaceActor,
    input: { spaceId: string; file: File; activate: boolean },
  ): Promise<BasemapVersion> {
    const space = await this.space(actor, input.spaceId)
    const bytes = new Uint8Array(await input.file.arrayBuffer())
    const dir = await mkdtemp(join(tmpdir(), 'zj-upload-'))
    let probe: Awaited<ReturnType<typeof probeBasemap>>
    try {
      const path = join(dir, 'source')
      await writeFile(path, bytes)
      probe = await probeBasemap(path)
    } catch (error) {
      throw contractError('BASEMAP_INVALID', { detail: (error as Error).message.slice(0, 200) })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    const contentType = probe.format ? IMAGE_TYPES[probe.format] : undefined
    if (!contentType)
      throw contractError('BASEMAP_INVALID', { detail: `不支持的格式：${probe.format ?? '未知'}` })
    if (probe.width * probe.height > BASEMAP_MAX_PIXELS)
      throw contractError('BASEMAP_INVALID', { detail: '超过 5 亿像素' })
    const ext =
      probe.format === 'jpeg' ? '.jpg' : `.${probe.format === 'tiff' ? 'tif' : probe.format}`
    const sourceAssetId = await this.#storeAsset(
      actor.tenantId,
      bytes,
      contentType,
      ext,
      input.file.name || `basemap${ext}`,
    )
    const id = await withTenant(this.#db, actor.tenantId, async (tx) => {
      // 同一空间的版本号串行分配（锁住空间行）
      await tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, space.id)).for('update')
      const [last] = await tx
        .select({ max: sql<number | null>`max(${basemapVersions.seq})` })
        .from(basemapVersions)
        .where(eq(basemapVersions.spaceId, space.id))
      const seq = (last?.max ?? 0) + 1
      const versionId = uuidv7()
      await tx.insert(basemapVersions).values({
        id: versionId,
        tenantId: actor.tenantId,
        projectId: space.projectId,
        spaceId: space.id,
        seq,
        sourceAssetId,
        width: probe.width,
        height: probe.height,
        maxLevel: basemapMaxLevel(probe.width, probe.height),
        zoomOffset: BASEMAP_ZOOM_OFFSET,
        activateOnReady: input.activate,
        createdBy: actor.userId,
      })
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.basemap_uploaded',
        targetType: 'space',
        targetId: space.id,
        targetLabel: space.name.zh,
        after: { basemapId: versionId, seq, width: probe.width, height: probe.height },
      })
      await appendToOutbox(tx, [
        this.#event('space.basemap.uploaded', actor, {
          basemapId: versionId,
          spaceId: space.id,
          projectId: space.projectId,
          seq,
        }),
      ])
      return versionId
    })
    return this.getBasemap(actor, id)
  }

  async activateBasemap(actor: SpaceActor, id: string): Promise<Space> {
    const version = await this.getBasemap(actor, id)
    if (version.status !== 'ready')
      throw contractError('BASEMAP_NOT_READY', { basemapId: id, status: version.status })
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#activate(tx, { ...version, sourceAssetId: version.source.assetId })
      await this.#audit(tx, actor, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'space.basemap_activated',
        targetType: 'space',
        targetId: version.spaceId,
        after: { basemapId: id, seq: version.seq },
      })
      await appendToOutbox(tx, [
        this.#event('space.basemap.updated', actor, {
          basemapId: id,
          spaceId: version.spaceId,
          projectId: version.projectId,
          status: 'ready',
          active: true,
        }),
      ])
    })
    return this.space(actor, version.spaceId)
  }

  /** 生效：空间指向该版本，底图列同步为该版原图（M0 读取方照常可用） */
  async #activate(
    tx: Transaction,
    v: { id: string; spaceId: string; width: number; height: number; sourceAssetId: string },
  ) {
    await tx
      .update(spaces)
      .set({
        basemapVersionId: v.id,
        basemapAssetId: v.sourceAssetId,
        basemapWidth: v.width,
        basemapHeight: v.height,
        version: sql`${spaces.version} + 1`,
      })
      .where(eq(spaces.id, v.spaceId))
  }

  async progress(actor: SpaceActor, id: string): Promise<BasemapProgress> {
    const v = await this.getBasemap(actor, id)
    return {
      basemapId: v.id,
      status: v.status,
      stage: v.stage,
      progress: v.progress,
      tileCount: v.tileCount,
      error: v.error,
    }
  }

  // ───────────────────────── 瓦片读取 ─────────────────────────

  /** 数据范围内存复核：与 projectScopeCondition 同语义，只是对着缓存里的项目行判断。 */
  #tileScopeAllows(
    actor: SpaceActor,
    entry: { projectId: string; region: string | null; createdBy: string | null },
  ): boolean {
    const scope = actor.scope
    if (!scope || scope.kind === 'all') return true
    if (scope.kind === 'projects') return scope.projectIds.includes(entry.projectId)
    if (scope.kind === 'regions')
      return entry.region !== null && scope.regions.includes(entry.region)
    // own：仅自己创建的项目（范围为空集时 projectScopeCondition 给 false，这里同理）
    return entry.createdBy !== null && entry.createdBy === scope.userId
  }

  /**
   * 瓦片归档资源 ID：先查进程内解析缓存（命中且数据范围内存复核通过则零查库），
   * 未命中走 getBasemap 全量校验（版本行 + 项目范围）后回填缓存。
   */
  async #tileAssetId(actor: SpaceActor, id: string): Promise<string> {
    const cacheKey = `${actor.tenantId}:${id}`
    const cached = this.#tileSources.get(cacheKey)
    if (cached && cached.expiresAt > Date.now() && this.#tileScopeAllows(actor, cached))
      return cached.archiveAssetId
    const version = await this.getBasemap(actor, id)
    if (!version.archive) throw contractError('TILE_NOT_FOUND')
    const [project] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ region: projects.region, createdBy: projects.createdBy })
        .from(projects)
        .where(eq(projects.id, version.projectId)),
    )
    if (this.#tileSources.size >= 256)
      this.#tileSources.delete(this.#tileSources.keys().next().value as string)
    this.#tileSources.set(cacheKey, {
      archiveAssetId: version.archive.assetId,
      projectId: version.projectId,
      region: project?.region ?? null,
      createdBy: project?.createdBy ?? null,
      expiresAt: Date.now() + 60_000,
    })
    return version.archive.assetId
  }

  async readTile(actor: SpaceActor, id: string, z: number, x: number, y: number) {
    const assetId = await this.#tileAssetId(actor, id)
    const tile = await readArchiveTile(this.#archives, assetId, z, x, y, async () => {
      const record = await this.#assets.get(actor.tenantId, assetId)
      return record ? new PMTiles(new StorageSource(this.#storage, record.storageKey)) : null
    })
    if (!tile) throw contractError('TILE_NOT_FOUND')
    return tile
  }

  // ───────────────────────── worker：切片 ─────────────────────────

  async #setProgress(tenantId: string, id: string, patch: Partial<BasemapVersionRow>) {
    await withTenant(this.#db, tenantId, (tx) =>
      tx.update(basemapVersions).set(patch).where(eq(basemapVersions.id, id)),
    )
  }

  /**
   * 切片任务（pg-boss basemap-tiles 队列，至少一次）：已 ready 的直接跳过；失败写 error 并抛出交给重试。
   * 原图从对象存储取到本地临时文件（libvips 需要可随机读的文件），切完上传 PMTiles，生效并发事件。
   */
  async processBasemap(tenantId: string, id: string): Promise<'done' | 'skipped'> {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx.select().from(basemapVersions).where(eq(basemapVersions.id, id)),
    )
    if (!row || row.deletedAt || row.status === 'ready') return 'skipped'
    const source = await this.#assets.get(tenantId, row.sourceAssetId)
    if (!source) throw new Error(`底图原图不存在：${row.sourceAssetId}`)
    await this.#setProgress(tenantId, id, {
      status: 'processing',
      stage: 'preparing',
      progress: 0,
      error: null,
      startedAt: new Date(),
    })
    const dir = await mkdtemp(join(tmpdir(), 'zj-basemap-'))
    try {
      const sourcePath = join(dir, 'source')
      await this.#download(source.storageKey, sourcePath)
      let lastWrite = 0
      const result = await tileBasemap(sourcePath, join(dir, 'out.pmtiles'), {
        onProgress: async (p) => {
          if (p.stage === 'tiling' && Date.now() - lastWrite < 400 && p.done < p.total) return
          lastWrite = Date.now()
          // 准备阶段（生成各级分块 TIFF）记 5%，切片 5–95%，打包与上传最后 5%
          const progress =
            p.stage === 'preparing'
              ? 0.02
              : p.stage === 'tiling'
                ? 0.05 + 0.9 * (p.done / p.total)
                : 0.95
          await this.#setProgress(tenantId, id, { stage: p.stage, progress, tileCount: p.done })
        },
      })
      await this.#setProgress(tenantId, id, { stage: 'storing', progress: 0.97 })
      const archiveBytes = new Uint8Array(await readFile(join(dir, 'out.pmtiles')))
      const archiveAssetId = await this.#storeAsset(
        tenantId,
        archiveBytes,
        'application/vnd.pmtiles',
        '.pmtiles',
        `basemap-v${row.seq}.pmtiles`,
      )
      await withTenant(this.#db, tenantId, async (tx) => {
        const [current] = await tx
          .update(basemapVersions)
          .set({
            status: 'ready',
            stage: null,
            progress: 1,
            tileCount: result.tileCount,
            maxLevel: result.maxLevel,
            zoomOffset: result.zoomOffset,
            archiveAssetId,
            finishedAt: new Date(),
          })
          .where(eq(basemapVersions.id, id))
          .returning()
        const v = current as BasemapVersionRow
        if (v.activateOnReady) await this.#activate(tx, v)
        await appendToOutbox(tx, [
          buildEvent('space.basemap.updated', {
            tenantId,
            payload: {
              basemapId: id,
              spaceId: v.spaceId,
              projectId: v.projectId,
              status: 'ready',
              active: v.activateOnReady,
            },
          }),
        ])
      })
      return 'done'
    } catch (error) {
      await withTenant(this.#db, tenantId, async (tx) => {
        await tx
          .update(basemapVersions)
          .set({
            status: 'failed',
            error: (error as Error).message.slice(0, 500),
            finishedAt: new Date(),
          })
          .where(eq(basemapVersions.id, id))
        await appendToOutbox(tx, [
          buildEvent('space.basemap.updated', {
            tenantId,
            payload: {
              basemapId: id,
              spaceId: row.spaceId,
              projectId: row.projectId,
              status: 'failed',
              active: false,
            },
          }),
        ])
      })
      throw error
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  /** 原图分段下载到本地（8 MB 一段，不整份进内存） */
  async #download(key: string, path: string) {
    const info = await this.#storage.head(key)
    if (!info) throw new Error(`对象存储里没有原图：${key}`)
    const out = createWriteStream(path)
    const chunk = 8 * 1024 * 1024
    for (let offset = 0; offset < info.byteSize; offset += chunk) {
      const part = await this.#storage.getRange(
        key,
        offset,
        Math.min(chunk, info.byteSize - offset),
      )
      if (!part) throw new Error(`读取原图失败：${key}`)
      if (!out.write(part)) await new Promise((resolve) => out.once('drain', resolve))
    }
    await new Promise<void>((resolve, reject) =>
      out.end((error?: Error | null) => (error ? reject(error) : resolve())),
    )
  }
}
