/**
 * 从数据库生成内容包 v1（docs/内容包格式.md）。
 * 读：项目（名称、时区、语种）、空间与生效底图版本（PMTiles）、点位；用对象存储读底图文件。
 * 两个使用方：api 的发布服务（collectPackage，产物进对象存储）与 tools/package-build（buildPackage，写目录与 zip）。
 */

import type { KeyObject } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  ASSIST_EMERGENCY_PHONE,
  autoSummary,
  PACKAGE_FORMAT,
  PACKAGE_FORMAT_REVISION,
  PACKAGE_FORMAT_VERSION,
  type PackageAssist,
  type PackageCategory,
  type PackageDevice,
  type PackageDeviceLayer,
  type PackageFile,
  type PackageLanguage,
  type PackageManifest,
  type PackageMediaRef,
  type PackageMediaTier,
  type PackageNotice,
  type PackagePhrasebook,
  type PackagePlaybackItem,
  type PackagePoi,
  type PackagePoiIcon,
  type PackagePoiText,
  type PackagePoiType,
  type PackageRoutes,
  type PackageSpaces,
  type PackageTerminalConfig,
  type PackageText,
  POI_MEDIA_DEFAULT_IMAGE_MS,
  packageManifestSchema,
} from '@zhijing/contract'
import { deriveSummary, effectiveIconKey, fitDisplayText } from '@zhijing/core'
import type { ObjectStorage } from '@zhijing/storage'
import { pinyin } from 'pinyin-pro'
import { collectBrand, makeStandbyFiller } from './brand.ts'
import {
  contentHash,
  keyIdOf,
  publicKeyBytes,
  sha256Hex,
  signManifest,
  writeZip,
  type ZipEntry,
} from './format.ts'
import { precomputeSlotRoutes } from './routes.ts'
import { deviceLayerPath } from './select.ts'

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

/** 默认分类（终端体验设计 §4.3：固定顺序的 6 个）；项目定制落地后由定制配置覆盖。 */
export const DEFAULT_CATEGORIES: PackageCategory[] = [
  {
    key: 'scenic',
    iconKey: 'ic_poi_scenic',
    names: names('景点', 'Sights', '見どころ', '명소'),
    poiIconKeys: ['ic_poi_scenic', 'ic_poi_viewpoint', 'ic_poi_photo'],
    poiTypeIds: [],
  },
  {
    key: 'venue',
    iconKey: 'ic_poi_exhibition',
    names: names('场馆', 'Venues', '施設', '전시관'),
    poiIconKeys: ['ic_poi_exhibition', 'ic_poi_memorial'],
    poiTypeIds: [],
  },
  {
    key: 'service',
    iconKey: 'ic_poi_visitor_center',
    names: names('服务', 'Services', 'サービス', '서비스'),
    poiIconKeys: ['ic_poi_visitor_center', 'ic_poi_info', 'ic_poi_ticket', 'ic_poi_medical'],
    poiTypeIds: [],
  },
  {
    key: 'toilet',
    iconKey: 'ic_poi_toilet',
    names: names('厕所', 'Toilets', 'トイレ', '화장실'),
    poiIconKeys: ['ic_poi_toilet', 'ic_poi_toilet_accessible', 'ic_poi_nursery'],
    poiTypeIds: [],
  },
  {
    key: 'food',
    iconKey: 'ic_poi_food',
    names: names('餐饮购物', 'Food & Shops', '飲食・買い物', '식당·쇼핑'),
    poiIconKeys: ['ic_poi_food', 'ic_poi_shop', 'ic_poi_water', 'ic_poi_rest', 'ic_poi_charging'],
    poiTypeIds: [],
  },
  {
    key: 'transport',
    iconKey: 'ic_poi_entrance',
    names: names('出入口交通', 'Gates & Transport', '出入口・交通', '출입구·교통'),
    poiIconKeys: ['ic_poi_entrance', 'ic_poi_parking', 'ic_poi_bus', 'ic_poi_accessible'],
    poiTypeIds: [],
  },
]

function names(zh: string, en: string, ja: string, ko: string) {
  return [
    { lang: 'zh-Hans', text: zh },
    { lang: 'en', text: en },
    { lang: 'ja', text: ja },
    { lang: 'ko', text: ko },
  ]
}

/** 平台默认的终端定制（终端体验设计 §10.6 / §12）。项目定制（M3 后台外观编辑器）落地前一律用它。 */
export const DEFAULT_TERMINAL: PackageTerminalConfig = {
  theme: 'dark',
  brandColor: null,
  layoutPortrait: 'map',
  layoutLandscape: 'map',
  modules: {
    search: true,
    categories: true,
    nearby: true,
    routes: false,
    time: true,
    weather: false,
    notices: false,
  },
  categories: DEFAULT_CATEGORIES,
  attractMode: 'drift',
  attractDriftMs: 50_000,
  idleHomeSeconds: 60,
  idleAttractSeconds: 180,
}

/** M0 的 'zh' 规范成 BCP 47 的 zh-Hans（多语言与语音 §2.1） */
export const normalizeLang = (lang: string) => (lang === 'zh' ? 'zh-Hans' : lang)

/** 检索键：全拼与首字母（小写、去空格）；拉丁字母名称也给首字母（GATE A → ga）。 */
export function searchKeysOf(texts: readonly string[]): string[] {
  const keys = new Set<string>()
  for (const raw of texts) {
    const text = raw.trim()
    if (!text) continue
    const syllables = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
      .map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter(Boolean)
    keys.add(syllables.join(''))
    keys.add(syllables.map((s) => (/^[0-9]/.test(s) ? s : s[0])).join(''))
    const words = text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
    if (words.length > 1 && words.every((w) => /^[a-z0-9]+$/.test(w)))
      keys.add(words.map((w) => w[0]).join(''))
  }
  keys.delete('')
  return [...keys]
}

/** 能执行参数化查询的连接（pg.Client / pg.PoolClient）；调用方负责事务与 app.tenant_id */
export interface Queryable {
  query<R extends object = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: R[] }>
}

