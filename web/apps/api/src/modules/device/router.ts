import { projectScopeOf } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ProjectRepository } from '../project/repository.js'
import type { DeviceFleetService } from './fleet.pg.js'
import type { DeviceRepository } from './repository.js'

export function createDeviceRouter(
  repository: DeviceRepository,
  fleet?: DeviceFleetService,
  projects?: ProjectRepository,
) {
  return {
    list: guarded.device.list.handler(async ({ input, context, errors }) => {
      const result = await repository.list({
        tenantId: context.principal?.tenantId ?? '',
        scope: projectScopeOf(context.principal),
        ...input,
      })
      if (!result.ok) throw errors.INVALID_CURSOR()
      return result.value
    }),
    get: guarded.device.get.handler(async ({ input, context, errors }) => {
      const principal = context.principal
      // 有设备闭环服务时按 ID 取设备也校验数据范围（M0 遗留）
      if (fleet && principal)
        return fleet.getDevice(
          {
            tenantId: principal.tenantId,
            userId: principal.userId,
            scope: projectScopeOf(principal),
          },
          input.id,
        )
      const device = await repository.get(principal?.tenantId ?? '', input.id)
      // 回退路径同样过数据范围：范围外按不存在处理，不暴露存在
      if (
        !device ||
        (projects &&
          principal &&
          !(await projects.get(principal.tenantId, device.projectId, projectScopeOf(principal))))
      ) {
        throw errors.DEVICE_NOT_FOUND({ data: { deviceId: input.id } })
      }
      return device
    }),
  }
}
