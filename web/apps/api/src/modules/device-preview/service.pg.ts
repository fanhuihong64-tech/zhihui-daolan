import { createHash, createHmac, generateKeyPairSync, timingSafeEqual } from 'node:crypto'
import {
  type DevicePreview,
  type DevicePreviewRevision,
  packageDeviceSchema,
  packageManifestSchema,
  packagePoisSchema,
  packageRoutesSchema,
  packageSpacesSchema,
} from '@zhijing/contract'
import {
  and,
  type Database,
  deviceSlots,
  deviceTypes,
  eq,
  isNull,
  projects,
  withTenant,
} from '@zhijing/db'
import { collectPackage, type Queryable, readZip } from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { loadTerminal } from '../customize/resolve.js'
import { projectScopeCondition } from '../project/repository.pg.js'

export type PreviewSource = 'published' | 'draft'

export interface PreviewActor {
  tenantId: string
  scope: ProjectScope | undefined
}

/** 一份读进内存的预览内容：JSON 部分 + 全部文件（底图、音频、图片） */
interface Loaded {
  key: string
  manifest: DevicePreviewContent['manifest']
  spaces: DevicePreviewContent['spaces']
  pois: DevicePreviewContent['pois']
  icons: DevicePreviewContent['icons']
  routes: DevicePreviewContent['routes']
  entries: Map<string, Uint8Array>
  builtAt: string
  releaseSeq: number | null
  releaseId: string | null
}
type DevicePreviewContent = NonNullable<DevicePreview['content']>

interface SlotRow {
  id: string
  projectId: string
  name: string
  orientation: 'landscape' | 'portrait' | 'auto'
  heading: number | null
  screen: unknown
  typeName: string | null
  typeScreen: unknown
}

/** 预览文件：/v1/device-preview/files/{签名}/{文件名} */
export const PREVIEW_FILE_PATH = '/v1/device-preview/files/*'
/** 文件链接有效期：一次预览会话够用；过期后页面重新读预览拿新链接 */
const FILE_TTL_MS = 6 * 60 * 60 * 1000
/** 内存里最多留几份（每份含底图，几十 MB 级） */
const CACHE_MAX = 2

const CONTENT_TYPES: Record<string, string> = {
  pmtiles: 'application/octet-stream',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'application/json',
}

type DeviceScreen = NonNullable<DevicePreview['slot']['screen']>

/** 屏幕规格：设备位填的优先，其次设备类型的；都没有为 null（预览按 1080×1920 竖屏） */
function screenOf(...candidates: unknown[]): DeviceScreen | null {
  for (const c of candidates) {
    const s = c as Partial<DeviceScreen> | null
    if (s && Number.isInteger(s.widthPx) && Number.isInteger(s.heightPx))
      return {
        widthPx: s.widthPx as number,
        heightPx: s.heightPx as number,
        densityDpi: typeof s.densityDpi === 'number' ? s.densityDpi : null,
        diagonalInches: typeof s.diagonalInches === 'number' ? s.diagonalInches : null,
      }
  }
  return null
}

/**
 * 草稿内容的摘要：点位、文本、讲解、图片、设备位、路网、空间与底图、语言、定制、设备组、自定义图标、项目本身，
 * 任何一行增删改都会变。只算摘要不收集，预览页可以频繁轮询。
 */