export interface CollectOptions {
  projectId: string
  privateKey: KeyObject
  releaseSeq: number
  /** 终端语种（未给时取项目语种）；回退链默认 = 其余语种按项目默认在最后 */
  languages?: string[] | undefined
  /** 单设备打包（工具 --here）：包根的 device.json */
  device?: PackageDevice | undefined
  /** v1.1 设备层：为项目里每个设备位生成 devices/<设备位>.json（发布服务用；默认 false） */
  deviceLayers?: boolean | undefined
  /**
   * B3-3：设备层路线用哪份路网 / 点位算。设备层覆盖（改位后现算）必须传版本包里那份
   * 已发布的 routes.json / pois.json，不能把在编的草稿改动带进大屏；发布路径不传（用当次收集的）。
   */
  routeSource?:
    | {
        routes: PackageRoutes
        pois: readonly Pick<PackagePoi, 'id' | 'spaceId' | 'x' | 'y'>[]
      }
    | undefined
  /** 讲解音频带哪些格式（默认 opus + mp3：终端用 opus，扫码带走的 H5 用 mp3） */
  audioFormats?: ReadonlyArray<'opus' | 'mp3'> | undefined
  /** 图片与视频档位（默认 standard） */
  mediaTier?: PackageMediaTier | undefined
  /**
   * 终端定制（M3）：common 进清单 terminal（缺省 = 平台默认）；forSlot 给出某个设备位合并到设备组 / 单台层后的完整定制，
   * 与 common 不同时写进它的设备层 terminal（整体替换清单的）。合并规则在契约 customize/merge.ts，这里只填值。
   */
  terminal?:
    | {
        common: PackageTerminalConfig
        forSlot?: (slot: {
          id: string
          deviceIds: string[]
          deviceTypeId?: string | null
        }) => PackageTerminalConfig | null
      }
    | undefined
  /** 底图上已印有名称的点位：all = 全部（点位名取自底图地名时），或点位 ID 列表 */
  labelPrinted?: 'all' | string[] | undefined
  generatedAt?: string | undefined
  /**
   * 项目自定义点位图标：SVG / PNG 转成终端用的小 PNG（长边 128，大图终端不用整张解码）。由调用方注入（api 用 sharp）；
   * 不给时 PNG 原件直接当位图、SVG 的 rasterFile 为 null（终端回到内置图标，网页照样用原件）。
   */
  rasterizeIcon?: ((bytes: Uint8Array, format: 'svg' | 'png') => Promise<Uint8Array>) | undefined
}

export interface BuildOptions extends CollectOptions {
  tenantId: string
  outDir: string
  zipPath?: string | undefined
}

/** 收集好的一个完整包：清单、签名与全部条目（含 manifest.json / manifest.sig），尚未落盘 */
export interface CollectedPackage {
  manifest: PackageManifest
  manifestBytes: Buffer
  signature: string
  entries: ZipEntry[]
  pois: PackagePoi[]
  spaces: number
  /** 设备层个数 */
  devices: number
}

interface ProjectRow {
  id: string
  name: string | Record<string, string>
  time_zone: string
  languages: string[]
}

/** 工具用：在一个事务里收集，写目录（与可选 zip） */
export async function buildPackage(db: Queryable, storage: ObjectStorage, opts: BuildOptions) {
  await db.query('begin')
  let pkg: CollectedPackage
  try {
    await db.query(`select set_config('app.tenant_id', $1, true)`, [opts.tenantId])
    pkg = await collectPackage(db, storage, opts)
    await db.query('commit')
  } catch (error) {
    await db.query('rollback')
    throw error
  }
  await rm(opts.outDir, { recursive: true, force: true })
  for (const entry of pkg.entries) {
    const target = join(opts.outDir, entry.path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, entry.data)
  }
  if (opts.zipPath) {
    await mkdir(dirname(opts.zipPath), { recursive: true })
    await writeFile(opts.zipPath, writeZip(pkg.entries))
  }
  return {
    manifest: pkg.manifest,
    pois: pkg.pois.length,
    spaces: pkg.spaces,
    devices: pkg.devices,
  }
}

