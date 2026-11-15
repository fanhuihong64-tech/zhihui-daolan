import { createHash, randomBytes } from 'node:crypto'
import {
  type PackageManifest,
  type PackagePoi,
  type PackageRoutes,
  type PackageSpaces,
  packageManifestSchema,
  packagePoisSchema,
  packageRoutesSchema,
  packageSpacesSchema,
  type TakeawayCreateInput,
  type TakeawayLink,
  type TakeawayStop,
  type TakeawayView,
  takeawayViewSchema,
} from '@zhijing/contract'
import {
  and,
  type Database,
  desc,
  eq,
  lt,
  releaseArtifacts,
  releases,
  sql,
  takeaways,
  withTenant,
} from '@zhijing/db'
import { planPackageRoute, readZip } from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import { contractError } from '../../auth/errors.js'
import type { DeviceTokenSigner } from '../device/tokens.js'

/** 扫码带走短链有效期（用户要求 7 天；终端体验设计 §6.5 原稿 24 小时，已按此更新） */
export const TAKEAWAY_TTL_DAYS = 7
/** 带走的文件在对象存储里的前缀：按内容哈希寻址，跨短链、跨版本只存一份 */
const BLOB_PREFIX = 'takeaway'

const CONTENT_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  png: 'image/png',
  pmtiles: 'application/vnd.pmtiles',
}

export const takeawayTokenHash = (token: string) =>
  createHash('sha256').update(`zhijing-takeaway:${token}`).digest('hex')

interface LoadedRelease {
  manifest: PackageManifest
  spaces: PackageSpaces
  pois: PackagePoi[]
  routes: PackageRoutes
  entries: Map<string, Uint8Array>
}

/**
 * 扫码带走（M3 I4）：终端凭设备访问令牌生成一次性短链；手机打开时按短链读快照。
 * 快照在生成时从终端当前的已发布版本（完整包）里取：点位多语言文本、mp3 讲解音频、封面小图、路线（同一份 routes.json、
 * 同一个寻路函数）、底图 PMTiles 引用。需要的文件按哈希复制到对象存储 takeaway/ 下，经带 token 的公开路由读取。
 * 不记录访客的任何信息（不存 IP、UA；限流计数在 Redis 里按窗口过期）。
 */
