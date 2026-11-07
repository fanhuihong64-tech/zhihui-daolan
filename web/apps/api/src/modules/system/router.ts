import { os } from '../../orpc/implementer.js'

export interface SystemInfo {
  serviceName: string
  version: string
}

export function createSystemRouter(info: SystemInfo) {
  return {
    health: os.system.health.handler(() => ({
      status: 'ok' as const,
      service: info.serviceName,
      version: info.version,
      time: new Date().toISOString(),
    })),
  }
}