const DRAFT_REVISION_SQL = `
with parts as (
  select 'pois' k, string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) h from pois where project_id = $1
  union all select 'texts', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from poi_texts where project_id = $1
  union all select 'audio', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from audio_assets where project_id = $1
  union all select 'media', string_agg(md5(m::text), ',' order by id) from poi_media m where project_id = $1
  union all select 'slots', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from device_slots where project_id = $1
  union all select 'nets', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from route_networks where project_id = $1
  union all select 'nodes', string_agg(md5(n::text), ',' order by n.id) from route_nodes n join route_networks w on w.id = n.network_id where w.project_id = $1
  union all select 'edges', string_agg(md5(e::text), ',' order by e.id) from route_edges e join route_networks w on w.id = e.network_id where w.project_id = $1
  union all select 'spaces', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from spaces where project_id = $1
  union all select 'basemaps', string_agg(id::text || ':' || version || ':' || status, ',' order by id) from basemap_versions where project_id = $1
  union all select 'langs', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from project_languages where project_id = $1
  union all select 'custom', string_agg(id::text || ':' || version || ':' || updated_at::text, ',' order by id) from terminal_customizations where project_id = $1
  union all select 'groups', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from device_groups where project_id = $1
  union all select 'icons', string_agg(id::text || ':' || version || ':' || coalesce(deleted_at::text, ''), ',' order by id) from project_poi_icons where project_id = $1
  union all select 'project', id::text || ':' || version from projects where id = $1
)
select md5(string_agg(k || '=' || coalesce(h, ''), '|' order by k)) as revision from parts`

/**
 * 终端网页预览：按设备位给出终端要显示的内容（JSON）与文件读取前缀。
 * published 读最新一个已生成版本的完整包（与终端拿到的一样）；draft 现场用发布同一套 collectPackage 收集（用临时密钥签，
 * 不落库、不下发），按草稿摘要缓存，摘要不变不重新收集。
 */
export class DevicePreviewService {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #mac: Buffer
  readonly #cache = new Map<string, Loaded>()
  readonly #inflight = new Map<string, Promise<Loaded>>()
  /** 草稿只给预览看：每次进程启动生成一把临时密钥，终端不认它 */
  readonly #draftKey = generateKeyPairSync('ed25519').privateKey

  constructor(deps: { db: Database; storage: ObjectStorage; secret: string }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#mac = createHash('sha256').update(`zhijing-device-preview:${deps.secret}`).digest()
  }

  async get(actor: PreviewActor, slotId: string, source: PreviewSource): Promise<DevicePreview> {
    const slot = await this.#slot(actor, slotId)
    const slotOut = {
      id: slot.id,
      projectId: slot.projectId,
      name: slot.name,
      orientation: slot.orientation,
      heading: slot.heading,
      screen: screenOf(slot.screen, slot.typeScreen),
      deviceTypeName: slot.typeName ?? '',
    }
    const empty = (reason: 'no_release' | 'no_basemap' | 'build_failed', detail: string) => ({
      source,
      slot: slotOut,
      revision: `${source}:${reason}`,
      version: {
        label: source === 'draft' ? '草稿' : '未发布',
        releaseSeq: null,
        releaseId: null,
        builtAt: new Date().toISOString(),
      },
      filesBase: '',
      filesExpireAt: new Date().toISOString(),
      content: null,
      empty: { reason, detail },
    })

    let loaded: Loaded
    let revision: string
    if (source === 'published') {
      const release = await this.#latestRelease(actor.tenantId, slot.projectId)
      if (!release)
        return empty('no_release', '这个项目还没有发布过内容：先在「发布」里发布一个版本')
      revision = release.id
      loaded = await this.#loadRelease(actor.tenantId, release.id)
    } else {
      revision = await this.#draftRevision(actor.tenantId, slot.projectId)
      try {
        loaded = await this.#loadDraft(actor.tenantId, slot.projectId, revision)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/底图/.test(message)) return empty('no_basemap', message)
        return empty('build_failed', message)
      }
    }

    const layer = loaded.manifest.deviceLayers?.find((l) => l.slotId === slot.id)
    const raw = loaded.entries.get(layer?.file ?? 'device.json')
    const device = raw
      ? packageDeviceSchema.parse(JSON.parse(Buffer.from(raw).toString('utf8')))
      : null
    const exp = Date.now() + FILE_TTL_MS
    return {
      source,
      slot: slotOut,
      revision,
      version: {
        label: loaded.releaseSeq ? `v${loaded.releaseSeq}` : '草稿',
        releaseSeq: loaded.releaseSeq,
        releaseId: loaded.releaseId,
        builtAt: loaded.builtAt,
      },
      filesBase: `/v1/device-preview/files/${this.#sign(actor.tenantId, loaded.key, exp)}/`,
      filesExpireAt: new Date(exp).toISOString(),
      content: {
        manifest: loaded.manifest,
        spaces: loaded.spaces,
        pois: loaded.pois,
        ...(loaded.icons?.length ? { icons: loaded.icons } : {}),
        routes: loaded.routes,
        device,
      },
      empty: null,
    }
  }

