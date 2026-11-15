import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { NoticeService } from './notices.pg.js'
import type { PublishService } from './publish.pg.js'
import type { ReleaseActor, ReleaseService } from './service.pg.js'

function actorOf(context: RequestContext): ReleaseActor {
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

function need(service: ReleaseService | undefined): ReleaseService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

function needNotices(service: NoticeService | undefined): NoticeService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

function needPublish(service: PublishService | undefined): PublishService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 发布、下发、设备组（M3 I1）。业务规则都在 ReleaseService，这里只做调用者身份转换。 */
export function createReleaseRouters(
  service: ReleaseService | undefined,
  noticeService?: NoticeService | undefined,
  publishService?: PublishService | undefined,
) {
  const release = {
    list: guarded.release.list.handler(({ input, context }) =>
      need(service).list(actorOf(context), input.projectId, input.limit),
    ),
    get: guarded.release.get.handler(({ input, context }) =>
      need(service).get(actorOf(context), input.id),
    ),
    check: guarded.release.check.handler(({ input, context }) =>
      need(service).check(actorOf(context), input.projectId),
    ),
    create: guarded.release.create.handler(({ input, context }) =>
      need(service).create(actorOf(context), input),
    ),
  }
  const rollout = {
    list: guarded.rollout.list.handler(({ input, context }) =>
      need(service).listRollouts(actorOf(context), input),
    ),
    get: guarded.rollout.get.handler(({ input, context }) =>
      need(service).getRollout(actorOf(context), input.id),
    ),
    create: guarded.rollout.create.handler(({ input, context }) =>
      need(service).createRollout(actorOf(context), input),
    ),
    pause: guarded.rollout.pause.handler(({ input, context }) =>
      need(service).pause(actorOf(context), input.id),
    ),
    resume: guarded.rollout.resume.handler(({ input, context }) =>
      need(service).resume(actorOf(context), input.id),
    ),
    cancel: guarded.rollout.cancel.handler(({ input, context }) =>
      need(service).cancel(actorOf(context), input.id),
    ),
    retry: guarded.rollout.retry.handler(({ input, context }) =>
      need(service).retry(actorOf(context), input.id, input.deviceIds),
    ),
    rollback: guarded.rollout.rollback.handler(({ input, context }) =>
      need(service).rollback(actorOf(context), input),
    ),
  }
  const deviceGroup = {
    list: guarded.deviceGroup.list.handler(({ input, context }) =>
      need(service).listGroups(actorOf(context), input.projectId),
    ),
    create: guarded.deviceGroup.create.handler(({ input, context }) =>
      need(service).createGroup(actorOf(context), input),
    ),
    update: guarded.deviceGroup.update.handler(({ input, context }) =>
      need(service).updateGroup(actorOf(context), input),
    ),
    delete: guarded.deviceGroup.delete.handler(({ input, context }) =>
      need(service).deleteGroup(actorOf(context), input.id),
    ),
  }
  const notice = {
    list: guarded.notice.list.handler(({ input, context }) =>
      needNotices(noticeService).list(actorOf(context), input.projectId),
    ),
    create: guarded.notice.create.handler(({ input, context }) =>
      needNotices(noticeService).create(actorOf(context), input),
    ),
    update: guarded.notice.update.handler(({ input, context }) =>
      needNotices(noticeService).update(actorOf(context), input),
    ),
    delete: guarded.notice.delete.handler(({ input, context }) =>
      needNotices(noticeService).delete(actorOf(context), input.id),
    ),
  }
  const scheduledPublish = {
    list: guarded.scheduledPublish.list.handler(({ input, context }) =>
      need(service).listSchedules(actorOf(context), input.projectId, input.limit),
    ),
    create: guarded.scheduledPublish.create.handler(({ input, context }) =>
      need(service).createSchedule(actorOf(context), input),
    ),
    update: guarded.scheduledPublish.update.handler(({ input, context }) =>
      need(service).updateSchedule(actorOf(context), input),
    ),
    cancel: guarded.scheduledPublish.cancel.handler(({ input, context }) =>
      need(service).cancelSchedule(actorOf(context), input.id),
    ),
    runNow: guarded.scheduledPublish.runNow.handler(({ input, context }) =>
      need(service).runScheduleNow(actorOf(context), input.id),
    ),
  }
  const publish = {
    pending: guarded.publish.pending.handler(({ input, context }) =>
      needPublish(publishService).pending(actorOf(context), input.projectId),
    ),
  }
  return { release, rollout, deviceGroup, notice, scheduledPublish, publish }
}