/** 收集一个完整包（不落盘）。调用方已在事务里设好 app.tenant_id。同样的数据与 generatedAt 产出同样的字节。 */
export async function collectPackage(
  db: Queryable,
  storage: ObjectStorage,
  opts: CollectOptions,
): Promise<CollectedPackage> {
  const project = (
    await db.query<ProjectRow>(
      'select id, name, time_zone, languages from projects where id = $1 and deleted_at is null',
      [opts.projectId],
    )
  ).rows[0]
  if (!project) throw new Error(`找不到项目 ${opts.projectId}`)
  // 语言设置：project_languages（M2 I1）优先；没有时用 projects.languages（第一个为默认）
  const langRows = (
    await db.query<{
      lang: string
      is_default: boolean
      fallback_lang: string | null
      display_name: string
    }>(
      `select lang, is_default, fallback_lang, display_name
         from project_languages
        where project_id = $1 and deleted_at is null and enabled
        order by is_default desc, sort, lang`,
      [opts.projectId],
    )
  ).rows
  const projectLangs = langRows.length
    ? langRows.map((r) => normalizeLang(r.lang))
    : project.languages.map(normalizeLang)
  const languages = [...new Set(opts.languages ?? projectLangs)]
  const defaultLanguage = projectLangs[0] ?? 'zh-Hans'
  const fallbackLanguages = [
    ...languages.filter((l) => l !== defaultLanguage && l === 'en'),
    defaultLanguage,
  ]
  const settingsByLang = new Map(langRows.map((r) => [normalizeLang(r.lang), r]))
  const languageSettings: PackageLanguage[] = languages.map((lang) => {
    const row = settingsByLang.get(lang)
    const fb = row?.fallback_lang ? normalizeLang(row.fallback_lang) : null
    return {
      lang,
      displayName: row?.display_name ?? DISPLAY_NAMES[lang] ?? lang,
      fallbackLang: fb && fb !== lang && languages.includes(fb) ? fb : null,
    }
  })
  const enabled = new Set(languages)
  const audioFormats = new Set(opts.audioFormats ?? ['opus', 'mp3'])
  const mediaTier: PackageMediaTier = opts.mediaTier ?? 'standard'

  const blobs = new Map<string, { path: string; data: Uint8Array; role: PackageFile['role'] }>()
  const addBlob = (data: Uint8Array, ext: string, role: PackageFile['role']) => {
    const sha = sha256Hex(data)
    const path = `blobs/${sha}.${ext}`
    blobs.set(path, { path, data, role })
    return { path, sha }
  }
  /** 同一个对象存储文件只读一次（同一张图被多个点位引用、同一段音频跨点位复用） */
  const loaded = new Map<string, { path: string; sha: string; size: number }>()
  const blobFromStorage = async (key: string, ext: string, role: PackageFile['role']) => {
    const hit = loaded.get(key)
    if (hit) return hit
    const object = await storage.get(key)
    if (!object) throw new Error(`对象存储里缺文件 ${key}`)
    const { path, sha } = addBlob(object.body, ext, role)
    const out = { path, sha, size: object.body.length }
    loaded.set(key, out)
    return out
  }
  // 0018：待机播放的媒体文件、项目品牌（Logo 与派生尺寸）
  const fillStandby = makeStandbyFiller(db, opts.projectId, blobFromStorage, mediaTier)

  const spaceRows = (
    await db.query<{
      id: string
      name: Record<string, string>
      georef: { transform?: { origin: { lng: number; lat: number }; matrix: number[] } } | null
      width: number
      height: number
      max_level: number
      zoom_offset: number
      tile_size: number
      storage_key: string
    }>(
      `select s.id, s.name, s.georef, b.width, b.height, b.max_level, b.zoom_offset, b.tile_size, a.storage_key
         from spaces s
         join basemap_versions b on b.id = s.basemap_version_id and b.status = 'ready'
         join assets a on a.id = b.archive_asset_id
        where s.project_id = $1 and s.deleted_at is null
        order by s.created_at`,
      [opts.projectId],
    )
  ).rows
  if (spaceRows.length === 0) throw new Error('项目里没有已切片的底图：先在空间编辑器上传底图')

  const spaces: PackageSpaces = { spaces: [] }
  for (const row of spaceRows) {
    const object = await storage.get(row.storage_key)
    if (!object) throw new Error(`对象存储里缺底图 ${row.storage_key}`)
    const { path, sha } = addBlob(object.body, 'pmtiles', 'basemap')
    const t = row.georef?.transform
    spaces.spaces.push({
      id: row.id,
      names: i18n(row.name),
      basemap: {
        file: path,
        sha256: sha,
        width: row.width,
        height: row.height,
        maxLevel: row.max_level,
        zoomOffset: row.zoom_offset,
        tileSize: row.tile_size,
        minZoom: row.zoom_offset,
        maxZoom: row.zoom_offset + row.max_level + 1,
      },
      georef:
        t && t.matrix.length === 6
          ? {
              a: t.matrix[0] as number,
              b: t.matrix[1] as number,
              c: t.matrix[2] as number,
              d: t.matrix[3] as number,
              e: t.matrix[4] as number,
              f: t.matrix[5] as number,
              originLng: t.origin.lng,
              originLat: t.origin.lat,
              metersPerPixel: Math.hypot(t.matrix[0] as number, t.matrix[3] as number),
            }
          : null,
    })
  }

  const poiRows = (
    await db.query<{
      id: string
      space_id: string
      type_id: string | null
      code: string | null
      icon_key: string | null
      x: number | null
      y: number | null
      display_level: 'far' | 'mid' | 'near'
      name: Record<string, string>
      intro: Record<string, string> | null
      aliases: string[]
      status: string
      tags: string[]
      closed_reason: Record<string, string> | null
      open_hours: { days: number[]; open: string; close: string }[] | null
      blocks: { kind: string; mediaId?: string; mediaIds?: string[] }[] | null
    }>(
      `select id, space_id, type_id, code, icon_key, x, y, display_level, name, intro, aliases,
              status, tags, closed_reason, open_hours, blocks
         from pois
        where project_id = $1 and deleted_at is null and status in ('active', 'closed')
          and x is not null and y is not null
        order by created_at, id`,
      [opts.projectId],
    )
  ).rows
  const spaceIds = new Set(spaces.spaces.map((s) => s.id))
  const included = poiRows.filter((p) => spaceIds.has(p.space_id))
  const poiIds = included.map((p) => p.id)

  // v1.8 点位类型：未删除的都进包。名字按项目启用语种给——zh 落到项目默认中文语种（通常是 zh-Hans），
  // zh-Hant 单独一种，其他键就是语种本身；停用或没填的语种不出。
  const zhTypeLang = projectLangs.find((l) => l.startsWith('zh')) ?? 'zh-Hans'
  const typeNameTexts = (name: Record<string, string | null | undefined>): PackageText[] => {
    const picked = new Map<string, string>()
    const keys = Object.keys(name).sort((a, b) =>
      a === 'zh' ? -1 : b === 'zh' ? 1 : a.localeCompare(b),
    )
    for (const key of keys) {
      const text = name[key]
      if (typeof text !== 'string' || !text.trim()) continue
      const lang = key === 'zh' ? zhTypeLang : key
      if (!enabled.has(lang) || picked.has(lang)) continue
      picked.set(lang, text)
    }
    return [...picked].map(([lang, text]) => ({ lang, text }))
  }
  const poiTypes: PackagePoiType[] = (
    await db.query<{
      id: string
      icon_key: string | null
      name: Record<string, string | null>
    }>(
      `select id, icon_key, name
         from poi_types
        where project_id = $1 and deleted_at is null
        order by sort, id`,
      [opts.projectId],
    )
  ).rows.map((t) => ({
    id: t.id,
    // 类型图标位可能为空或历史上不是标准 ic_poi_*：包格式只收标准图标位，不认识的一律按没有图标发
    iconKey: t.icon_key && /^ic_poi_[a-z_]+$/.test(t.icon_key) ? t.icon_key : null,
    names: typeNameTexts(t.name ?? {}),
  }))

  // 多语言文本：poi_texts 里已发布的（approved / locked）；没有的语种用 pois.name / intro 派生缓存（M0 数据）
  const textRows = poiIds.length
    ? (
        await db.query<{
          id: string
          poi_id: string
          lang: string
          title: string
          summary: string
          body: string
          script: string
        }>(
          `select id, poi_id, lang, title, summary, body, script
             from poi_texts
            where project_id = $1 and deleted_at is null and status in ('approved', 'locked')
              and poi_id = any($2::uuid[])
            order by poi_id, lang`,
          [opts.projectId, poiIds],
        )
      ).rows
    : []
  const textsByPoi = new Map<string, Map<string, (typeof textRows)[number]>>()
  for (const t of textRows) {
    const lang = normalizeLang(t.lang)
    if (!enabled.has(lang)) continue
    const m = textsByPoi.get(t.poi_id) ?? new Map()
    m.set(lang, t)
    textsByPoi.set(t.poi_id, m)
  }

  // 讲解音频：已发布文本的当前音频（is_current、ready），按格式筛
  const audioRows = poiIds.length
    ? (
        await db.query<{
          poi_id: string
          lang: string
          format: 'opus' | 'mp3'
          duration_ms: number | null
          storage_key: string
        }>(
          `select t.poi_id, a.lang, a.format, a.duration_ms, s.storage_key
             from audio_assets a
             join poi_texts t on t.id = a.poi_text_id and t.deleted_at is null
                             and t.status in ('approved', 'locked')
             join assets s on s.id = a.asset_id
            where a.project_id = $1 and a.deleted_at is null and a.is_current
              and a.status = 'ready' and t.poi_id = any($2::uuid[])
            order by t.poi_id, a.lang, a.format`,
          [opts.projectId, poiIds],
        )
      ).rows
    : []
  const audioByPoi = new Map<string, PackageMediaRef[]>()
  for (const a of audioRows) {
    const lang = normalizeLang(a.lang)
    if (!enabled.has(lang) || !audioFormats.has(a.format)) continue
    const blob = await blobFromStorage(a.storage_key, a.format, 'audio')
    const list = audioByPoi.get(a.poi_id) ?? []
    list.push({
      lang,
      file: blob.path,
      sha256: blob.sha,
      durationMs: a.duration_ms,
      format: a.format,
      size: blob.size,
    })
    audioByPoi.set(a.poi_id, list)
  }

  // 图片与视频：poi_media → media_assets（缩略 WebP 按档位挑；视频带封面帧；转好的 H.264 优先）。
  // 查询按播放顺序（pm.sort）；images[] 仍把封面放第一张，旧终端看到的和以前一样
  const mediaRows = poiIds.length
    ? (
        await db.query<{
          poi_id: string
          media_id: string
          role: 'cover' | 'gallery' | 'video'
          kind: 'image' | 'video' | 'audio'
          width: number | null
          height: number | null
          duration_ms: number | null
          variants: Array<{ format: string; width: number; height: number; assetId: string }>
          storage_key: string
          content_type: string
          poster_key: string | null
          playback_key: string | null
          caption: Record<string, string> | null
          dwell_ms: number | null
          video_end: 'next' | 'loop' | null
          muted: boolean | null
        }>(
          `select pm.poi_id, pm.media_id, pm.role, m.kind, m.width, m.height, m.duration_ms, m.variants,
                  a.storage_key, a.content_type, pa.storage_key as poster_key,
                  case when m.transcode_status = 'ready' then va.storage_key end as playback_key,
                  pm.caption, pm.dwell_ms, pm.video_end, pm.muted
             from poi_media pm
             join media_assets m on m.id = pm.media_id and m.deleted_at is null
             join assets a on a.id = m.asset_id
             left join assets pa on pa.id = m.poster_asset_id
             left join assets va on va.id = m.playback_asset_id
            where pm.project_id = $1 and pm.poi_id = any($2::uuid[])
            order by pm.poi_id, pm.sort, pm.created_at, pm.id`,
          [opts.projectId, poiIds],
        )
      ).rows
    : []
  const playbackRows = new Map(
    poiIds.length
      ? (
          await db.query<{
            poi_id: string
            advance: 'auto' | 'manual'
            image_ms: number
            narration: 'pause_narration' | 'mute_video'
          }>(
            `select poi_id, advance, image_ms, narration from poi_playback
              where project_id = $1 and poi_id = any($2::uuid[])`,
            [opts.projectId, poiIds],
          )
        ).rows.map((r) => [r.poi_id, r])
      : [],
  )
  const variantIds = [
    ...new Set(mediaRows.flatMap((m) => (m.variants ?? []).map((v) => v.assetId))),
  ]
  const variantKeys = new Map(
    variantIds.length
      ? (
          await db.query<{ id: string; storage_key: string }>(
            'select id, storage_key from assets where id = any($1::uuid[])',
            [variantIds],
          )
        ).rows.map((r) => [r.id, r.storage_key])
      : [],
  )
  const imagesByPoi = new Map<string, PackageMediaRef[]>()
  const videosByPoi = new Map<string, PackageMediaRef[]>()
  const itemsByPoi = new Map<string, PackagePlaybackItem[]>()
  const captionsOf = (caption: Record<string, string> | null): PackageText[] =>
    languages.flatMap((lang) => {
      const text = Object.entries(caption ?? {}).find(
        ([k, v]) => normalizeLang(k) === lang && v.trim(),
      )?.[1]
      return text ? [{ lang, text: text.trim() }] : []
    })
  for (const m of mediaRows) {
    const webp = (m.variants ?? [])
      .filter((v) => v.format === 'webp' && variantKeys.has(v.assetId))
      .sort((a, b) => a.width - b.width)
    const thumbVariant = webp[0]
    const thumb =
      mediaTier !== 'compact' && thumbVariant && thumbVariant.width <= 480
        ? await blobFromStorage(variantKeys.get(thumbVariant.assetId) as string, 'webp', 'image')
        : null
    if (m.kind === 'image' && m.role !== 'video') {
      const limit = mediaTier === 'compact' ? 960 : 1920
      const chosen =
        mediaTier === 'full' || webp.length === 0
          ? null
          : ([...webp].reverse().find((v) => v.width <= limit) ?? webp[0])
      const main = chosen
        ? await blobFromStorage(variantKeys.get(chosen.assetId) as string, 'webp', 'image')
        : await blobFromStorage(m.storage_key, extOf(m.content_type, 'jpg'), 'image')
      const list = imagesByPoi.get(m.poi_id) ?? []
      list.push({
        id: m.media_id,
        lang: null,
        file: main.path,
        sha256: main.sha,
        durationMs: null,
        format: chosen ? 'webp' : extOf(m.content_type, 'jpg'),
        size: main.size,
        width: chosen?.width ?? m.width,
        height: chosen?.height ?? m.height,
        role: m.role === 'cover' ? 'cover' : 'gallery',
        thumbFile: thumb && thumb.path !== main.path ? thumb.path : null,
        posterFile: null,
      })
      imagesByPoi.set(m.poi_id, list)
      const items = itemsByPoi.get(m.poi_id) ?? []
      items.push({
        kind: 'image',
        file: main.path,
        durationMs:
          m.dwell_ms ?? playbackRows.get(m.poi_id)?.image_ms ?? POI_MEDIA_DEFAULT_IMAGE_MS,
        videoEnd: null,
        captions: captionsOf(m.caption),
      })
      itemsByPoi.set(m.poi_id, items)
    } else if (m.kind === 'video' && mediaTier !== 'compact') {
      const video = m.playback_key
        ? await blobFromStorage(m.playback_key, 'mp4', 'video')
        : await blobFromStorage(m.storage_key, extOf(m.content_type, 'mp4'), 'video')
      const poster = m.poster_key ? await blobFromStorage(m.poster_key, 'webp', 'image') : null
      const list = videosByPoi.get(m.poi_id) ?? []
      list.push({
        id: m.media_id,
        lang: null,
        file: video.path,
        sha256: video.sha,
        durationMs: m.duration_ms,
        format: m.playback_key ? 'mp4' : extOf(m.content_type, 'mp4'),
        size: video.size,
        width: m.width,
        height: m.height,
        role: 'video',
        thumbFile: poster?.path ?? null,
        posterFile: poster?.path ?? null,
      })
      videosByPoi.set(m.poi_id, list)
      const items = itemsByPoi.get(m.poi_id) ?? []
      items.push({
        kind: 'video',
        file: video.path,
        durationMs: m.duration_ms,
        videoEnd: m.video_end ?? 'next',
        muted: m.muted ?? false,
        captions: captionsOf(m.caption),
      })
      itemsByPoi.set(m.poi_id, items)
    }
  }
  // 旧终端按 images[0] 当头图：封面放第一张（播放顺序在 playback.items 里）
  for (const list of imagesByPoi.values())
    list.sort((a, b) => (a.role === 'cover' ? 0 : 1) - (b.role === 'cover' ? 0 : 1))

  const playbackOf = (poiId: string): Pick<PackagePoi, 'playback'> => {
    const items = itemsByPoi.get(poiId)
    if (!items?.length) return {}
    const row = playbackRows.get(poiId)
    return {
      playback: {
        advance: row?.advance ?? 'auto',
        imageMs: row?.image_ms ?? POI_MEDIA_DEFAULT_IMAGE_MS,
        narration: row?.narration ?? 'pause_narration',
        items,
      },
    }
  }
  const pois: PackagePoi[] = included.map((p) => {
    const titles = i18n(p.name).filter((t) => enabled.has(t.lang))
    const intros = p.intro ? i18n(p.intro) : []
    const published = textsByPoi.get(p.id) ?? new Map()
    const langs = languages.filter((l) => published.has(l) || titles.some((t) => t.lang === l))
    const texts: PackagePoiText[] = langs.map((lang) => {
      const row = published.get(lang)
      const legacyTitle = titles.find((t) => t.lang === lang)?.text ?? ''
      const legacySummary = intros.find((i) => i.lang === lang)?.text ?? null
      const body = row ? row.body.trim() || null : null
      const storedSummary = row ? row.summary.trim() || null : null
      // 写库时服务端会把「留空」的简介补成 deriveSummary(body)；这种自动简介按列表口径重摘成开头一两句
      const autoDerived =
        storedSummary !== null && body !== null && storedSummary === deriveSummary(body)
      // 简介留空时从介绍自动摘（与后台预览同一规则）；手写的简介原样保留
      const summaryText = autoDerived
        ? autoSummary(body ?? '', lang) || null
        : (storedSummary ?? legacySummary ?? (body ? autoSummary(body, lang) : null))
      return {
        lang,
        title: row?.title.trim() || legacyTitle,
        // 简介是屏上短文案：超长时按句末规则缩短显示（存量与正文不动）
        summary: summaryText ? fitDisplayText(summaryText, 140) || null : null,
        body,
        script: row ? row.script.trim() || null : null,
      }
    })
    return {
      id: p.id,
      spaceId: p.space_id,
      ...(p.type_id ? { typeId: p.type_id } : {}),
      code: p.code,
      // 没选图标的按名称猜（停车场 → 停车），与后台分类计数同一规则；猜不到才算景点
      iconKey: effectiveIconKey(p.icon_key, p.name.zh ?? ''),
      x: p.x as number,
      y: p.y as number,
      displayLevel: p.display_level,
      labelPrinted:
        opts.labelPrinted === 'all' ||
        (Array.isArray(opts.labelPrinted) && opts.labelPrinted.includes(p.id)),
      texts,
      aliases: p.aliases,
      // 编号也能搜（SSGC）；名称拼音全拼与首字母由 searchKeysOf 生成
      searchKeys: searchKeysOf([
        ...texts.map((t) => t.title),
        ...p.aliases,
        ...(p.code ? [p.code] : []),
      ]),
      openHours: openHoursTexts(p.open_hours, languages),
      ...(p.tags?.length ? { tags: p.tags } : {}),
      ...(p.status === 'closed'
        ? {
            closed: true,
            closedReason: p.closed_reason
              ? i18n(p.closed_reason).filter((t) => enabled.has(t.lang))
              : [],
          }
        : {}),
      ...(p.blocks?.length
        ? {
            blocks: p.blocks
              .filter(
                (
                  b,
                ): b is {
                  kind: 'text' | 'media' | 'audio' | 'gallery'
                  mediaId?: string
                  mediaIds?: string[]
                } =>
                  b.kind === 'text' ||
                  b.kind === 'media' ||
                  b.kind === 'audio' ||
                  b.kind === 'gallery',
              )
              .map((b) => ({
                kind: b.kind,
                ...(b.mediaId ? { mediaId: b.mediaId } : {}),
                ...(b.mediaIds?.length ? { mediaIds: b.mediaIds } : {}),
              })),
          }
        : {}),
      images: imagesByPoi.get(p.id) ?? [],
      audio: audioByPoi.get(p.id) ?? [],
      videos: videosByPoi.get(p.id) ?? [],
      ...playbackOf(p.id),
    }
  })

  const routes = await collectRoutes(db, opts.projectId, spaceIds, new Set(pois.map((p) => p.id)))
  // v1.5 公告：未删除的都进包，已过期超过 30 天的剔除（免得包越积越大）；
  // notices.json 装全量，设备层按设备位预过滤（全部 / 设备组 / 单个设备位）
  const generatedAtMs = new Date(opts.generatedAt ?? new Date().toISOString()).getTime()
  const noticeCutoff = generatedAtMs - 30 * 24 * 3600 * 1000
  const noticeRows = (
    await db.query<{
      id: string
      title: Record<string, string>
      body: Record<string, string>
      level: 'normal' | 'important'
      starts_at: Date | string
      ends_at: Date | string | null
      scope_kind: 'all' | 'group' | 'slot'
      scope_group_id: string | null
      scope_slot_id: string | null
    }>(
      `select id, title, body, level, starts_at, ends_at, scope_kind, scope_group_id, scope_slot_id
         from notices
        where project_id = $1 and deleted_at is null
        order by starts_at, id`,
      [opts.projectId],
    )
  ).rows.filter((r) => r.ends_at == null || new Date(r.ends_at).getTime() >= noticeCutoff)
  const noticeItems = noticeRows.map((r) => ({
    scopeKind: r.scope_kind,
    scopeGroupId: r.scope_group_id,
    scopeSlotId: r.scope_slot_id,
    notice: {
      id: r.id,
      titles: i18n(r.title).filter((t) => enabled.has(t.lang)),
      bodies: i18n(r.body).filter((t) => enabled.has(t.lang)),
      level: r.level,
      startsAt: isoWithTz(new Date(r.starts_at), project.time_zone),
      endsAt: r.ends_at == null ? null : isoWithTz(new Date(r.ends_at), project.time_zone),
    } satisfies PackageNotice,
  }))
  const groupDevices = new Map<string, Set<string>>(
    (
      await db.query<{ id: string; device_ids: string[] | null }>(
        `select id, device_ids from device_groups where project_id = $1 and deleted_at is null`,
        [opts.projectId],
      )
    ).rows.map((g) => [g.id, new Set(g.device_ids ?? [])]),
  )
  const noticesForSlot = (slotId: string, deviceIds: string[]): PackageNotice[] =>
    noticeItems
      .filter(
        (n) =>
          n.scopeKind === 'all' ||
          n.scopeSlotId === slotId ||
          (n.scopeGroupId != null &&
            [...(groupDevices.get(n.scopeGroupId) ?? [])].some((id) => deviceIds.includes(id))),
      )
      .map((n) => n.notice)
  // 设备层：每个设备位一份（未设定位置的也发：屏幕方向与尺寸照样有用）
  const layers: Array<{ layer: PackageDeviceLayer; data: Uint8Array }> = []
  if (opts.deviceLayers) {
    const slots = (
      await db.query<{
        id: string
        name: string
        space_id: string | null
        x: number | null
        y: number | null
        heading: number | null
        orientation: 'portrait' | 'landscape' | 'auto'
        screen: { diagonalInches?: number | null; bottomHeightMm?: number | null } | null
        device_ids: string[] | null
        device_type: string | null
        device_type_id: string | null
      }>(
        `select s.id, s.name, s.space_id, s.x, s.y, s.heading, s.orientation, s.screen,
                (select t.key from device_types t where t.id = s.device_type_id) as device_type,
                s.device_type_id,
                array(select d.id::text from devices d
                       where d.slot_id = s.id and d.deleted_at is null order by d.id) as device_ids
           from device_slots s
          where s.project_id = $1 and s.deleted_at is null and s.status <> 'retired'
          order by s.id`,
        [opts.projectId],
      )
    ).rows
    for (const s of slots) {
      const placed = s.x != null && s.y != null && !!s.space_id && spaceIds.has(s.space_id)
      const device: PackageDevice = {
        deviceId: null,
        slotName: s.name,
        hereSpaceId: placed ? s.space_id : null,
        hereX: placed ? s.x : null,
        hereY: placed ? s.y : null,
        headingDeg: s.heading,
        diagonalInches: s.screen?.diagonalInches ?? null,
        bottomHeightMm:
          typeof s.screen?.bottomHeightMm === 'number' ? Math.round(s.screen.bottomHeightMm) : null,
        slotId: s.id,
        orientation: s.orientation,
      }
      // v1.4：这台设备到每个点位的路线（发布时预计算，终端直接画；没挂接的按垂足吸附）
      // B3-3：设备层覆盖用版本包里已发布的 routes.json / pois.json（routeSource），
      // 起点的入口若漂移在内存里按新坐标重挂，不把草稿改动带进大屏。
      if (placed) {
        const precomputed = precomputeSlotRoutes(
          opts.routeSource?.routes ?? routes,
          spaces,
          opts.routeSource?.pois ?? pois,
          {
            slotId: s.id,
            spaceId: s.space_id as string,
            x: s.x as number,
            y: s.y as number,
          },
        )
        if (precomputed) {
          device.routes = precomputed.routes
          device.routeOrigin = precomputed.origin
        }
      }
      // v1.5：作用到这个设备位的公告（全部 + 它所在的设备组 + 单个设备位）
      const slotNotices = noticesForSlot(s.id, s.device_ids ?? [])
      if (slotNotices.length) device.notices = slotNotices
      const own = opts.terminal?.forSlot?.({
        id: s.id,
        deviceIds: s.device_ids ?? [],
        deviceTypeId: s.device_type_id,
      })
      if (own && JSON.stringify(own) !== JSON.stringify(opts.terminal?.common))
        device.terminal = await fillStandby(own)
      layers.push({
        layer: {
          slotId: s.id,
          file: deviceLayerPath(s.id),
          deviceIds: s.device_ids ?? [],
          ...(s.device_type ? { deviceType: s.device_type } : {}),
        },
        data: json(device),
      })
    }
  }

  const icons = await collectPoiIcons(
    db,
    storage,
    opts.projectId,
    blobFromStorage,
    addBlob,
    opts.rasterizeIcon,
  )

  const phrasebook = await collectPhrasebook(db, opts.projectId, languages, async (key, format) => {
    if (!audioFormats.has(format)) return null
    return blobFromStorage(key, format, 'audio')
  })
  const commonTerminal = await fillStandby(opts.terminal?.common ?? DEFAULT_TERMINAL)
  const brand = await collectBrand(db, opts.projectId, blobFromStorage)
  // 单设备打包（device.json）：带上这个设备位的公告；不知道设备位时带全量（操作工具场景，终端按时间过滤照样对）
  let rootDevice = opts.device
  if (rootDevice && noticeItems.length) {
    const forRoot = rootDevice.slotId
      ? noticesForSlot(
          rootDevice.slotId,
          (
            await db.query<{ device_ids: string[] | null }>(
              `select array(select d.id::text from devices d
                        where d.slot_id = $1 and d.deleted_at is null order by d.id) as device_ids`,
              [rootDevice.slotId],
            )
          ).rows[0]?.device_ids ?? [],
        )
      : noticeItems.map((n) => n.notice)
    if (forRoot.length) rootDevice = { ...rootDevice, notices: forRoot }
  }
  const entries: Array<{ path: string; data: Uint8Array; role: PackageFile['role'] }> = [
    { path: 'spaces.json', data: json(spaces), role: 'spaces' },
    {
      path: 'pois.json',
      data: json({ pois, types: poiTypes, ...(icons.length ? { icons } : {}) }),
      role: 'pois',
    },
    { path: 'routes.json', data: json(routes), role: 'routes' },
    // v1.3 常用短语库：没有启用的短语时不出这个文件（老项目的内容哈希不变）。role 用 pois：files[].role 是 v1.0 的封闭枚举，
    // 旧终端遇到不认识的值会整包拒收；终端按路径 phrases.json 识别它
    ...(phrasebook
      ? [{ path: 'phrases.json', data: json(phrasebook), role: 'pois' as const }]
      : []),
    // v1.5 公告：没有公告时不出这个文件（老项目的内容哈希不变）。role 用 pois，终端按路径 notices.json 识别
    ...(noticeItems.length
      ? [
          {
            path: 'notices.json',
            data: json({ notices: noticeItems.map((n) => n.notice) }),
            role: 'pois' as const,
          },
        ]
      : []),
    ...(rootDevice
      ? [{ path: 'device.json', data: json(rootDevice), role: 'device' as const }]
      : []),
    ...layers.map((l) => ({ path: l.layer.file, data: l.data, role: 'device' as const })),
    ...[...blobs.values()],
  ]
  const files: PackageFile[] = entries
    .map((e) => ({ path: e.path, sha256: sha256Hex(e.data), size: e.data.length, role: e.role }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))

  // v1.6 现场求助：急救 120 与项目设置里的景区救援电话（没配为 null，终端只显示 120）
  const assistRow = (
    await db.query<{ rescue_phone: string | null }>(
      'select rescue_phone from assist_settings where project_id = $1',
      [opts.projectId],
    )
  ).rows[0]
  const assist: PackageAssist = {
    emergencyPhone: ASSIST_EMERGENCY_PHONE,
    rescuePhone: assistRow?.rescue_phone ?? null,
  }
  const manifest: PackageManifest = packageManifestSchema.parse({
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    projectId: project.id,
    projectNames:
      typeof project.name === 'string'
        ? [{ lang: defaultLanguage, text: project.name }]
        : i18n(project.name),
    releaseSeq: opts.releaseSeq,
    contentHash: contentHash(files),
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    keyId: keyIdOf(publicKeyBytes(opts.privateKey)),
    languages,
    defaultLanguage,
    fallbackLanguages,
    timeZone: project.time_zone,
    terminal: commonTerminal,
    files,
    formatRevision: PACKAGE_FORMAT_REVISION,
    languageSettings,
    mediaTier,
    ...(layers.length ? { deviceLayers: layers.map((l) => l.layer) } : {}),
    ...(brand ? { brand } : {}),
    assist,
  })
  const manifestBytes = json(manifest)
  const signature = signManifest(manifestBytes, opts.privateKey)
  const all: ZipEntry[] = [
    { path: 'manifest.json', data: manifestBytes },
    { path: 'manifest.sig', data: Buffer.from(signature) },
    ...entries.map((e) => ({ path: e.path, data: e.data })),
  ]
  return {
    manifest,
    manifestBytes,
    signature,
    entries: all,
    pois,
    spaces: spaces.spaces.length,
    devices: layers.length,
  }
}

