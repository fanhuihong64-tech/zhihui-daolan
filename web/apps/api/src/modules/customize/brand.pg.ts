import {
  BRAND_LOGO_VARIANTS,
  BRAND_SCREENSAVER_SIZE,
  BRAND_TOPBAR_HEIGHT,
  type BrandLogo,
  type BrandLogoVariant,
  checkBrandColor,
  type ProjectBrand,
} from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  and,
  assets,
  type Database,
  eq,
  isNull,
  mediaAssets,
  type ProjectBrandRow,
  projectBrands,
  projects,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import sharp, { type Sharp } from 'sharp'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { storeAsset } from '../content/store.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import type { CustomizeActor } from './service.pg.js'

type StoredLogo = BrandLogo & { colors?: string[] }
type Logos = Partial<Record<BrandLogoVariant, StoredLogo | null>>

const VARIANT_LABEL: Record<BrandLogoVariant, string> = {
  horizontalLight: '横版 Logo · 浅底',
  horizontalDark: '横版 Logo · 深底',
  squareLight: '方版 Logo · 浅底',
  squareDark: '方版 Logo · 深底',
}
export const brandVariantLabel = (v: BrandLogoVariant) => VARIANT_LABEL[v]

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()

/**
 * 从 Logo 里取推荐色：缩到 48 px，跳过透明、近白、近黑像素，按 4 位量化统计，取占比最多且彼此差得开的最多 6 个。
 * 纯函数（给定像素），便于单测。
 */
export function paletteOf(pixels: Uint8Array, channels: number): string[] {
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>()
  for (let i = 0; i + channels - 1 < pixels.length; i += channels) {
    const r = pixels[i] as number
    const g = pixels[i + 1] as number
    const b = pixels[i + 2] as number
    const a = channels === 4 ? (pixels[i + 3] as number) : 255
    if (a < 128) continue
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (min > 235 || max < 24) continue
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const c = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    c.n++
    c.r += r
    c.g += g
    c.b += b
    counts.set(key, c)
  }
  const picked: Array<[number, number, number]> = []
  for (const c of [...counts.values()].sort((a, b) => b.n - a.n)) {
    const rgb: [number, number, number] = [
      Math.round(c.r / c.n),
      Math.round(c.g / c.n),
      Math.round(c.b / c.n),
    ]
    if (picked.some((p) => Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) < 48)) continue
    picked.push(rgb)
    if (picked.length >= 6) break
  }
  return picked.map(([r, g, b]) => hex(r, g, b))
}

/** 项目品牌（0018）：Logo 四种与派生尺寸、品牌色、欢迎语。 */
export class BrandService {
  readonly #db: Database
  readonly #storage: ObjectStorage | undefined
  readonly #now: () => Date

  constructor(options: { db: Database; storage?: ObjectStorage | undefined; now?: () => Date }) {
    this.#db = options.db
    this.#storage = options.storage
    this.#now = options.now ?? (() => new Date())
  }

