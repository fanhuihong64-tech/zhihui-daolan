import type { ProjectRepository } from './modules/project/repository.js'
import { createProjectRouter } from './modules/project/router.js'
import { createSystemRouter, type SystemInfo } from './modules/system/router.js'
import { os } from './orpc/implementer.js'

export interface RouterDeps {
  system: SystemInfo
  projects: ProjectRepository
}

/** 组装全部模块路由。os.router() 会在编译期检查是否完整实现了契约。 */
export function createRouter(deps: RouterDeps) {
  return os.router({
    system: createSystemRouter(deps.system),
    project: createProjectRouter(deps.projects),
  })
}

export type AppRouter = ReturnType<typeof createRouter>