  async revision(
    actor: PreviewActor,
    slotId: string,
    source: PreviewSource,
  ): Promise<DevicePreviewRevision> {
    const slot = await this.#slot(actor, slotId)
    let revision: string
    if (source === 'published')
      revision =
        (await this.#latestRelease(actor.tenantId, slot.projectId))?.id ?? 'published:no_release'
    else revision = await this.#draftRevision(actor.tenantId, slot.projectId)
    return { revision, checkedAt: new Date().toISOString() }
  }

  /** 文件读取（签名放行）：缓存被挤掉时已发布版本重新读包；草稿返回 null（页面会重新读预览） */
  async file(
    token: string,
    name: string,
  ): Promise<{ data: Uint8Array; contentType: string } | null> {
    const claims = this.#verify(token)
    if (!claims || !/^[0-9a-f]{64}\.[a-z0-9]{2,8}$/.test(name)) return null
    let loaded = this.#cache.get(claims.key)
    if (!loaded) {
      const [kind, tenantId, releaseId] = claims.key.split('|')
      if (kind !== 'r' || tenantId !== claims.tenantId || !releaseId) return null
      loaded = await this.#loadRelease(tenantId, releaseId)
    }
    const data = loaded.entries.get(`blobs/${name}`)
    if (!data) return null
    const ext = name.slice(name.lastIndexOf('.') + 1)
    return { data, contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream' }
  }

  #sign(tenantId: string, key: string, exp: number) {
    const body = Buffer.from(JSON.stringify([tenantId, key, Math.floor(exp / 1000)])).toString(
      'base64url',
    )
    const mac = createHmac('sha256', this.#mac).update(body).digest('base64url')
    return `${body}.${mac}`
  }

  #verify(token: string, now = Date.now()): { tenantId: string; key: string } | null {
    const [body, mac] = token.split('.')
    if (!body || !mac) return null
    const expected = Buffer.from(createHmac('sha256', this.#mac).update(body).digest('base64url'))
    const given = Buffer.from(mac)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    try {
      const [tenantId, key, exp] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as [
        string,
        string,
        number,
      ]
      if (typeof exp !== 'number' || exp * 1000 < now) return null
      return { tenantId, key }
    } catch {
      return null
    }
  }

  async #slot(actor: PreviewActor, slotId: string): Promise<SlotRow> {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({
          id: deviceSlots.id,
          projectId: deviceSlots.projectId,
          name: deviceSlots.name,
          orientation: deviceSlots.orientation,
          heading: deviceSlots.heading,
          screen: deviceSlots.screen,
          typeName: deviceTypes.name,
          typeScreen: deviceTypes.screen,
        })
        .from(deviceSlots)
        .innerJoin(projects, eq(projects.id, deviceSlots.projectId))
        .leftJoin(deviceTypes, eq(deviceTypes.id, deviceSlots.deviceTypeId))
        .where(
          and(
            eq(deviceSlots.id, slotId),
            isNull(deviceSlots.deletedAt),
            isNull(projects.deletedAt),
            projectScopeCondition(actor.scope),
          ),
        ),
    )
    if (!row) throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId })
    return row as SlotRow
  }

  async #query<T>(tenantId: string, fn: (db: Queryable) => Promise<T>): Promise<T> {
    const client = await this.#db.$client.connect()
    try {
      await client.query('begin read only')
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
      const out = await fn(client)
      await client.query('commit')
      return out
    } catch (error) {
      await client.query('rollback').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  #latestRelease(tenantId: string, projectId: string) {
    return this.#query(tenantId, async (db) => {
      const row = (
        await db.query<{ id: string }>(
          `select r.id from releases r
             join release_artifacts a on a.release_id = r.id and a.kind = 'full'
            where r.project_id = $1 and r.status = 'ready'
            order by r.seq desc limit 1`,
          [projectId],
        )
      ).rows[0]
      return row ?? null
    })
  }

  #draftRevision(tenantId: string, projectId: string) {
    return this.#query(tenantId, async (db) => {
      const row = (await db.query<{ revision: string }>(DRAFT_REVISION_SQL, [projectId])).rows[0]
      return `draft:${row?.revision ?? 'empty'}`
    })
  }

  #remember(loaded: Loaded) {
    this.#cache.delete(loaded.key)
    this.#cache.set(loaded.key, loaded)
    while (this.#cache.size > CACHE_MAX)
      this.#cache.delete(this.#cache.keys().next().value as string)
    return loaded
  }

  /** 同一份内容并发只收集 / 读一次 */
  async #once(key: string, load: () => Promise<Loaded>): Promise<Loaded> {
    const hit = this.#cache.get(key)
    if (hit) return this.#remember(hit)
    const running = this.#inflight.get(key)
    if (running) return running
    const p = load()
      .then((l) => this.#remember(l))
      .finally(() => this.#inflight.delete(key))
    this.#inflight.set(key, p)
    return p
  }

  #loadRelease(tenantId: string, releaseId: string) {
    const key = `r|${tenantId}|${releaseId}`
    return this.#once(key, async () => {
      const meta = await this.#query(tenantId, async (db) => {
        return (
          await db.query<{ seq: number; created_at: Date; storage_key: string }>(
            `select r.seq, r.created_at, a.storage_key from releases r
               join release_artifacts a on a.release_id = r.id and a.kind = 'full'
              where r.id = $1`,
            [releaseId],
          )
        ).rows[0]
      })
      if (!meta) throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId: releaseId })
      const object = await this.#storage.get(meta.storage_key)
      if (!object) throw new Error(`对象存储里缺完整包 ${meta.storage_key}`)
      const entries = new Map(readZip(Buffer.from(object.body)).map((e) => [e.path, e.data]))
      return {
        key,
        ...parseEntries(entries),
        entries,
        builtAt: new Date(meta.created_at).toISOString(),
        releaseSeq: meta.seq,
        releaseId,
      }
    })
  }

  #loadDraft(tenantId: string, projectId: string, revision: string) {
    const key = `d|${tenantId}|${projectId}|${revision}`
    return this.#once(key, async () => {
      const pkg = await this.#query(tenantId, async (db) => {
        const seq =
          (
            await db.query<{ seq: number | null }>(
              'select max(seq) as seq from releases where project_id = $1',
              [projectId],
            )
          ).rows[0]?.seq ?? 0
        return collectPackage(db, this.#storage, {
          terminal: await loadTerminal(db, projectId, 'draft'),
          projectId,
          privateKey: this.#draftKey,
          releaseSeq: Number(seq) + 1,
          labelPrinted: 'all',
          deviceLayers: true,
        })
      })
      const entries = new Map(pkg.entries.map((e) => [e.path, e.data]))
      return {
        key,
        ...parseEntries(entries),
        entries,
        builtAt: new Date().toISOString(),
        releaseSeq: null,
        releaseId: null,
      }
    })
  }
}

function parseEntries(entries: Map<string, Uint8Array>) {
  const read = (path: string) => {
    const data = entries.get(path)
    return data ? JSON.parse(Buffer.from(data).toString('utf8')) : null
  }
  return {
    manifest: packageManifestSchema.parse(read('manifest.json')),
    spaces: packageSpacesSchema.parse(read('spaces.json')),
    ...(() => {
      const pois = packagePoisSchema.parse(read('pois.json'))
      return { pois: pois.pois, icons: pois.icons }
    })(),
    routes: read('routes.json') ? packageRoutesSchema.parse(read('routes.json')) : null,
  }
}
