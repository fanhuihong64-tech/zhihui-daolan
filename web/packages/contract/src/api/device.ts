import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import { deviceSchema, deviceStatusSchema } from '../entities/device.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'
import { deviceOps } from './device-fleet.js'

export const device = {
  list: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices`,
      summary: '设备列表',
      description: '游标分页，按创建顺序排列；状态按最后在线时间实时计算。',
      tags: ['device'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(
      cursorPageInputSchema.extend({
        projectId: idSchema.optional().meta({ description: '只看某个项目' }),
        status: deviceStatusSchema.optional().meta({ description: '按在线状态筛选' }),
        slotId: idSchema.optional().meta({ description: '只看某个设备位上的设备（含已退役）' }),
      }),
    )
    .output(cursorPageSchema(deviceSchema).meta({ id: 'DevicePage', title: '设备列表（一页）' })),

  get: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{id}`,
      summary: '设备详情',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(deviceSchema),
  ...deviceOps,
}