/**
 * v1.3 常用短语库（多语言与语音 §6.4）：启用的短语按分类顺序、分类内排序排好；文字只取终端语种；音频只取 ready 的
 * （文字改过时服务端已清掉旧音频，所以包里的音频一定读的是当前文字；音色或读音词典变了的「过期」音频照样进包）。
 * 没有任何带文字的启用短语时返回 null（不出 phrases.json）。
 */
/**
 * 项目自定义点位图标（迁移 0016）：每个图标位一条，原件与终端位图都按内容哈希进 blobs/（同一张图给几个图标位只存一份）。
 * 位图转换失败的那一张 rasterFile 为 null（终端用内置图标），不影响整包。
 */
export async function collectPoiIcons(
  db: Queryable,
  storage: ObjectStorage,
  projectId: string,
  fromStorage: (
    key: string,
    ext: string,
    role: PackageFile['role'],
  ) => Promise<{ path: string; sha: string; size: number }>,
  addBlob: (
    data: Uint8Array,
    ext: string,
    role: PackageFile['role'],
  ) => { path: string; sha: string },
  rasterize?: (bytes: Uint8Array, format: 'svg' | 'png') => Promise<Uint8Array>,
): Promise<PackagePoiIcon[]> {
  const rows = (
    await db.query<{ icon_key: string; format: 'svg' | 'png'; storage_key: string }>(
      `select i.icon_key, i.format, a.storage_key
         from project_poi_icons i
         join assets a on a.id = i.asset_id
        where i.project_id = $1 and i.deleted_at is null
        order by i.icon_key`,
      [projectId],
    )
  ).rows
  const rasters = new Map<string, { path: string; sha: string } | null>()
  const out: PackagePoiIcon[] = []
  for (const r of rows) {
    const original = await fromStorage(r.storage_key, r.format, 'image')
    let raster: { path: string; sha: string } | null = null
    if (rasterize) {
      if (!rasters.has(original.sha)) {
        let made: { path: string; sha: string } | null = null
        try {
          const src = await storage.get(r.storage_key)
          made = src ? addBlob(await rasterize(src.body, r.format), 'png', 'image') : null
        } catch {
          made = null
        }
        rasters.set(original.sha, made)
      }
      raster = rasters.get(original.sha) ?? null
    }
    // 没有转换器（离线打包工具）：PNG 原件直接给终端用，SVG 没有位图
    if (!raster && !rasterize && r.format === 'png') raster = original
    out.push({
      iconKey: r.icon_key,
      file: original.path,
      sha256: original.sha,
      format: r.format,
      size: original.size,
      rasterFile: raster?.path ?? null,
      rasterSha256: raster?.sha ?? null,
    })
  }
  return out
}

