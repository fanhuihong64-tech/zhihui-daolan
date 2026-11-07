import { guarded } from '../../orpc/implementer.js'
import type { DeviceRepository } from './repository.js'

export function createDeviceRouter(repository: DeviceRepository) {
  return {
    list: guarded.device.list.handler(async ({ input, context, errors }) => {
      const result = await repository.list({
        tenantId: context.principal?.tenantId ?? '',
        ...input,
      })
      if (!result.ok) throw errors.INVALID_CURSOR()
      return result.value
    }),
    get: guarded.device.get.handler(async ({ input, context, errors }) => {
      const device = await repository.get(context.principal?.tenantId ?? '', input.id)
      if (!device) throw errors.DEVICE_NOT_FOUND({ data: { deviceId: input.id } })
      return device
    }),
  }
}
