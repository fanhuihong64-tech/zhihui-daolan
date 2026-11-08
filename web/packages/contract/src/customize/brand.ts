/**
 * 项目品牌（0018）：Logo 四种（横版 / 方版 × 浅底 / 深底）、品牌色、欢迎语。Logo 从素材库选（或上传进素材库再选），
 * 选定后自动生成终端顶栏（高 96 px）与屏保角标（长边 640 px）两种尺寸；随内容包清单 brand 下发。
 */
import { z } from 'zod'
import { base } from '../api/base.js'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'

export const BRAND_LOGO_VARIANTS = [
  'horizontalLight',
  'horizontalDark',
  'squareLight',
  'squareDark',
] as const
export type BrandLogoVariant = (typeof BRAND_LOGO_VARIANTS)[number]
export const brandLogoVariantSchema = z
  .enum(BRAND_LOGO_VARIANTS)
  .meta({ id: 'BrandLogoVariant', title: 'Logo 种类：横版 / 方版 × 浅底 / 深底' })

/** 终端顶栏 Logo 高度与屏保角标长边（像素） */
export const BRAND_TOPBAR_HEIGHT = 96
export const BRAND_SCREENSAVER_SIZE = 640

const sizedAsset = z.object({ assetId: idSchema, width: z.int(), height: z.int() })

export const brandLogoSchema = z
  .object({
    mediaId: idSchema,
    title: z.string(),
    /** 原图 */
    assetId: idSchema,
    width: z.int(),
    height: z.int(),
    /** 终端顶栏用（高 96 px） */
    topbar: sizedAsset,
    /** 屏保 / 待机角标用（长边 640 px） */
    screensaver: sizedAsset,
  })
  .meta({ id: 'BrandLogo', title: '一种 Logo 与自动生成的尺寸' })

export const brandWelcomeSchema = z
  .array(z.object({ lang: z.string().min(2).max(10), text: z.string().trim().min(1).max(60) }))
  .max(12)

export const projectBrandSchema = z
  .object({
    projectId: idSchema,
    logos: z.object({
      horizontalLight: brandLogoSchema.nullable(),
      horizontalDark: brandLogoSchema.nullable(),
      squareLight: brandLogoSchema.nullable(),
      squareDark: brandLogoSchema.nullable(),
    }),
    /** #RRGGBB；null = 没设（终端用朱砂） */
    brandColor: z.string().nullable(),
    welcome: brandWelcomeSchema,
    /** 从已传 Logo 里取出的推荐色（按占比从多到少，已去掉近白近黑） */
    logoColors: z.array(z.string()),
    version: z.int().nonnegative(),
    updatedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'ProjectBrand', title: '项目品牌' })

export type ProjectBrand = z.infer<typeof projectBrandSchema>
export type BrandLogo = z.infer<typeof brandLogoSchema>

export const brand = {
  get: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/brand`,
      summary: '项目品牌',
      tags: ['customize'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(projectBrandSchema),

  save: base
    .meta({ permission: 'release.customize.edit', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/projects/{projectId}/brand`,
      summary: '保存品牌色与欢迎语',
      description:
        '品牌色写 #RRGGBB（白字对它不到 4.5:1 时拒收并给替代色）；下次发布内容时随内容包下发。',
      tags: ['customize'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'CUSTOMIZE_INVALID', 'VERSION_CONFLICT'))
    .input(
      z.object({
        projectId: idSchema,
        brandColor: z
          .string()
          .regex(/^#[0-9A-Fa-f]{6}$/)
          .nullable(),
        welcome: brandWelcomeSchema,
        expectedVersion: z.int().nonnegative().optional(),
      }),
    )
    .output(projectBrandSchema),

  setLogo: base
    .meta({ permission: 'release.customize.edit', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/projects/{projectId}/brand/logos/{variant}`,
      summary: '设置一种 Logo',
      description:
        '从素材库选一张图片作这种 Logo（mediaId 为 null 时清掉）；自动生成终端顶栏（高 96 px）与屏保角标（长边 640 px）两种尺寸。',
      tags: ['customize'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'MEDIA_NOT_FOUND', 'MEDIA_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        variant: brandLogoVariantSchema,
        mediaId: idSchema.nullable(),
      }),
    )
    .output(projectBrandSchema),
}