export async function collectPhrasebook(
  db: Queryable,
  projectId: string,
  languages: readonly string[],
  blob: (
    storageKey: string,
    format: 'opus' | 'mp3',
  ) => Promise<{ path: string; sha: string; size: number } | null>,
): Promise<PackagePhrasebook | null> {
  const rank = new Map(languages.map((l, i) => [l, i]))
  const categories = (
    await db.query<{ id: string; key: string; names: Record<string, string> }>(
      `select id, key, names from phrase_categories
        where project_id = $1 and deleted_at is null
        order by sort, key`,
      [projectId],
    )
  ).rows
  const phraseRows = (
    await db.query<{ id: string; category_id: string; intent: string }>(
      `select p.id, p.category_id, p.intent
         from phrases p join phrase_categories c on c.id = p.category_id and c.deleted_at is null
        where p.project_id = $1 and p.deleted_at is null and p.enabled
        order by c.sort, c.key, p.sort, p.intent`,
      [projectId],
    )
  ).rows
  if (!phraseRows.length) return null
  const texts = (
    await db.query<{
      phrase_id: string
      lang: string
      text: string
      audio_status: string
      duration_ms: number | null
      opus_key: string | null
      mp3_key: string | null
    }>(
      `select t.phrase_id, t.lang, t.text, t.audio_status, t.duration_ms,
              o.storage_key as opus_key, m.storage_key as mp3_key
         from phrase_texts t
         left join assets o on o.id = t.opus_asset_id
         left join assets m on m.id = t.mp3_asset_id
        where t.project_id = $1 and t.deleted_at is null and t.phrase_id = any($2::uuid[])`,
      [projectId, phraseRows.map((p) => p.id)],
    )
  ).rows
  const byPhrase = new Map<string, typeof texts>()
  for (const t of texts) {
    const lang = normalizeLang(t.lang)
    if (!rank.has(lang)) continue
    byPhrase.set(t.phrase_id, [...(byPhrase.get(t.phrase_id) ?? []), { ...t, lang }])
  }
  const order = (a: { lang: string }, b: { lang: string }) =>
    (rank.get(a.lang) ?? 0) - (rank.get(b.lang) ?? 0)
  const keyOf = new Map(categories.map((c) => [c.id, c.key]))
  const phrases: PackagePhrasebook['phrases'] = []
  for (const p of phraseRows) {
    const list = (byPhrase.get(p.id) ?? []).sort(order)
    if (!list.length) continue
    const audio: PackageMediaRef[] = []
    for (const t of list) {
      if (t.audio_status !== 'ready') continue
      for (const [format, key] of [
        ['opus', t.opus_key],
        ['mp3', t.mp3_key],
      ] as const) {
        if (!key) continue
        const b = await blob(key, format)
        if (b)
          audio.push({
            lang: t.lang,
            file: b.path,
            sha256: b.sha,
            durationMs: t.duration_ms,
            format,
            size: b.size,
          })
      }
    }
    phrases.push({
      id: p.id,
      categoryKey: keyOf.get(p.category_id) as string,
      intent: p.intent,
      texts: list.map((t) => ({ lang: t.lang, text: t.text })),
      audio,
    })
  }
  if (!phrases.length) return null
  const used = new Set(phrases.map((p) => p.categoryKey))
  return {
    categories: categories
      .filter((c) => used.has(c.key))
      .map((c) => ({
        key: c.key,
        names: Object.entries(c.names ?? {})
          .map(([lang, text]) => ({ lang: normalizeLang(lang), text }))
          .filter((n) => rank.has(n.lang) && n.text.trim())
          .sort(order),
      })),
    phrases,
  }
}

