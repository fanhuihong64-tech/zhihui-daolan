/**
 * 终端个性化定制（M3，终端体验设计 §12）：
 * - 五层覆盖 `平台默认 → 平台模板 → 项目 → 设备组 → 单台`，每层一份定制方案（草稿 + 已发布 + 版本历史）；
 * - 发布 = 草稿定稿成新版本，并（默认）生成一个新的内容包版本、生成好后自动下发到这一层的作用对象：
 *   定制变更随内容包清单 `terminal` 块与设备层 `devices/<设备位>.json` 的 `terminal` 下发（内容包格式 §3、§5）。
 */
import { z } from 'zod'
import { base } from '../api/base.js'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import { releaseSchema } from '../release/index.js'
import { customizePatchSchema } from './fields.js'

export * from './fields.js'
export * from './merge.js'

export const customizeScopeKindSchema = z
  .enum(['project', 'group', 'device'])
  .meta({ id: 'CustomizeScopeKind', title: '定制作用层级：项目 / 设备组 / 单台' })

export const customizeTemplateIdSchema = z
  .enum(['map-dark', 'day-light', 'large-access', 'list-park'])
  .meta({ id: 'CustomizeTemplateId', title: '平台内置模板' })

export const customizationSchemeSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    scopeKind: customizeScopeKindSchema,
    /** 设备组 ID / 设备 ID；项目层为 null */
    scopeId: idSchema.nullable(),
    /** 作用对象的名字（项目名 / 设备组名 / 设备名） */
    scopeLabel: z.string(),
    /** 草稿：选用的模板（只有项目层能选）与覆盖 */
    templateId: customizeTemplateIdSchema.nullable(),
    draft: customizePatchSchema,
    /** 已发布：模板与覆盖；从没发布过为 null */
    publishedTemplateId: customizeTemplateIdSchema.nullable(),
    published: customizePatchSchema.nullable(),
    /** 已发布版本号（0 = 从没发布过） */
    publishedVersion: z.int().nonnegative(),
    publishedAt: timestampSchema.nullable(),
    publishedBy: z.string().nullable(),
    /** 草稿与已发布不同 */
    dirty: z.boolean(),
    /** 最近一次发布时生成的内容包版本 */
    lastReleaseId: idSchema.nullable(),
    updatedAt: timestampSchema,
    updatedBy: z.string().nullable(),
    /** 乐观锁版本（每次保存 +1） */
    version: z.int().nonnegative(),
  })
  .meta({ id: 'CustomizationScheme', title: '终端定制方案（一层）' })

export const customizeTemplateSchema = z
  .object({
    id: customizeTemplateIdSchema,
    name: z.string(),
    description: z.string(),
    patch: customizePatchSchema,
  })
  .meta({ id: 'CustomizeTemplate', title: '平台内置模板' })

export const customizeOverviewSchema = z
  .object({
    projectId: idSchema,
    projectName: z.string(),
    /** 项目已启用的语种与默认语种（可选语言只能从这里选） */
    languages: z.array(z.string()),
    defaultLanguage: z.string(),
    platform: customizePatchSchema,
    templates: z.array(customizeTemplateSchema),
    schemes: z.array(customizationSchemeSchema),
    groups: z.array(z.object({ id: idSchema, name: z.string(), deviceIds: z.array(idSchema) })),
    devices: z.array(
      z.object({
        id: idSchema,
        name: z.string(),
        slotName: z.string().nullable(),
        /** 设备位上填的屏幕尺寸（英寸），预览按它缩放；没填为 null */
        diagonalInches: z.number().nullable(),
        orientation: z.enum(['portrait', 'landscape', 'auto']).nullable(),
      }),
    ),
  })
  .meta({ id: 'CustomizeOverview', title: '项目的终端定制总览' })

export const customizeVersionSchema = z
  .object({
    version: z.int().positive(),
    templateId: customizeTemplateIdSchema.nullable(),
    patch: customizePatchSchema,
    notes: z.string(),
    releaseId: idSchema.nullable(),
    releaseSeq: z.int().nullable(),
    createdAt: timestampSchema,
    createdBy: z.string().nullable(),
  })
  .meta({ id: 'CustomizeVersion', title: '定制方案的一个已发布版本' })

