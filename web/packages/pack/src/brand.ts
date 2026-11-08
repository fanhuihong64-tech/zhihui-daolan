/**
 * 内容包里的项目品牌与待机播放媒体（0018）：
 * - collectBrand：project_brands → 清单 brand（Logo 原图与派生的顶栏 / 屏保尺寸都进 blobs）；
 * - fillStandby：terminal.standby 里的 mediaId → 包内文件（图片挑合适宽度的 WebP，视频带封面帧；compact 档不带视频）。
 * 调用方负责事务与 app.tenant_id。
 */
import type {
  PackageBrand,
  PackageFile,
  PackageLogo,
  PackageMediaTier,
  PackageStandbyItem,
  PackageTerminalConfig,
} from '@zhijing/contract'
import type { Queryable } from './build.ts'

type Blob = { path: string; sha: string; size: number }
export type BlobLoader = (key: string, ext: string, role: PackageFile['role']) => Promise<Blob>

const extOf = (contentType: string, fallback: string) => {
  const t = contentType.toLowerCase()
  if (t.includes('png')) return 'png'
  if (t.includes('webp')) return 'webp'
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpg'
  if (t.includes('avif')) return 'avif'
  if (t.includes('mp4')) return 'mp4'
  if (t.includes('webm')) return 'webm'
  return fallback
}

interface LogoValue {
  mediaId: string
  assetId: string
  width: number
  height: number
  topbar: { assetId: string; width: number; height: number }
  screensaver: { assetId: string; width: number; height: number }
}

const VARIANTS = ['horizontalLight', 'horizontalDark', 'squareLight', 'squareDark'] as const

async function assetKeys(db: Queryable, ids: string[]) {
  if (!ids.length) return new Map<string, { key: string; type: string }>()
  const rows = (
    await db.query<{ id: string; storage_key: string; content_type: string }>(
      'select id, storage_key, content_type from assets where id = any($1::uuid[])',
      [ids],
    )
  ).rows
  return new Map(rows.map((r) => [r.id, { key: r.storage_key, type: r.content_type }]))
}

/** 项目品牌：没设过（或什么都没填）返回 undefined，清单里就不出 brand */
export async function collectBrand(
  db: Queryable,
  projectId: string,
  load: BlobLoader,
): Promise<PackageBrand | undefined> {
  const row = (
    await db.query<{
      logos: Partial<Record<(typeof VARIANTS)[number], LogoValue | null>>
      brand_color: string | null
      welcome: Array<{ lang: string; text: string }>
    }>('select logos, brand_color, welcome from project_brands where project_id = $1', [projectId])
  ).rows[0]
  if (!row) return undefined
  const present = VARIANTS.flatMap((v) => (row.logos[v] ? [row.logos[v] as LogoValue] : []))
  if (!present.length && !row.brand_color && !row.welcome.length) return undefined
  const keys = await assetKeys(
    db,
    present.flatMap((l) => [l.assetId, l.topbar.assetId, l.screensaver.assetId]),
  )
  const file = async (id: string, fallback: string) => {
    const k = keys.get(id)
    if (!k) return null
    return (await load(k.key, extOf(k.type, fallback), 'image')).path
  }
  const logos = {} as PackageBrand['logos']
  for (const v of VARIANTS) {
    const l = row.logos[v]
    logos[v] = null
    if (!l) continue
    const [orig, topbar, saver] = [
      await file(l.assetId, 'png'),
      await file(l.topbar.assetId, 'png'),
      await file(l.screensaver.assetId, 'png'),
    ]
    if (!orig || !topbar || !saver) continue
    const logo: PackageLogo = {
      file: orig,
      width: l.width,
      height: l.height,
      topbarFile: topbar,
      screensaverFile: saver,
    }
    logos[v] = logo
  }
  return { logos, brandColor: row.brand_color, welcome: row.welcome }
}

/** 定制里引用的全部媒体 ID（common 与各设备位的待机播放） */
export function standbyMediaIds(configs: ReadonlyArray<PackageTerminalConfig | null | undefined>) {
  const ids = new Set<string>()
  for (const c of configs)
    for (const list of [
      c?.standby?.items ?? [],
      ...(c?.standby?.periods ?? []).map((p) => p.items),
    ])
      for (const i of list) if (i.mediaId) ids.add(i.mediaId)
  return [...ids]
}

/**
 * 给 terminal.standby 里的媒体项补包内文件。返回新的定制对象（不改入参）；没有 standby 时原样返回。
 * 媒体已删除、compact 档的视频：file 为 null，终端跳过这一项。
 */
export function makeStandbyFiller(
  db: Queryable,
  projectId: string,
  load: BlobLoader,
  tier: PackageMediaTier,
) {
  const cache = new Map<string, { file: string | null; posterFile: string | null }>()
  const resolveMedia = async (mediaId: string) => {
    const hit = cache.get(mediaId)
    if (hit) return hit
    const m = (
      await db.query<{
        kind: string
        variants: Array<{ format: string; width: number; assetId: string }>
        storage_key: string
        content_type: string
        poster_key: string | null
      }>(
        `select m.kind, m.variants, a.storage_key, a.content_type, pa.storage_key as poster_key
           from media_assets m
           join assets a on a.id = m.asset_id
           left join assets pa on pa.id = m.poster_asset_id
          where m.id = $1 and m.project_id = $2 and m.deleted_at is null`,
        [mediaId, projectId],
      )
    ).rows[0]
    let out: { file: string | null; posterFile: string | null } = { file: null, posterFile: null }
    if (m?.kind === 'image') {
      const limit = tier === 'compact' ? 1920 : 3840
      const webp = (m.variants ?? [])
        .filter((v) => v.format === 'webp')
        .sort((a, b) => b.width - a.width)
      const chosen = tier === 'full' ? undefined : webp.find((v) => v.width <= limit)
      const key = chosen ? (await assetKeys(db, [chosen.assetId])).get(chosen.assetId) : undefined
      const blob = key
        ? await load(key.key, 'webp', 'image')
        : await load(m.storage_key, extOf(m.content_type, 'jpg'), 'image')
      out = { file: blob.path, posterFile: null }
    } else if (m?.kind === 'video' && tier !== 'compact') {
      const video = await load(m.storage_key, extOf(m.content_type, 'mp4'), 'video')
      const poster = m.poster_key ? await load(m.poster_key, 'webp', 'image') : null
      out = { file: video.path, posterFile: poster?.path ?? null }
    }
    cache.set(mediaId, out)
    return out
  }
  const fillItems = async (items: PackageStandbyItem[]) => {
    const next: PackageStandbyItem[] = []
    for (const i of items) {
      if (!i.mediaId) {
        next.push(i)
        continue
      }
      next.push({ ...i, ...(await resolveMedia(i.mediaId)) })
    }
    return next
  }
  return async (config: PackageTerminalConfig): Promise<PackageTerminalConfig> => {
    if (!config.standby) return config
    const periods = []
    for (const p of config.standby.periods) periods.push({ ...p, items: await fillItems(p.items) })
    return {
      ...config,
      standby: { ...config.standby, items: await fillItems(config.standby.items), periods },
    }
  }
}
