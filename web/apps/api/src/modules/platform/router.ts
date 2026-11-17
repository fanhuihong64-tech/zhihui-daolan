import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { AssetRepository } from '../content/repository.js'
import { thumbResponse } from '../content/router.js'
import type { ThumbnailService } from '../content/thumbs.js'
import type { PlatformActor, PlatformService } from './service.pg.js'

function actorOf(context: RequestContext): PlatformActor {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    scope: projectScopeOf(principal),
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

function need(service: PlatformService | undefined): PlatformService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 平台总控与平台目录（设备类型、命名规则）。不传服务时返回 SERVICE_UNAVAILABLE（仅单测）。 */
export function createPlatformRouters(
  service: PlatformService | undefined,
  covers?: { assets: AssetRepository; thumbs: ThumbnailService } | undefined,
) {
  return {
    platform: {
      overview: guarded.platform.overview.handler(({ context }) =>
        need(service).overview(actorOf(context)),
      ),
      customers: guarded.platform.customers.handler(({ context }) =>
        need(service).customers(actorOf(context)),
      ),
      customer: guarded.platform.customer.handler(({ input, context }) =>
        need(service).customer(actorOf(context), input.id),
      ),
      createCustomer: guarded.platform.createCustomer.handler(({ input, context }) =>
        need(service).createCustomer(actorOf(context), input),
      ),
      createCustomerProject: guarded.platform.createCustomerProject.handler(({ input, context }) =>
        need(service).createCustomerProject(actorOf(context), input),
      ),
      attachCustomerProject: guarded.platform.attachCustomerProject.handler(({ input, context }) =>
        need(service).attachCustomerProject(actorOf(context), input),
      ),
      createCustomerAdmin: guarded.platform.createCustomerAdmin.handler(({ input, context }) =>
        need(service).createCustomerAdmin(actorOf(context), input),
      ),
      projects: guarded.platform.projects.handler(({ context }) =>
        need(service).projects(actorOf(context)),
      ),
      projectCover: guarded.platform.projectCover.handler(async ({ input, context }) => {
        if (!covers) throw contractError('SERVICE_UNAVAILABLE')
        const { tenantId, assetId } = await need(service).projectCover(actorOf(context), input.id)
        return thumbResponse(covers.assets, covers.thumbs, tenantId, assetId, input.w)
      }),
      devices: guarded.platform.devices.handler(({ input, context }) =>
        need(service).devices(actorOf(context), input.limit),
      ),
      templates: guarded.platform.templates.handler(({ context }) =>
        need(service).templates(actorOf(context)),
      ),
      createTemplate: guarded.platform.createTemplate.handler(({ input, context }) =>
        need(service).createTemplate(actorOf(context), input),
      ),
      system: guarded.platform.system.handler(({ context }) =>
        need(service).system(actorOf(context)),
      ),
    },
    deviceType: {
      list: guarded.deviceType.list.handler(({ input, context }) =>
        need(service).listDeviceTypes(actorOf(context), input),
      ),
      create: guarded.deviceType.create.handler(({ input, context }) =>
        need(service).createDeviceType(actorOf(context), input),
      ),
      update: guarded.deviceType.update.handler(({ input, context }) =>
        need(service).updateDeviceType(actorOf(context), input),
      ),
      setNaming: guarded.deviceType.setNaming.handler(({ input, context }) =>
        need(service).setNaming(actorOf(context), input),
      ),
    },
    projectExtras: {
      update: guarded.project.update.handler(({ input, context }) =>
        need(service).updateProject(actorOf(context), input),
      ),
      progress: guarded.project.progress.handler(({ input, context }) =>
        need(service).progress(actorOf(context), input.id),
      ),
      summaries: guarded.project.summaries.handler(({ context }) =>
        need(service).summaries(actorOf(context)),
      ),
    },
  }
}
