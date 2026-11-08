import { z } from 'zod'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { deviceScreenSchema } from '../device/index.js'
import { deviceOrientationSchema } from '../entities/device.js'
import { errorsFor } from '../errors/index.js'
import {
  packageDeviceSchema,
  packageManifestSchema,
  packagePoiIconSchema,
  packagePoiSchema,
  packageRoutesSchema,
  packageSpacesSchema,
} from '../package/index.js'
import { base } from './base.js'

/**
 * 终端网页预览（docs/终端体验设计.md「网页预览」）：后台在浏览器里按某个设备位的屏幕规格渲染终端界面。
 * 读的是与安卓终端同一份内容包（清单 + 空间 + 点位 + 路网 + 这个设备位的设备层，含合并好的终端定制）：
 * - published：项目最新一个已生成的发布版本（与终端收到的完全一样）；
 * - draft：按库里当前的点位、路网、定制草稿现场收集一份（不签发、不落库、不下发）。
 * 包里的文件（底图 PMTiles、讲解音频、图片）经 filesBase 读取：限时签名、单段 Range，不经 oRPC。
 */

export const devicePreviewSourceSchema = z
  .enum(['published', 'draft'])
  .meta({ description: 'published 当前已发布内容；draft 草稿（还没发布的改动）' })

export const devicePreviewSlotSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    name: z.string(),
    orientation: deviceOrientationSchema,
    heading: z.number().nullable(),
    screen: deviceScreenSchema.nullable(),
    deviceTypeName: z.string(),
  })
  .meta({ id: 'DevicePreviewSlot', title: '预览的设备位' })

export const devicePreviewContentSchema = z
  .object({
    manifest: packageManifestSchema,
    spaces: packageSpacesSchema,
    pois: z.array(packagePoiSchema),
    /** 项目自定义点位图标（内容包 pois.json 的 icons；没有时缺省）：预览按 file 原件的轮廓着色 */
    icons: z.array(packagePoiIconSchema).optional(),
    routes: packageRoutesSchema.nullable(),
    /** 这个设备位的设备层（「您在这里」、朝向、合并好的终端定制）；没有设备层时为 null */
    device: packageDeviceSchema.nullable(),
  })
  .meta({ id: 'DevicePreviewContent', title: '预览用的内容包（不含二进制文件）' })

export const devicePreviewSchema = z
  .object({
    source: devicePreviewSourceSchema,
    slot: devicePreviewSlotSchema,
    /** 内容身份：发布版本 ID，或草稿内容的摘要；轮询 revision 与它不同就重新读 */
    revision: z.string(),
    version: z.object({
      /** 给人看的版本名：「v12」或「草稿」 */
      label: z.string(),
      releaseSeq: z.int().nullable(),
      releaseId: idSchema.nullable(),
      builtAt: timestampSchema,
    }),
    /** 读包内文件的前缀（拼上 blobs/ 之后的文件名），限时签名 */
    filesBase: z.string(),
    filesExpireAt: timestampSchema,
    content: devicePreviewContentSchema.nullable(),
    /** content 为 null 时的原因 */
    empty: z
      .object({
        reason: z.enum(['no_release', 'no_basemap', 'build_failed']),
        detail: z.string(),
      })
      .nullable(),
  })
  .meta({ id: 'DevicePreview', title: '设备终端预览' })

export const devicePreviewRevisionSchema = z
  .object({ revision: z.string(), checkedAt: timestampSchema })
  .meta({ id: 'DevicePreviewRevision', title: '预览内容的当前身份' })

const input = z.object({ id: idSchema, source: devicePreviewSourceSchema.default('published') })

export const devicePreview = {
  get: base
    .meta({ permission: 'device.slot.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-slots/{id}/preview`,
      summary: '读取设备终端预览',
      description:
        '按设备位返回终端要显示的内容包（JSON 部分）与文件读取前缀。draft 现场收集库里的草稿，不签发、不下发。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND'))
    .input(input)
    .output(devicePreviewSchema),

  revision: base
    .meta({ permission: 'device.slot.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-slots/{id}/preview/revision`,
      summary: '预览内容的当前身份',
      description: '轻量：只算摘要不收集。预览页每秒多次轮询，与上次不同就重新读预览。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND'))
    .input(input)
    .output(devicePreviewRevisionSchema),
}

export type DevicePreviewSource = z.infer<typeof devicePreviewSourceSchema>
export type DevicePreview = z.infer<typeof devicePreviewSchema>
export type DevicePreviewContent = z.infer<typeof devicePreviewContentSchema>
export type DevicePreviewRevision = z.infer<typeof devicePreviewRevisionSchema>