  async #project(tx: Transaction, actor: CustomizeActor, projectId: string) {
    const [row] = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return row
  }

  #toBrand(projectId: string, row: ProjectBrandRow | undefined): ProjectBrand {
    const logos = (row?.logos ?? {}) as Logos
    const out = {} as ProjectBrand['logos']
    const colors: string[] = []
    for (const v of BRAND_LOGO_VARIANTS) {
      const l = logos[v]
      if (!l) {
        out[v] = null
        continue
      }
      const { colors: c, ...logo } = l
      out[v] = logo
      for (const x of c ?? []) if (!colors.includes(x)) colors.push(x)
    }
    return {
      projectId,
      logos: out,
      brandColor: row?.brandColor ?? null,
      welcome: (row?.welcome ?? []) as ProjectBrand['welcome'],
      logoColors: colors.slice(0, 8),
      version: row?.version ?? 0,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    }
  }

  async #row(tx: Transaction, projectId: string) {
    const [row] = await tx
      .select()
      .from(projectBrands)
      .where(eq(projectBrands.projectId, projectId))
    return row
  }

  async get(actor: CustomizeActor, projectId: string): Promise<ProjectBrand> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, projectId)
      return this.#toBrand(project.id, await this.#row(tx, project.id))
    })
  }

  async #upsert(
    tx: Transaction,
    actor: CustomizeActor,
    projectId: string,
    existing: ProjectBrandRow | undefined,
    set: Partial<Pick<ProjectBrandRow, 'logos' | 'brandColor' | 'welcome'>>,
  ) {
    const now = this.#now()
    if (existing) {
      const [row] = await tx
        .update(projectBrands)
        .set({ ...set, version: existing.version + 1, updatedBy: actor.userId, updatedAt: now })
        .where(eq(projectBrands.id, existing.id))
        .returning()
      return row as ProjectBrandRow
    }
    const [row] = await tx
      .insert(projectBrands)
      .values({
        id: uuidv7(now.getTime()),
        tenantId: actor.tenantId,
        projectId,
        version: 1,
        updatedBy: actor.userId,
        createdAt: now,
        updatedAt: now,
        ...set,
      })
      .returning()
    return row as ProjectBrandRow
  }

  async save(
    actor: CustomizeActor,
    input: {
      projectId: string
      brandColor: string | null
      welcome: ProjectBrand['welcome']
      expectedVersion?: number | undefined
    },
  ): Promise<ProjectBrand> {
    const color = input.brandColor?.toUpperCase() ?? null
    const problem = color ? checkBrandColor(color) : null
    if (problem)
      throw contractError('CUSTOMIZE_INVALID', {
        issues: [
          {
            field: 'brandColor',
            message: `品牌色：${problem.message}`,
            suggestion: problem.suggestion,
          },
        ],
      })
    const langs = input.welcome.map((w) => w.lang)
    if (new Set(langs).size !== langs.length)
      throw contractError('CUSTOMIZE_INVALID', {
        issues: [{ field: 'welcome', message: '欢迎语每种语言只写一条' }],
      })
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const existing = await this.#row(tx, project.id)
      if (input.expectedVersion !== undefined && (existing?.version ?? 0) !== input.expectedVersion)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: existing?.version ?? 0,
          updatedAt: (existing?.updatedAt ?? this.#now()).toISOString(),
          updatedBy: existing?.updatedBy ?? null,
        })
      const row = await this.#upsert(tx, actor, project.id, existing, {
        brandColor: color,
        welcome: input.welcome,
      })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.customize.saved',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} · 项目品牌`,
        ...(existing
          ? { before: { brandColor: existing.brandColor, welcome: existing.welcome } }
          : {}),
        after: { brandColor: color, welcome: input.welcome },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#toBrand(project.id, row)
    })
  }

  /** 读原图 → 生成顶栏（高 96）与屏保角标（长边 640）PNG，并取推荐色 */
  async #derive(tenantId: string, storageKey: string, title: string) {
    if (!this.#storage) throw contractError('SERVICE_UNAVAILABLE')
    const object = await this.#storage.get(storageKey)
    if (!object) throw contractError('MEDIA_INVALID', { detail: '原图文件不见了，重新上传一次' })
    const source = Buffer.from(object.body)
    const store = async (pipeline: Sharp, name: string) => {
      const { data, info } = await pipeline.png({ compressionLevel: 9 }).toBuffer({
        resolveWithObject: true,
      })
      const stored = await storeAsset(
        this.#db,
        this.#storage as ObjectStorage,
        tenantId,
        data,
        'image/png',
        '.png',
        name,
      )
      return { assetId: stored.id, width: info.width, height: info.height }
    }
    try {
      const topbar = await store(
        sharp(source).rotate().resize({ height: BRAND_TOPBAR_HEIGHT, withoutEnlargement: false }),
        `${title}-topbar.png`,
      )
      const screensaver = await store(
        sharp(source).rotate().resize({
          width: BRAND_SCREENSAVER_SIZE,
          height: BRAND_SCREENSAVER_SIZE,
          fit: 'inside',
          withoutEnlargement: true,
        }),
        `${title}-screensaver.png`,
      )
      const { data, info } = await sharp(source)
        .resize(48, 48, { fit: 'inside' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      return { topbar, screensaver, colors: paletteOf(data, info.channels) }
    } catch (error) {
      throw contractError('MEDIA_INVALID', {
        detail: error instanceof Error ? error.message.slice(0, 200) : '图片读不出来',
      })
    }
  }

  async setLogo(
    actor: CustomizeActor,
    input: { projectId: string; variant: BrandLogoVariant; mediaId: string | null },
  ): Promise<ProjectBrand> {
    const media = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      if (!input.mediaId) return { project, media: null }
      const [m] = await tx
        .select({
          id: mediaAssets.id,
          kind: mediaAssets.kind,
          title: mediaAssets.title,
          assetId: mediaAssets.assetId,
          width: mediaAssets.width,
          height: mediaAssets.height,
          storageKey: assets.storageKey,
        })
        .from(mediaAssets)
        .innerJoin(assets, eq(assets.id, mediaAssets.assetId))
        .where(
          and(
            eq(mediaAssets.id, input.mediaId),
            eq(mediaAssets.projectId, project.id),
            isNull(mediaAssets.deletedAt),
          ),
        )
      if (!m) throw contractError('MEDIA_NOT_FOUND')
      if (m.kind !== 'image')
        throw contractError('MEDIA_INVALID', { detail: 'Logo 要用图片（最好是透明底 PNG）' })
      return { project, media: m }
    })
    const derived = media.media
      ? await this.#derive(actor.tenantId, media.media.storageKey, media.media.title)
      : null
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const existing = await this.#row(tx, media.project.id)
      const logos = { ...((existing?.logos ?? {}) as Logos) }
      const m = media.media
      logos[input.variant] =
        m && derived
          ? {
              mediaId: m.id,
              title: m.title,
              assetId: m.assetId,
              width: m.width ?? derived.screensaver.width,
              height: m.height ?? derived.screensaver.height,
              topbar: derived.topbar,
              screensaver: derived.screensaver,
              colors: derived.colors,
            }
          : null
      const row = await this.#upsert(tx, actor, media.project.id, existing, { logos })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.customize.saved',
        targetType: 'project',
        targetId: media.project.id,
        targetLabel: `${media.project.name} · ${VARIANT_LABEL[input.variant]}`,
        after: { variant: input.variant, mediaId: input.mediaId },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#toBrand(media.project.id, row)
    })
  }
}
