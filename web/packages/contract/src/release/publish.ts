/**
 * 待发布清单（B4-3 第一步）：模块水位 + 人话摘要。
 *
 * 七个模块（勾选发布的粒度，见 B4-3）：
 * - content    内容与点位（点位、介绍、讲解音频、点位媒体、分类与图标）
 * - space      空间与路网（空间、底图、路网；设备位置与朝向不算）
 * - appearance 终端外观（主题、布局、字体、欢迎语…，按项目 / 类型 / 组 / 单台分层）
 * - standby    待机与屏保
 * - brand      品牌（Logo、品牌色、欢迎语）
 * - notice     公告
 * - phrase     常用语
 *
 * 水位（module_marks）= 每个模块相关表 max(greatest(updated_at, deleted_at)) + 有效行数 + 终端定制草稿 dirty 数。
 * 当前水位 ≠ 最近一次已完成发布的水位 = 有待发布改动；没有已完成发布的项目首次视为全部模块待发布。
 * 设置类（音量、亮度、开关机、设备位置 / 朝向）立即生效，不进清单。
 */

import { z } from 'zod'
import { base } from '../api/base.js'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'

export const PUBLISH_MODULES = [
  'content',
  'space',
  'appearance',
  'standby',
  'brand',
  'notice',
  'phrase',
] as const

export type PublishModule = (typeof PUBLISH_MODULES)[number]

export const publishModuleSchema = z
  .enum(PUBLISH_MODULES)
  .meta({ id: 'PublishModule', title: '发布模块' })

/** 模块的中文名（界面与人话摘要都用它，后端一处维护） */
export const PUBLISH_MODULE_TITLES: Record<PublishModule, string> = {
  content: '内容与点位',
  space: '空间与路网',
  appearance: '终端外观',
  standby: '待机与屏保',
  brand: '品牌',
  notice: '公告',
  phrase: '常用语',
}

export const publishStatusSchema = z
  .enum(['queued', 'building', 'rolling_out', 'done', 'failed', 'cancelled', 'rolled_back'])
  .meta({
    id: 'PublishStatus',
    title: '发布状态',
    description: '排队 / 生成中 / 下发中 / 已完成 / 失败 / 已取消 / 已撤回',
  })

/**
 * 一个模块的水位：最近改动时间、有效行数、以及终端定制草稿里有几处未发布。
 * 三者任一不同即视为「这个模块自上次发布后改过」。
 */
export const publishModuleMarkSchema = z
  .object({
    at: timestampSchema
      .nullable()
      .meta({ description: '相关表 max(greatest(updated_at, deleted_at))；没有任何行时为 null' }),
    rows: z.int().min(0).meta({ description: '有效行数（未删除）' }),
    dirty: z.int().min(0).meta({ description: '终端定制草稿 dirty 的处数；不适用时为 0' }),
  })
  .meta({ id: 'PublishModuleMark', title: '模块水位' })

export const publishModuleMarksSchema = z
  .object({
    content: publishModuleMarkSchema,
    space: publishModuleMarkSchema,
    appearance: publishModuleMarkSchema,
    standby: publishModuleMarkSchema,
    brand: publishModuleMarkSchema,
    notice: publishModuleMarkSchema,
    phrase: publishModuleMarkSchema,
  })
  .meta({ id: 'PublishModuleMarks', title: '七个模块的水位' })

export type PublishModuleMark = z.infer<typeof publishModuleMarkSchema>
export type PublishModuleMarks = z.infer<typeof publishModuleMarksSchema>

/** 清单里的一条改动（来自审计记录），label 是人话里的对象名 */
export const publishPendingItemSchema = z
  .object({
    label: z.string().meta({ description: '对象名，如点位名、空间名、公告标题' }),
    action: z.string().meta({ description: '审计动作，如 poi.updated' }),
    at: timestampSchema,
    actor: z.string().nullable().meta({ description: '操作人显示名；系统或已删账号为 null' }),
  })
  .meta({ id: 'PublishPendingItem', title: '待发布改动条目' })

export const publishPendingDevicesSchema = z
  .object({
    total: z.int().min(0).meta({ description: '这次发布会影响几台设备' }),
    online: z.int().min(0).meta({ description: '其中当前在线的几台' }),
  })
  .meta({ id: 'PublishPendingDevices', title: '影响设备数' })

/** 按模块分组的一组待发布改动 */
export const publishPendingGroupSchema = z
  .object({
    module: publishModuleSchema,
    title: z.string().meta({ description: '模块中文名，如「内容与点位」' }),
    pending: z.boolean(),
    summary: z
      .string()
      .meta({ description: '人话摘要，如「改了 2 个点位：毛泽东同志故居、滴水洞」' }),
    changedAt: timestampSchema.nullable(),
    changedBy: z.string().nullable().meta({ description: '最近一次改动的人' }),
    devices: publishPendingDevicesSchema,
    items: z.array(publishPendingItemSchema).meta({ description: '按时间从旧到新，最多 20 条' }),
  })
  .meta({ id: 'PublishPendingGroup', title: '待发布改动（一组）' })

export const publishPendingSchema = z
  .object({
    projectId: idSchema,
    hasBaseline: z
      .boolean()
      .meta({ description: '是否已有一次完成的发布；false 时七个模块都算待发布' }),
    baselineAt: timestampSchema.nullable().meta({ description: '上一次完成发布的时间' }),
    groups: z.array(publishPendingGroupSchema).meta({ description: '七个模块，顺序固定' }),
    totals: z
      .object({
        modules: z.int().min(0).meta({ description: '有待发布改动的模块数' }),
        items: z.int().min(0).meta({ description: '待发布改动条数' }),
        devices: publishPendingDevicesSchema,
      })
      .meta({ description: '待发布合计' }),
  })
  .meta({ id: 'PublishPending', title: '待发布清单' })

export type PublishPending = z.infer<typeof publishPendingSchema>
export type PublishPendingGroup = z.infer<typeof publishPendingGroupSchema>
export type PublishPendingItem = z.infer<typeof publishPendingItemSchema>

export const publish = {
  pending: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/publish/pending`,
      summary: '待发布清单（按模块分组）',
      description:
        '由模块水位判定：当前水位与最近一次已完成发布的水位不同即有待发布改动。' +
        '每组带人话摘要、最近一次改动的操作人与时间、影响几台设备。没有完成过发布的项目七个模块全部待发布。',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(publishPendingSchema),
}