export class TakeawayService {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #signer: DeviceTokenSigner
  readonly #h5BaseUrl: string
  readonly #now: () => Date
  /** 解析过的发布版本（完整包读一次，同一版本连续生成多个二维码时复用） */
  readonly #cache = new Map<string, LoadedRelease>()

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    signer: DeviceTokenSigner
    h5BaseUrl: string
    now?: () => Date
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#signer = deps.signer
    this.#h5BaseUrl = deps.h5BaseUrl.replace(/\/$/, '')
    this.#now = deps.now ?? (() => new Date())
  }

  /** 校验设备令牌，返回设备与租户（路由层用来限流） */
  device(accessToken: string) {
    const claims = this.#signer.verify(accessToken, this.#now())
    if (!claims) throw contractError('DEVICE_AUTH_FAILED')
    return claims
  }

  async create(input: TakeawayCreateInput): Promise<TakeawayLink> {
    const claims = this.device(input.accessToken)
    const unavailable = (detail: string) => contractError('TAKEAWAY_UNAVAILABLE', { detail })
    return withTenant(this.#db, claims.tid, async (tx) => {
      const [release] = await tx
        .select({ id: releases.id, seq: releases.seq })
        .from(releases)
        .where(
          and(
            eq(releases.projectId, claims.pid),
            eq(releases.status, 'ready'),
            input.releaseSeq ? eq(releases.seq, input.releaseSeq) : undefined,
          ),
        )
        .orderBy(desc(releases.seq))
        .limit(1)
      if (!release) throw unavailable('项目还没有已生成的发布版本')
      const [artifact] = await tx
        .select({ storageKey: releaseArtifacts.storageKey })
        .from(releaseArtifacts)
        .where(and(eq(releaseArtifacts.releaseId, release.id), eq(releaseArtifacts.kind, 'full')))
      if (!artifact) throw unavailable('发布版本缺完整包')
      const pkg = await this.#load(release.id, artifact.storageKey)
      if (pkg.manifest.projectId !== claims.pid) throw unavailable('发布版本不属于这台设备的项目')
      const space = pkg.spaces.spaces[0]
      if (!space) throw unavailable('发布版本里没有空间')

      const byId = new Map(pkg.pois.map((p) => [p.id, p]))
      const chosen = input.poiIds.map((id) => byId.get(id))
      const missing = input.poiIds.find((_, i) => !chosen[i])
      if (missing) throw unavailable(`点位 ${missing} 不在终端当前的发布版本里`)
      const pois = chosen as PackagePoi[]

      let route: TakeawayView['route'] = null
      if (input.route) {
        if (!input.startNodeId) throw unavailable('带路线时需要起点')
        const network = pkg.routes.networks?.find((n) => n.spaceId === space.id)
        const plan = planPackageRoute(
          pkg.routes,
          space.id,
          { nodeId: input.startNodeId },
          pois.map((p) => ({ poiId: p.id })),
          { accessible: input.accessible, optimizeOrder: input.optimizeOrder },
        )
        if (!plan.reachable) throw unavailable(`路线不可达：${plan.reason}`)
        route = {
          unit: network?.unit ?? (plan.meters === null ? 'px' : 'm'),
          meters: plan.meters,
          seconds: plan.seconds,
          accessible: plan.accessible,
          hasStairs: plan.hasStairs,
          order: plan.order,
          legs: plan.legs.map((l) => ({
            points: l.points.flat(),
            meters: l.meters,
            seconds: l.seconds,
          })),
        }
      }

      const files = new Set<string>()
      const fileOf = (path: string | null | undefined) => {
        if (!path) return null
        const name = path.replace(/^blobs\//, '')
        if (!/^[0-9a-f]{64}\.(mp3|webp|jpg|png|pmtiles)$/.test(name) || !pkg.entries.has(path))
          return null
        files.add(path)
        return name
      }
      // 点位图片：v1.4 按 playback 的顺序与说明；旧包按 images[] 的顺序、没有说明
      const galleryOf = (p: (typeof pois)[number]) => {
        const order = p.playback
          ? p.playback.items
              .filter((i) => i.kind === 'image')
              .map((i) => ({ path: i.file, captions: i.captions ?? [] }))
          : p.images.map((i) => ({ path: i.file, captions: [] }))
        return order.slice(0, 8).flatMap((i) => {
          const file = fileOf(i.path)
          return file ? [{ file, captions: i.captions.map((c) => ({ ...c })) }] : []
        })
      }
      const stops: TakeawayStop[] = pois.map((p) => ({
        poiId: p.id,
        x: p.x,
        y: p.y,
        texts: p.texts.map((t) => ({
          lang: t.lang,
          title: t.title,
          summary: t.summary ?? null,
          body: t.body ?? null,
        })),
        audio: p.audio
          .filter((a) => a.format === 'mp3')
          .flatMap((a) => {
            const file = fileOf(a.file)
            return file && a.lang
              ? [{ lang: a.lang, file, durationMs: a.durationMs ?? null, size: a.size ?? null }]
              : []
          }),
        image: fileOf(p.images[0]?.thumbFile ?? p.images[0]?.file),
        gallery: galleryOf(p),
      }))
      const basemapFile = fileOf(space.basemap.file)
      if (!basemapFile) throw unavailable('发布版本缺底图')
      const device = await this.#here(pkg, claims.sid)
      const expiresAt = new Date(this.#now().getTime() + TAKEAWAY_TTL_DAYS * 86_400_000)
      const view: TakeawayView = takeawayViewSchema.parse({
        kind: input.route ? 'route' : 'poi',
        lang: input.lang,
        defaultLanguage: pkg.manifest.defaultLanguage,
        fallbackLanguages: pkg.manifest.fallbackLanguages,
        languages: (
          pkg.manifest.languageSettings ??
          pkg.manifest.languages.map((lang) => ({
            lang,
            displayName: lang,
            fallbackLang: null,
          }))
        ).map((l) => ({
          lang: l.lang,
          displayName: l.displayName,
          fallbackLang: l.fallbackLang ?? null,
        })),
        projectNames: pkg.manifest.projectNames,
        here: device,
        stops,
        route,
        basemap: {
          file: basemapFile,
          width: space.basemap.width,
          height: space.basemap.height,
          maxLevel: space.basemap.maxLevel,
          zoomOffset: space.basemap.zoomOffset,
          tileSize: space.basemap.tileSize,
          minZoom: space.basemap.minZoom,
          maxZoom: space.basemap.maxZoom,
        },
        expiresAt: expiresAt.toISOString(),
      })
      for (const path of files) await this.#copyBlob(path, pkg.entries.get(path) as Uint8Array)

      const token = randomBytes(16).toString('base64url')
      await tx.insert(takeaways).values({
        tenantId: claims.tid,
        projectId: claims.pid,
        releaseId: release.id,
        deviceId: claims.sub,
        tokenHash: takeawayTokenHash(token),
        kind: view.kind,
        lang: input.lang,
        payload: view,
        expiresAt,
      })
      // 顺手清掉本租户过期一天以上的短链（快照不再需要；文件按哈希共享，不随之删除）
      await tx
        .delete(takeaways)
        .where(lt(takeaways.expiresAt, new Date(this.#now().getTime() - 86_400_000)))
      return { token, url: `${this.#h5BaseUrl}/t/${token}`, expiresAt: expiresAt.toISOString() }
    })
  }

  /** 手机打开：按 token 摘要跨租户定位（SECURITY DEFINER 函数），再回到该租户的 RLS 内读快照 */
  async get(token: string): Promise<TakeawayView> {
    const hit = await this.#find(token)
    return hit.payload
  }

  /** 带走文件：只放行快照里引用到的文件 */
  async file(token: string, name: string) {
    const hit = await this.#find(token)
    const v = hit.payload
    const allowed = new Set<string>([
      v.basemap.file,
      ...v.stops.flatMap((s) => [
        ...s.audio.map((a) => a.file),
        ...(s.image ? [s.image] : []),
        ...(s.gallery ?? []).map((g) => g.file),
      ]),
    ])
    if (!allowed.has(name)) return null
    const key = `${BLOB_PREFIX}/${name}`
    const info = await this.#storage.head(key)
    if (!info) return null
    const ext = name.split('.').pop() as string
    return {
      key,
      size: info.byteSize,
      contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream',
    }
  }

  async #find(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw contractError('TAKEAWAY_NOT_FOUND')
    const found = await this.#db.execute<{ id: string; tenant_id: string; expires_at: Date }>(
      sql`select * from app_find_takeaway(${takeawayTokenHash(token)})`,
    )
    const hit = found.rows[0]
    if (!hit) throw contractError('TAKEAWAY_NOT_FOUND')
    if (new Date(hit.expires_at) <= this.#now()) throw contractError('TAKEAWAY_EXPIRED')
    const [row] = await withTenant(this.#db, hit.tenant_id, (tx) =>
      tx.select({ payload: takeaways.payload }).from(takeaways).where(eq(takeaways.id, hit.id)),
    )
    if (!row) throw contractError('TAKEAWAY_NOT_FOUND')
    return { payload: row.payload as TakeawayView }
  }

  /** 出发点：设备绑定的设备位在包里的设备层；没有时用包根 device.json；都没有为 null */
  async #here(pkg: LoadedRelease, slotId: string | null) {
    const layer = slotId ? pkg.manifest.deviceLayers?.find((l) => l.slotId === slotId) : undefined
    const raw = pkg.entries.get(layer?.file ?? 'device.json')
    if (!raw) return null
    const d = JSON.parse(Buffer.from(raw).toString('utf8')) as {
      hereX?: number | null
      hereY?: number | null
    }
    return typeof d.hereX === 'number' && typeof d.hereY === 'number'
      ? { x: d.hereX, y: d.hereY }
      : null
  }

  async #load(releaseId: string, storageKey: string): Promise<LoadedRelease> {
    const hit = this.#cache.get(releaseId)
    if (hit) return hit
    const object = await this.#storage.get(storageKey)
    if (!object) throw contractError('TAKEAWAY_UNAVAILABLE', { detail: '对象存储里缺完整包' })
    const entries = new Map(readZip(Buffer.from(object.body)).map((e) => [e.path, e.data]))
    const read = (path: string) => {
      const data = entries.get(path)
      return data ? JSON.parse(Buffer.from(data).toString('utf8')) : null
    }
    const loaded: LoadedRelease = {
      manifest: packageManifestSchema.parse(read('manifest.json')),
      spaces: packageSpacesSchema.parse(read('spaces.json')),
      pois: packagePoisSchema.parse(read('pois.json')).pois,
      routes: packageRoutesSchema.parse(read('routes.json') ?? { nodes: [], edges: [] }),
      entries,
    }
    if (this.#cache.size >= 4) this.#cache.delete(this.#cache.keys().next().value as string)
    this.#cache.set(releaseId, loaded)
    return loaded
  }

  async #copyBlob(path: string, data: Uint8Array) {
    const name = path.replace(/^blobs\//, '')
    const key = `${BLOB_PREFIX}/${name}`
    if (await this.#storage.head(key)) return
    const ext = name.split('.').pop() as string
    await this.#storage.put(key, data, {
      contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream',
    })
  }
}
