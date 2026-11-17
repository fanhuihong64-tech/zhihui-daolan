import type { I18nText, PoiIconKey, PoiType, PoiTypeName, ProjectPoiIcon } from '@zhijing/contract'
import { POI_ICON_MAX_BYTES } from '@zhijing/contract'
import {
  and,
  type Database,
  eq,
  isNull,
  type PoiTypeRow,
  type ProjectPoiIconRow,
  pois,
  poiTypes,
  projectPoiIcons,
  sql,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import sharp from 'sharp'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { AssetRepository } from '../content/repository.js'
import { storeAsset } from '../content/store.js'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'

const invalid = (detail: string) => contractError('POI_ICON_INVALID', { detail })

/**
 * SVG 清理：去掉 XML 声明、注释、metadata、title / desc；含脚本、事件属性、外链、DOCTYPE / 实体的整份拒收
 * （图标会在后台页面里内联显示，必须是纯图形）。
 */
export function sanitizeSvg(text: string): string {
  const src = text.replace(/^\uFEFF/, '')
  if (!/<svg[\s>]/i.test(src)) throw invalid('不是 SVG 文件')
  if (/<!DOCTYPE|<!ENTITY/i.test(src)) throw invalid('SVG 里有 DOCTYPE / 实体声明')
  if (/<script|<foreignObject|<iframe|<embed|<object/i.test(src))
    throw invalid('SVG 里有脚本或嵌入内容')
  if (/\son[a-z]+\s*=/i.test(src)) throw invalid('SVG 里有事件属性')
  if (/javascript:/i.test(src)) throw invalid('SVG 里有脚本链接')
  if (/(?:xlink:)?href\s*=\s*["'](?!#)/i.test(src)) throw invalid('SVG 引用了外部文件')
  if (/url\(\s*["']?(?!#)/i.test(src)) throw invalid('SVG 样式引用了外部文件')
  const cleaned = src
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(metadata|title|desc)[\s\S]*?<\/\1>/gi, '')
    .replace(/<sodipodi:[^>]*\/>|<inkscape:[^>]*\/>/gi, '')
    .trim()
  return cleaned
}

/** PNG：签名 + IHDR 宽高（48–2048） */
export function checkPng(bytes: Uint8Array) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.byteLength < 33 || sig.some((b, i) => bytes[i] !== b)) throw invalid('不是 PNG 文件')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (width < 48 || height < 48) throw invalid(`PNG 只有 ${width}×${height}，至少要 48×48`)
  if (width > 2048 || height > 2048) throw invalid(`PNG 有 ${width}×${height}，最大 2048×2048`)
  return { width, height }
}

/** 类型自定义图标的统一边长（PNG 归一后的画布尺寸） */
export const POI_TYPE_ICON_SIZE = 128

/**
 * 类型图标 PNG 单色化 + 尺寸归一（R24）：等比缩放居中到 128×128 透明画布，
 * 再逐像素把 RGB 改成纯黑、只保留原透明度 —— 存下来的只有一种颜色（黑）+ 透明，
 * 显示时按剪影着任何墨色都不会跳出墨白风格。输入先过 checkPng 的尺寸门（48–2048）。
 */
export async function normalizeTypeIconPng(bytes: Uint8Array): Promise<Uint8Array> {
  const { data, info } = await sharp(Buffer.from(bytes), { limitInputPixels: 4096 * 4096 })
    .resize(POI_TYPE_ICON_SIZE, POI_TYPE_ICON_SIZE, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const pixels = new Uint8Array(data)
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] !== 0) {
      pixels[i] = 0
      pixels[i + 1] = 0
      pixels[i + 2] = 0
    }
  }
  return sharp(pixels, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer()
}

/**
 * 类型图标 SVG 单色化（R24）：先走与图标位图标同一套清理（sanitizeSvg，拒脚本/事件/外链），
 * 再把 fill / stroke 属性的颜色统一改成 currentColor（none 保留，着色交给显示处）；
 * style 属性里的 fill: / stroke: 颜色同样改写；根 <svg> 没有 fill 时补 fill="currentColor"。
 */
export function monochromeSvg(text: string): string {
  let out = sanitizeSvg(text)
  out = out
    .replace(
      /\b(fill|stroke)\s*=\s*(["'])(?!none\b|currentColor\b)[^"']*\2/gi,
      '$1=$2currentColor$2',
    )
    .replace(
      /\b(fill|stroke)\s*:\s*(?!none\b|currentColor\b)[^;}"']+/gi,
      (_m, prop: string) => `${prop}:currentColor`,
    )
  if (!/<svg\b[^>]*\bfill\s*=/i.test(out)) out = out.replace(/<svg\b/i, '<svg fill="currentColor"')
  return out
}

/**
 * 打包用：SVG / PNG 图标转终端位图（PNG，长边 128，透明底、等比居中）。终端把它当单色剪影着墨白色，
 * 所以只要形状，颜色不重要。SVG 已在上传时清理过，这里不再联网取任何资源。
 */
export async function rasterizePoiIcon(
  bytes: Uint8Array,
  format: 'svg' | 'png' = 'svg',
): Promise<Uint8Array> {
  return sharp(Buffer.from(bytes), {
    ...(format === 'svg' ? { density: 384 } : {}),
    limitInputPixels: 4096 * 4096,
  })
    .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
}

/** 项目自定义点位图标（迁移 0016）：每个图标位一张，替换即覆盖，删除回到内置图标 */
export class PoiIconLibrary {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #assets: AssetRepository
  readonly #spaces: SpaceEditor

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    assets: AssetRepository
    spaces: SpaceEditor
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#assets = deps.assets
    this.#spaces = deps.spaces
  }

  async #toItems(tenantId: string, rows: ProjectPoiIconRow[]): Promise<ProjectPoiIcon[]> {
    const refs = await this.#assets.describe(
      tenantId,
      rows.map((r) => r.assetId),
    )
    return rows.flatMap((r) => {
      const asset = refs.get(r.assetId)
      return asset
        ? [
            {
              iconKey: r.iconKey as PoiIconKey,
              name: r.name || r.fileName,
              asset,
              format: r.format as 'svg' | 'png',
              fileName: r.fileName,
              updatedAt: r.updatedAt.toISOString(),
            },
          ]
        : []
    })
  }

  async list(actor: SpaceActor, projectId: string) {
    await this.#spaces.project(actor, projectId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(projectPoiIcons)
        .where(and(eq(projectPoiIcons.projectId, projectId), isNull(projectPoiIcons.deletedAt)))
        .orderBy(projectPoiIcons.iconKey),
    )
    return this.#toItems(actor.tenantId, rows)
  }

  /** 图标库的新键：ic_poi_custom_a、b……（终端键只允许小写字母与下划线，不塞数字） */
  async #nextKey(tx: Parameters<Parameters<Database['transaction']>[0]>[0], projectId: string) {
    const rows = await tx
      .select({ iconKey: projectPoiIcons.iconKey })
      .from(projectPoiIcons)
      .where(and(eq(projectPoiIcons.projectId, projectId), isNull(projectPoiIcons.deletedAt)))
    const used = new Set(rows.map((r) => r.iconKey))
    const letters = (n: number): string => {
      let s = ''
      let v = n
      do {
        s = String.fromCharCode(97 + (v % 26)) + s
        v = Math.floor(v / 26) - 1
      } while (v >= 0)
      return s
    }
    for (let i = 0; i < 5000; i += 1) {
      const key = `ic_poi_custom_${letters(i)}`
      if (!used.has(key)) return key as PoiIconKey
    }
    throw invalid('图标库满了')
  }

  async upload(
    actor: SpaceActor,
    input: {
      projectId: string
      file: File
      name?: string | undefined
      iconKey?: PoiIconKey | undefined
    },
  ) {
    await this.#spaces.project(actor, input.projectId)
    const raw = new Uint8Array(await input.file.arrayBuffer())
    if (!raw.byteLength) throw invalid('文件是空的')
    if (raw.byteLength > POI_ICON_MAX_BYTES) throw invalid('文件超过 512 KB')
    const fileName = (input.file.name || '图标').slice(0, 200)
    const name = (input.name ?? fileName.replace(/\.[a-z0-9]+$/i, '')).slice(0, 60)
    const isPng = raw[0] === 0x89 && raw[1] === 0x50
    let bytes: Uint8Array
    let format: 'svg' | 'png'
    if (isPng) {
      checkPng(raw)
      bytes = raw
      format = 'png'
    } else {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(raw)
      bytes = new TextEncoder().encode(sanitizeSvg(text))
      format = 'svg'
    }
    const stored = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      format === 'png' ? 'image/png' : 'image/svg+xml',
      `.${format}`,
      fileName,
    )
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const iconKey = input.iconKey ?? (await this.#nextKey(tx, input.projectId))
      if (input.iconKey) {
        // 替换库里已有的那一个：同一个键换文件，点位不用改
        await tx
          .update(projectPoiIcons)
          .set({ deletedAt: new Date(), version: sql`${projectPoiIcons.version} + 1` })
          .where(
            and(
              eq(projectPoiIcons.projectId, input.projectId),
              eq(projectPoiIcons.iconKey, input.iconKey),
              isNull(projectPoiIcons.deletedAt),
            ),
          )
      }
      const [inserted] = await tx
        .insert(projectPoiIcons)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          iconKey,
          name,
          assetId: stored.id,
          format,
          fileName,
          updatedBy: actor.userId,
        })
        .returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'poi.icon.uploaded',
        targetType: 'project',
        targetId: input.projectId,
        targetLabel: `${name}`.slice(0, 100),
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return inserted as ProjectPoiIconRow
    })
    return (await this.#toItems(actor.tenantId, [row]))[0] as ProjectPoiIcon
  }

  /**
   * 类型自定义图标上传（R24，契约 poi.uploadTypeIcon）：处理（PNG 单色+128 归一 / SVG 单色化）
   * 后沿用 storeAsset 存资源，再把资源挂到类型的 iconAssetId 上（iconKey 保留作回退），
   * 返回与 repository.toPoiType 同形状的完整类型。类型不存在按 POI_TYPE_NOT_FOUND；
   * 项目数据范围用 #spaces.project 校验（范围外按项目不存在，与图标位上传同口径）。
   */
  async uploadTypeIcon(actor: SpaceActor, input: { id: string; file: File }): Promise<PoiType> {
    const found = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(poiTypes)
        .where(
          and(
            eq(poiTypes.tenantId, actor.tenantId),
            eq(poiTypes.id, input.id),
            isNull(poiTypes.deletedAt),
          ),
        )
      return row as PoiTypeRow | undefined
    })
    if (!found) throw contractError('POI_TYPE_NOT_FOUND', { typeId: input.id })
    await this.#spaces.project(actor, found.projectId)
    const raw = new Uint8Array(await input.file.arrayBuffer())
    if (!raw.byteLength) throw invalid('文件是空的')
    if (raw.byteLength > POI_ICON_MAX_BYTES) throw invalid('文件超过 512 KB')
    const name = (input.file.name || found.id).slice(0, 200)
    const isPng = raw[0] === 0x89 && raw[1] === 0x50
    let bytes: Uint8Array
    let format: 'svg' | 'png'
    if (isPng) {
      checkPng(raw)
      bytes = await normalizeTypeIconPng(raw)
      format = 'png'
    } else {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(raw)
      bytes = new TextEncoder().encode(monochromeSvg(text))
      format = 'svg'
    }
    const stored = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      format === 'png' ? 'image/png' : 'image/svg+xml',
      `.${format}`,
      name,
    )
    const updated = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .update(poiTypes)
        .set({ iconAssetId: stored.id, version: sql`${poiTypes.version} + 1` })
        .where(and(eq(poiTypes.id, input.id), isNull(poiTypes.deletedAt)))
        .returning()
      if (!row) throw contractError('POI_TYPE_NOT_FOUND', { typeId: input.id })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'poi_type.updated',
        targetType: 'poi_type',
        targetId: input.id,
        targetLabel: (row.name as I18nText).zh,
        after: { iconAssetId: stored.id, iconFormat: format },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return row as PoiTypeRow
    })
    const [countRow] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(pois)
        .where(and(eq(pois.typeId, updated.id), isNull(pois.deletedAt))),
    )
    const assetsById = await this.#assets.describe(actor.tenantId, [stored.id])
    return {
      id: updated.id,
      tenantId: updated.tenantId,
      projectId: updated.projectId,
      name: updated.name as PoiTypeName,
      icon: assetsById.get(stored.id) ?? null,
      iconKey: (updated.iconKey as PoiType['iconKey']) ?? null,
      sort: updated.sort,
      poiCount: countRow?.n ?? 0,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
      version: updated.version,
    }
  }

  async rename(actor: SpaceActor, input: { projectId: string; iconKey: PoiIconKey; name: string }) {
    await this.#spaces.project(actor, input.projectId)
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [updated] = await tx
        .update(projectPoiIcons)
        .set({ name: input.name.trim(), version: sql`${projectPoiIcons.version} + 1` })
        .where(
          and(
            eq(projectPoiIcons.projectId, input.projectId),
            eq(projectPoiIcons.iconKey, input.iconKey),
            isNull(projectPoiIcons.deletedAt),
          ),
        )
        .returning()
      if (!updated) throw invalid('图标库里没有这个图标')
      return updated as ProjectPoiIconRow
    })
    return (await this.#toItems(actor.tenantId, [row]))[0] as ProjectPoiIcon
  }

  async remove(actor: SpaceActor, input: { projectId: string; iconKey: PoiIconKey }) {
    await this.#spaces.project(actor, input.projectId)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const removed = await tx
        .update(projectPoiIcons)
        .set({ deletedAt: new Date(), version: sql`${projectPoiIcons.version} + 1` })
        .where(
          and(
            eq(projectPoiIcons.projectId, input.projectId),
            eq(projectPoiIcons.iconKey, input.iconKey),
            isNull(projectPoiIcons.deletedAt),
          ),
        )
        .returning({ id: projectPoiIcons.id })
      if (removed.length)
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'poi.icon.removed',
          targetType: 'project',
          targetId: input.projectId,
          targetLabel: input.iconKey,
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
    })
    return { iconKey: input.iconKey }
  }
}
