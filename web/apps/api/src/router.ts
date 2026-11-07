import type { ObjectStorage } from '@zhijing/storage'
import type { AssetRepository } from './modules/content/repository.js'
import { createAssetRouter } from './modules/content/router.js'
import type { DeviceRepository } from './modules/device/repository.js'
import { createDeviceRouter } from './modules/device/router.js'
import type { ProjectRepository } from './modules/project/repository.js'
import { createProjectRouter } from './modules/project/router.js'
import type { SpaceRepository } from './modules/space/repository.js'
import { createSpaceRouters } from './modules/space/router.js'
import { createSystemRouter, type SystemInfo } from './modules/system/router.js'
import { os } from './orpc/implementer.js'

export interface RouterDeps {
  system: SystemInfo
  projects: ProjectRepository
  spaces: SpaceRepository
  devices: DeviceRepository
  assets: AssetRepository
  storage: ObjectStorage
}

/** 组装全部模块路由。os.router() 会在编译期检查是否完整实现了契约。 */
export function createRouter(deps: RouterDeps) {
  const spatial = createSpaceRouters(deps.spaces, deps.projects)
  return os.router({
    system: createSystemRouter(deps.system),
    project: createProjectRouter(deps.projects, { spaces: deps.spaces, devices: deps.devices }),
    space: spatial.space,
    poi: spatial.poi,
    route: spatial.route,
    device: createDeviceRouter(deps.devices),
    asset: createAssetRouter(deps.assets, deps.storage),
  })
}

export type AppRouter = ReturnType<typeof createRouter>