/**
 * v1.2 路网：每个空间一张（route_networks，迁移 0007），整张带进包。路段长度直接用保存时算好的 length_m
 * （配准或手填比例尺），终端不必再带配准矩阵；一张网里只要有一条路段没有米数，整张按像素（unit = px），终端不报米数与用时。
 * 挂接的点位不在本包里（未落位、已停用）时去掉挂接，节点照留（它仍是路网的一部分）。
 */
export async function collectRoutes(
  db: Queryable,
  projectId: string,
  spaceIds: ReadonlySet<string>,
  poiIds: ReadonlySet<string>,
): Promise<PackageRoutes> {
  const networks = (
    await db.query<{
      id: string
      space_id: string
      walk_speed: number
      accessible_speed: number
      stairs_penalty: number
    }>(
      `select id, space_id, walk_speed, accessible_speed, stairs_penalty
         from route_networks
        where project_id = $1 and deleted_at is null
        order by space_id`,
      [projectId],
    )
  ).rows.filter((n) => spaceIds.has(n.space_id))
  const out: PackageRoutes = { nodes: [], edges: [], networks: [] }
  if (networks.length === 0) return out
  const ids = networks.map((n) => n.id)
  const nodeRows = (
    await db.query<{
      id: string
      network_id: string
      x: number
      y: number
      lng: number | null
      lat: number | null
      poi_id: string | null
      slot_id: string | null
    }>(
      `select id, network_id, x, y, lng, lat, poi_id, slot_id
         from route_nodes where network_id = any($1::uuid[]) order by id`,
      [ids],
    )
  ).rows
  const edgeRows = (
    await db.query<{
      id: string
      network_id: string
      from_node: string
      to_node: string
      kind: 'walkway' | 'road' | 'stairs' | 'ramp'
      accessible: boolean
      oneway: boolean
      length_m: number | null
      open_from: string | null
      open_to: string | null
    }>(
      `select id, network_id, from_node, to_node, kind, accessible, oneway, length_m, open_from, open_to
         from route_edges where network_id = any($1::uuid[]) order by id`,
      [ids],
    )
  ).rows
  const spaceOf = new Map(networks.map((n) => [n.id, n.space_id]))
  const nodeById = new Map(nodeRows.map((n) => [n.id, n]))
  const round = (v: number) => Math.round(v * 100) / 100
  for (const n of nodeRows)
    out.nodes.push({
      id: n.id,
      spaceId: spaceOf.get(n.network_id) as string,
      x: round(n.x),
      y: round(n.y),
      lng: n.lng,
      lat: n.lat,
      poiId: n.poi_id && poiIds.has(n.poi_id) ? n.poi_id : null,
      slotId: n.slot_id,
    })
  for (const e of edgeRows) {
    const a = nodeById.get(e.from_node)
    const b = nodeById.get(e.to_node)
    if (!a || !b) continue
    out.edges.push({
      id: e.id,
      from: e.from_node,
      to: e.to_node,
      path: [round(a.x), round(a.y), round(b.x), round(b.y)],
      lengthMeters: e.length_m === null ? null : Math.round(e.length_m * 1000) / 1000,
      accessible: e.kind !== 'stairs' && e.accessible,
      kind: e.kind,
      oneway: e.oneway,
      openHours: e.open_from && e.open_to ? { from: e.open_from, to: e.open_to } : null,
    })
  }
  for (const n of networks) {
    const edges = edgeRows.filter((e) => e.network_id === n.id)
    out.networks?.push({
      spaceId: n.space_id,
      walkSpeed: n.walk_speed,
      accessibleSpeed: n.accessible_speed,
      stairsPenalty: n.stairs_penalty,
      unit: edges.length > 0 && edges.every((e) => e.length_m !== null) ? 'm' : 'px',
    })
  }
  return out
}

