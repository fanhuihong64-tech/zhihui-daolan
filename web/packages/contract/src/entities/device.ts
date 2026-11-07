import { z } from 'zod'
import { auditFieldsSchema, idSchema, timestampSchema } from '../conventions/index.js'
import { geoPointSchema, pixelPointSchema } from './common.js'

/**
 * 在线状态由服务端按最后在线时间计算：DEVICE_ONLINE_WINDOW_SECONDS 内有心跳为 online，
 * 超过为 offline，从未上报为 never。终端心跳经设备网关写入（M1）。
 */
export const DEVICE_ONLINE_WINDOW_SECONDS = 300

export const deviceStatusSchema = z
  .enum(['online', 'offline', 'never'])
  .meta({ description: 'online 在线；offline 离线；never 从未上线' })

export type DeviceStatus = z.infer<typeof deviceStatusSchema>

/** 设备：装在现场的一台终端（导览屏、指路机、拍照机……）。 */
export const deviceSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema.nullable().meta({ description: '摆放在哪个空间' }),
    name: z.string().min(1).max(100).meta({ description: '设备名称' }),
    model: z.string().max(100).nullable().meta({ description: '型号' }),
    serialNumber: z.string().max(100).nullable().meta({ description: '硬件序列号' }),
    assetTag: z.string().max(100).nullable().meta({ description: '资产编号（贴在机身的标签）' }),
    position: z
      .object({ pixel: pixelPointSchema, floor: z.int() })
      .nullable()
      .meta({ description: '在所在空间底图上的位置' }),
    geo: geoPointSchema.nullable().meta({ description: '设备上报或登记的 WGS-84 位置' }),
    status: deviceStatusSchema,
    lastSeenAt: timestampSchema.nullable().meta({ description: '最后在线时间' }),
    softwareVersion: z.string().max(64).nullable().meta({ description: '终端软件版本' }),
    contentVersion: z.string().max(64).nullable().meta({ description: '当前运行的内容版本' }),
    ipAddress: z.string().max(64).nullable().meta({ description: '最后上报的 IP 地址' }),
    os: z.string().max(200).nullable().meta({ description: '操作系统与主板' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Device', title: '设备' })

export type Device = z.infer<typeof deviceSchema>

/** 按最后在线时间计算在线状态（服务端与测试共用） */
export function deviceStatusAt(lastSeenAt: Date | null, now: Date = new Date()): DeviceStatus {
  if (!lastSeenAt) return 'never'
  return now.getTime() - lastSeenAt.getTime() <= DEVICE_ONLINE_WINDOW_SECONDS * 1000
    ? 'online'
    : 'offline'
}
