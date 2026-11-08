import type { PoiIconKey, ProjectPoiIcon } from '@zhijing/contract'
import { POI_ICON_MAX_BYTES } from '@zhijing/contract'
import {
  and,
  type Database,
  eq,
  isNull,
  type ProjectPoiIconRow,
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

  async upload(actor: SpaceActor, input: { projectId: string; iconKey: PoiIconKey; file: File }) {
    await this.#spaces.project(actor, input.projectId)
    const raw = new Uint8Array(await input.file.arrayBuffer())
    if (!raw.byteLength) throw invalid('文件是空的')
    if (raw.byteLength > POI_ICON_MAX_BYTES) throw invalid('文件超过 512 KB')
    const name = (input.file.name || input.iconKey).slice(0, 200)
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
      name,
    )
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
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
      const [inserted] = await tx
        .insert(projectPoiIcons)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          iconKey: input.iconKey,
          assetId: stored.id,
          format,
          fileName: name,
          updatedBy: actor.userId,
        })
        .returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'poi.icon.uploaded',
        targetType: 'project',
        targetId: input.projectId,
        targetLabel: `${input.iconKey} ← ${name}`.slice(0, 100),
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return inserted as ProjectPoiIconRow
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