/** 语种自称（project_languages 缺行时的兜底，与迁移 0008 的默认值一致） */
const DISPLAY_NAMES: Record<string, string> = {
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
}
const extOf = (contentType: string, fallback: string) =>
  EXT_BY_TYPE[contentType.split(';')[0]?.trim().toLowerCase() ?? ''] ?? fallback

function i18n(value: Record<string, string>) {
  return Object.entries(value)
    .filter(([, text]) => typeof text === 'string' && text.trim() !== '')
    .map(([lang, text]) => ({ lang: normalizeLang(lang), text }))
}

const DAY_NAMES: Record<string, string[]> = {
  zh: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
}

/** 开放时间规则 → 各语种显示文案（内容包 openHours 是给人看的文本数组） */
function openHoursTexts(
  rules: { days: number[]; open: string; close: string }[] | null,
  languages: string[],
): { lang: string; text: string }[] {
  if (!rules?.length) return []
  return languages.map((lang) => {
    const names = DAY_NAMES[lang.split('-')[0] as string] ?? DAY_NAMES.en
    const parts = rules.map((r) => {
      const days = [...r.days].sort((a, b) => a - b)
      const label =
        days.length === 7
          ? lang.startsWith('zh')
            ? '每天'
            : 'Daily'
          : days
              .map((d) => (names as string[])[d] ?? '')
              .filter(Boolean)
              .join(lang.startsWith('zh') ? '、' : ', ')
      return `${label} ${r.open}–${r.close}`
    })
    return { lang, text: parts.join(lang.startsWith('zh') ? '；' : '; ') }
  })
}

/** 带时区偏移的 ISO 8601（如 2026-11-09T08:00:00+08:00）：偏移按给定时区在该时刻的实际偏移算（含夏令时） */
function isoWithTz(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(value)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0')
  const asUTC = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  const offsetMin = Math.round((asUTC - Math.floor(value.getTime() / 1000) * 1000) / 60000)
  const shifted = new Date(value.getTime() + offsetMin * 60000)
  const sign = offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(offsetMin)
  const oh = String(Math.floor(abs / 60)).padStart(2, '0')
  const om = String(abs % 60).padStart(2, '0')
  return `${shifted.toISOString().replace(/\.\d{3}Z$/, '')}${sign}${oh}:${om}`
}
