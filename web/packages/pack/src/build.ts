/**
 * 从数据库生成内容包 v1（docs/内容包格式.md）。
 * 读：项目（名称、时区、语种）、空间与生效底图版本（PMTiles）、点位；用对象存储读底图文件。
 * 两个使用方：api 的发布服务（collectPackage，产物进对象存储）与 tools/package-build（buildPackage，写目录与 zip）。
 */

import type { KeyObject } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  PACKAGE_FORMAT,
  PACKAGE_FORMAT_VERSION,
  type PackageCategory,
  type PackageDevice,
  type PackageFile,
  type PackageManifest,
  type PackagePoi,
  type PackageRoutes,
  type PackageSpaces,
  type PackageTerminalConfig,
  packageManifestSchema,
} from '@zhijing/contract'
import type { ObjectStorage } from '@zhijing/storage'
import { pinyin } from 'pinyin-pro'
import {
  contentHash,
  keyIdOf,
  publicKeyBytes,
  sha256Hex,
  signManifest,
  writeZip,
  type ZipEntry,
} from './format.ts'

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

/** 默认分类（终端体验设计 §4.3：固定顺序的 6 个）；项目定制落地后由定制配置覆盖。 */
export const DEFAULT_CATEGORIES: PackageCategory[] = [
  {
    key: 'scenic',
    iconKey: 'ic_poi_scenic',
    names: names('景点', 'Sights', '見どころ', '명소'),
    poiIconKeys: ['ic_poi_scenic', 'ic_poi_viewpoint', 'ic_poi_photo'],
  },
  {
    key: 'venue',
    iconKey: 'ic_poi_exhibition',
    names: names('场馆', 'Venues', '施設', '전시관'),
    poiIconKeys: ['ic_poi_exhibition', 'ic_poi_memorial'],
  },
  {
    key: 'service',
    iconKey: 'ic_poi_visitor_center',
    names: names('服务', 'Services', 'サービス', '서비스'),
    poiIconKeys: ['ic_poi_visitor_center', 'ic_poi_info', 'ic_poi_ticket', 'ic_poi_medical'],
  },
  {
    key: 'toilet',
    iconKey: 'ic_poi_toilet',
    names: names('厕所', 'Toilets', 'トイレ', '화장실'),
    poiIconKeys: ['ic_poi_toilet', 'ic_poi_toilet_accessible', 'ic_poi_nursery'],
  },
  {
    key: 'food',
    iconKey: 'ic_poi_food',
    names: names('餐饮购物', 'Food & Shops', '飲食・買い物', '식당·쇼핑'),
    poiIconKeys: ['ic_poi_food', 'ic_poi_shop', 'ic_poi_water', 'ic_poi_rest', 'ic_poi_charging'],
  },
  {
    key: 'transport',
    iconKey: 'ic_poi_entrance',
    names: names('出入口交通', 'Gates & Transport', '出入口・交通', '출입구·교통'),
    poiIconKeys: ['ic_poi_entrance', 'ic_poi_parking', 'ic_poi_bus', 'ic_poi_accessible'],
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
  /** 设备专属：「您在这里」 */
  device?: PackageDevice | undefined
  /** 底图上已印有名称的点位：all = 全部（点位名取自底图地名时），或点位 ID 列表 */
  labelPrinted?: 'all' | string[] | undefined
  generatedAt?: string | undefined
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
  return { manifest: pkg.manifest, pois: pkg.pois.length, spaces: pkg.spaces }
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
  const projectLangs = project.languages.map(normalizeLang)
  const languages = opts.languages ?? projectLangs
  const defaultLanguage = projectLangs[0] ?? 'zh-Hans'
  const fallbackLanguages = [
    ...languages.filter((l) => l !== defaultLanguage && l === 'en'),
    defaultLanguage,
  ]

  const blobs = new Map<string, { path: string; data: Uint8Array; role: PackageFile['role'] }>()
  const addBlob = (data: Uint8Array, ext: string, role: PackageFile['role']) => {
    const sha = sha256Hex(data)
    const path = `blobs/${sha}.${ext}`
    blobs.set(path, { path, data, role })
    return { path, sha }
  }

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
      code: string | null
      icon_key: string | null
      x: number | null
      y: number | null
      display_level: 'far' | 'mid' | 'near'
      name: Record<string, string>
      intro: Record<string, string> | null
      aliases: string[]
    }>(
      `select id, space_id, code, icon_key, x, y, display_level, name, intro, aliases
         from pois
        where project_id = $1 and deleted_at is null and status = 'active'
          and x is not null and y is not null
        order by created_at, id`,
      [opts.projectId],
    )
  ).rows
  const spaceIds = new Set(spaces.spaces.map((s) => s.id))
  const pois: PackagePoi[] = poiRows
    .filter((p) => spaceIds.has(p.space_id))
    .map((p) => {
      const titles = i18n(p.name)
      const intros = p.intro ? i18n(p.intro) : []
      return {
        id: p.id,
        spaceId: p.space_id,
        code: p.code,
        iconKey: p.icon_key ?? 'ic_poi_scenic',
        x: p.x as number,
        y: p.y as number,
        displayLevel: p.display_level,
        labelPrinted:
          opts.labelPrinted === 'all' ||
          (Array.isArray(opts.labelPrinted) && opts.labelPrinted.includes(p.id)),
        texts: titles.map((t) => ({
          lang: t.lang,
          title: t.text,
          summary: intros.find((i) => i.lang === t.lang)?.text ?? null,
          body: null,
        })),
        aliases: p.aliases,
        searchKeys: searchKeysOf([...titles.map((t) => t.text), ...p.aliases]),
        openHours: [],
        images: [],
        audio: [],
      }
    })

  const routes: PackageRoutes = { nodes: [], edges: [] }
  const entries: Array<{ path: string; data: Uint8Array; role: PackageFile['role'] }> = [
    { path: 'spaces.json', data: json(spaces), role: 'spaces' },
    { path: 'pois.json', data: json({ pois }), role: 'pois' },
    { path: 'routes.json', data: json(routes), role: 'routes' },
    ...(opts.device
      ? [{ path: 'device.json', data: json(opts.device), role: 'device' as const }]
      : []),
    ...[...blobs.values()],
  ]
  const files: PackageFile[] = entries
    .map((e) => ({ path: e.path, sha256: sha256Hex(e.data), size: e.data.length, role: e.role }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))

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
    terminal: DEFAULT_TERMINAL,
    files,
  })
  const manifestBytes = json(manifest)
  const signature = signManifest(manifestBytes, opts.privateKey)
  const all: ZipEntry[] = [
    { path: 'manifest.json', data: manifestBytes },
    { path: 'manifest.sig', data: Buffer.from(signature) },
    ...entries.map((e) => ({ path: e.path, data: e.data })),
  ]
  return { manifest, manifestBytes, signature, entries: all, pois, spaces: spaces.spaces.length }
}

function i18n(value: Record<string, string>) {
  return Object.entries(value)
    .filter(([, text]) => typeof text === 'string' && text.trim() !== '')
    .map(([lang, text]) => ({ lang: normalizeLang(lang), text }))
}