export const customizePublishResultSchema = z
  .object({
    scheme: customizationSchemeSchema,
    /** 随这次发布生成的内容包版本（生成好后自动下发到这一层的作用对象）；没生成时为 null */
    release: releaseSchema.nullable(),
    /** 定制已发布但内容包没生成的原因（发布前检查没过、正在生成别的版本、未配置签名密钥） */
    problem: z.object({ code: z.string(), message: z.string() }).nullable(),
  })
  .meta({ id: 'CustomizePublishResult', title: '发布定制的结果' })

export type CustomizeScopeKind = z.infer<typeof customizeScopeKindSchema>
export type CustomizeTemplateId = z.infer<typeof customizeTemplateIdSchema>
export type CustomizationScheme = z.infer<typeof customizationSchemeSchema>
export type CustomizeOverview = z.infer<typeof customizeOverviewSchema>
export type CustomizeVersion = z.infer<typeof customizeVersionSchema>
export type CustomizePublishResult = z.infer<typeof customizePublishResultSchema>

const idInput = z.object({ id: idSchema })

export const customize = {
  overview: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/customizations`,
      summary: '项目的终端定制总览',
      description:
        '平台默认、内置模板、项目 / 设备组 / 单台各层方案（草稿与已发布），以及可选的作用对象。',
      tags: ['customize'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(customizeOverviewSchema),

  save: base
    .meta({ permission: 'release.customize.edit', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/customizations`,
      summary: '保存一层的定制草稿',
      description:
        '整份替换这一层的草稿（只写这一层要覆盖的项，其余继承上层）。逐项校验：品牌色白字对比度不到 4.5:1 时拒收并给替代色；未登记的项（如「您在这里」的颜色）拒收。',
      tags: ['customize'],
    })
    .errors(
      errorsFor(
        'PROJECT_NOT_FOUND',
        'DEVICE_GROUP_NOT_FOUND',
        'DEVICE_NOT_FOUND',
        'CUSTOMIZE_INVALID',
        'VERSION_CONFLICT',
      ),
    )
    .input(
      z.object({
        projectId: idSchema,
        scopeKind: customizeScopeKindSchema,
        scopeId: idSchema.nullable().optional(),
        templateId: customizeTemplateIdSchema.nullable().optional(),
        /** CustomizePatch：键是叶子路径；服务端逐项校验并给出能看懂的原因 */
        patch: z.record(z.string(), z.unknown()),
        /** 编辑开始时的方案版本；和库里不同时返回 VERSION_CONFLICT */
        expectedVersion: z.int().nonnegative().optional(),
      }),
    )
    .output(customizationSchemeSchema),

  discard: base
    .meta({ permission: 'release.customize.edit', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/customizations/{id}/discard`,
      summary: '放弃草稿（回到已发布）',
      tags: ['customize'],
    })
    .errors(errorsFor('CUSTOMIZE_NOT_FOUND'))
    .input(idInput)
    .output(customizationSchemeSchema),

  publish: base
    .meta({ permission: 'release.version.publish', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/customizations/{id}/publish`,
      summary: '发布定制',
      description:
        '草稿定稿成新版本。deploy 为真（默认）时同时生成一个新的内容包版本，生成好后自动下发到这一层的作用对象（项目 = 全部设备、设备组、单台）。',
      tags: ['customize'],
    })
    .errors(errorsFor('CUSTOMIZE_NOT_FOUND', 'CUSTOMIZE_INVALID'))
    .input(
      z.object({
        id: idSchema,
        notes: z.string().trim().max(200).default(''),
        deploy: z.boolean().default(true),
      }),
    )
    .output(customizePublishResultSchema),

  versions: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/customizations/{id}/versions`,
      summary: '定制方案的发布历史（新的在前）',
      tags: ['customize'],
    })
    .errors(errorsFor('CUSTOMIZE_NOT_FOUND'))
    .input(idInput)
    .output(
      z
        .object({ items: z.array(customizeVersionSchema) })
        .meta({ id: 'CustomizeVersionList', title: '定制方案的发布历史' }),
    ),
}
