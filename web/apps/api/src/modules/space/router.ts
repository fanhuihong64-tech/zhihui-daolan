import { TILE_CACHE_CONTROL } from '@zhijing/contract'
import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ProjectRepository } from '../project/repository.js'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'
import type { SpaceOperations } from './operations.pg.js'
import type { PoiEditor } from './poi-editor.pg.js'
import type { PoiIconLibrary } from './poi-icons.pg.js'
import type { SpaceRepository } from './repository.js'
import type { RouteNetworkEditor } from './route-network.pg.js'
import type { RouteRecomputeService } from './route-recompute.pg.js'

function actorOf(context: RequestContext): SpaceActor {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    scope: projectScopeOf(principal),
    permissions: principal.permissions,
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

function need(editor: SpaceEditor | undefined): SpaceEditor {
  if (!editor) throw contractError('SERVICE_UNAVAILABLE')
  return editor
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })

/** space / basemap / poi / route 接口。租户以调用者身份为准，不信任入参。 */
export function createSpaceRouters(
  repository: SpaceRepository,
  projects: ProjectRepository,
  editor?: SpaceEditor,
  poiEditor?: PoiEditor,
  routeNetwork?: RouteNetworkEditor,
  poiIcons?: PoiIconLibrary,
  operations?: SpaceOperations,
  recompute?: RouteRecomputeService,
) {
  const iconsNeed = () => {
    if (!poiIcons) throw contractError('SERVICE_UNAVAILABLE')
    return poiIcons
  }
  const routesNeed = () => {
    if (!routeNetwork) throw contractError('SERVICE_UNAVAILABLE')
    return routeNetwork
  }
  const opsNeed = () => {
    if (!operations) throw contractError('SERVICE_UNAVAILABLE')
    return operations
  }
  const recomputeNeed = () => {
    if (!recompute) throw contractError('SERVICE_UNAVAILABLE')
    return recompute
  }
  const poiNeed = () => {
    if (!poiEditor) throw contractError('SERVICE_UNAVAILABLE')
    return poiEditor
  }
  const tenantOf = (context: { principal: { tenantId: string } | null }) =>
    context.principal?.tenantId ?? ''

  return {
    space: {
      list: guarded.space.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        return { items: await repository.listSpaces(tenantId, input.projectId) }
      }),
      get: guarded.space.get.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        const space = await repository.getSpace(tenantId, input.id)
        // 按 ID 取单条也要过数据范围：范围外按不存在处理，不暴露存在
        if (
          !space ||
          !(await projects.get(tenantId, space.projectId, projectScopeOf(context.principal)))
        ) {
          throw errors.SPACE_NOT_FOUND({ data: { spaceId: input.id } })
        }
        return space
      }),
      create: guarded.space.create.handler(({ input, context }) =>
        need(editor).createSpace(actorOf(context), input),
      ),
      update: guarded.space.update.handler(({ input, context }) =>
        need(editor).updateSpace(actorOf(context), input),
      ),
      move: guarded.space.move.handler(async ({ input, context }) => ({
        items: await need(editor).moveSpace(actorOf(context), input),
      })),
      delete: guarded.space.delete.handler(({ input, context }) =>
        need(editor).deleteSpace(actorOf(context), input),
      ),
      setGeoref: guarded.space.setGeoref.handler(({ input, context }) =>
        need(editor).setGeoref(actorOf(context), input),
      ),
    },
    basemap: {
      upload: guarded.basemap.upload.handler(({ input, context }) =>
        need(editor).uploadBasemap(actorOf(context), input),
      ),
      list: guarded.basemap.list.handler(async ({ input, context }) => ({
        items: await need(editor).listBasemaps(actorOf(context), input.spaceId),
      })),
      get: guarded.basemap.get.handler(({ input, context }) =>
        need(editor).getBasemap(actorOf(context), input.id),
      ),
      activate: guarded.basemap.activate.handler(({ input, context }) =>
        need(editor).activateBasemap(actorOf(context), input.id),
      ),
      progress: guarded.basemap.progress.handler(async function* ({ input, context, signal }) {
        const service = need(editor)
        const actor = actorOf(context)
        let last = ''
        // 进度由 worker 写库；这里按 0.5 秒查一次，有变化才推（多实例下无需额外的消息通道）
        while (!signal?.aborted) {
          const current = await service.progress(actor, input.id)
          const key = JSON.stringify(current)
          if (key !== last) {
            last = key
            yield current
          }
          if (current.status === 'ready' || current.status === 'failed') return
          await sleep(500, signal)
        }
      }),
      tile: guarded.basemap.tile.handler(async ({ input, context }) => {
        const bytes = await need(editor).readTile(
          actorOf(context),
          input.id,
          input.z,
          input.x,
          input.y,
        )
        return {
          // 瓦片 URL 自带底图版本号（/v1/basemaps/{versionId}/tiles/...），同一 URL 的
          // 内容永不变，可长期强缓存（第七件·13；返工 R4 定版 private）。接口要登录，
          // 头里又没有 Vary，接共享缓存会有越权风险，所以只许浏览器私有缓存，
          // 不进任何共享缓存；进程内解析缓存与长 max-age、immutable 都保留。
          headers: {
            'cache-control': TILE_CACHE_CONTROL,
            'content-type': 'image/webp',
          },
          body: new File(
            [bytes as Uint8Array<ArrayBuffer>],
            `${input.z}-${input.x}-${input.y}.webp`,
            {
              type: 'image/webp',
            },
          ),
        }
      }),
    },
    poi: {
      list: guarded.poi.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        const result = await repository.listPois({ tenantId, ...input })
        if (!result.ok) throw errors.INVALID_CURSOR()
        return result.value
      }),
      types: guarded.poi.types.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        return { items: await repository.listPoiTypes(tenantId, input.projectId) }
      }),
      createType: guarded.poi.createType.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        return poiNeed().createType(actorOf(context), input)
      }),
      // 改/删/合并的入参只有类型 ID：先按类型所在项目过数据范围（R18），
      // 范围外由编辑层按 POI_TYPE_NOT_FOUND（404）处理，编辑层内部还会再自检一遍。
      updateType: guarded.poi.updateType.handler(async ({ input, context }) => {
        const actor = actorOf(context)
        await poiNeed().assertTypeInScope(actor, input.id)
        return poiNeed().updateType(actor, input)
      }),
      deleteType: guarded.poi.deleteType.handler(async ({ input, context }) => {
        const actor = actorOf(context)
        await poiNeed().assertTypeInScope(actor, input.id)
        if (input.transferToId) await poiNeed().assertTypeInScope(actor, input.transferToId)
        return poiNeed().deleteType(actor, input)
      }),
      mergeTypes: guarded.poi.mergeTypes.handler(async ({ input, context }) => {
        const actor = actorOf(context)
        await poiNeed().assertTypeInScope(actor, input.fromId)
        await poiNeed().assertTypeInScope(actor, input.toId)
        return poiNeed().mergeTypes(actor, input)
      }),
      uploadTypeIcon: guarded.poi.uploadTypeIcon.handler(({ input, context }) =>
        iconsNeed().uploadTypeIcon(actorOf(context), input),
      ),
      reorderTypes: guarded.poi.reorderTypes.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await projects.get(tenantId, input.projectId, projectScopeOf(context.principal)))) {
          throw errors.PROJECT_NOT_FOUND({ data: { projectId: input.projectId } })
        }
        await poiNeed().reorderTypes(actorOf(context), input)
        return { items: await repository.listPoiTypes(tenantId, input.projectId) }
      }),
      get: guarded.poi.get.handler(({ input, context }) =>
        poiNeed().get(actorOf(context), input.id),
      ),
      create: guarded.poi.create.handler(({ input, context }) =>
        poiNeed().create(actorOf(context), input),
      ),
      update: guarded.poi.update.handler(({ input, context }) =>
        poiNeed().update(actorOf(context), input),
      ),
      delete: guarded.poi.delete.handler(({ input, context }) =>
        poiNeed().delete(actorOf(context), input),
      ),
      restore: guarded.poi.restore.handler(({ input, context }) =>
        poiNeed().restore(actorOf(context), input.id),
      ),
      batchUpdate: guarded.poi.batchUpdate.handler(async ({ input, context }) => ({
        items: await poiNeed().batchUpdate(actorOf(context), input.items),
      })),
      batchDelete: guarded.poi.batchDelete.handler(({ input, context }) =>
        poiNeed().batchDelete(actorOf(context), input.ids),
      ),
      regenerateCodes: guarded.poi.regenerateCodes.handler(({ input, context }) =>
        poiNeed().regenerateCodes(actorOf(context), input),
      ),
      check: guarded.poi.check.handler(({ input, context }) =>
        poiNeed().check(actorOf(context), input),
      ),
    },
    poiIcon: {
      list: guarded.poiIcon.list.handler(async ({ input, context }) => ({
        items: await iconsNeed().list(actorOf(context), input.projectId),
      })),
      upload: guarded.poiIcon.upload.handler(({ input, context }) =>
        iconsNeed().upload(actorOf(context), input),
      ),
      rename: guarded.poiIcon.rename.handler(({ input, context }) =>
        iconsNeed().rename(actorOf(context), input),
      ),
      remove: guarded.poiIcon.remove.handler(({ input, context }) =>
        iconsNeed().remove(actorOf(context), input),
      ),
    },
    route: {
      list: guarded.route.list.handler(async ({ input, context, errors }) => {
        const tenantId = tenantOf(context)
        if (!(await repository.getSpace(tenantId, input.spaceId))) {
          throw errors.SPACE_NOT_FOUND({ data: { spaceId: input.spaceId } })
        }
        const result = await repository.listRoutes({ tenantId, ...input })
        if (!result.ok) throw errors.INVALID_CURSOR()
        return result.value
      }),
    },
    routeNetwork: {
      get: guarded.routeNetwork.get.handler(({ input, context }) =>
        routesNeed().get(actorOf(context), input.spaceId),
      ),
      save: guarded.routeNetwork.save.handler(({ input, context }) =>
        routesNeed().save(actorOf(context), input),
      ),
      patch: guarded.routeNetwork.patch.handler(({ input, context }) =>
        routesNeed().patch(actorOf(context), input),
      ),
      slotRoutes: guarded.routeNetwork.slotRoutes.handler(({ input, context }) =>
        routesNeed().slotRoutes(actorOf(context), input.spaceId, input.slotId),
      ),
      check: guarded.routeNetwork.check.handler(({ input, context }) =>
        routesNeed().check(actorOf(context), input.spaceId),
      ),
      plan: guarded.routeNetwork.plan.handler(({ input, context }) =>
        routesNeed().plan(actorOf(context), input),
      ),
      recomputeRuns: guarded.routeNetwork.recomputeRuns.handler(async ({ input, context }) => ({
        items: await recomputeNeed().runs(actorOf(context), input.spaceId, input.limit),
      })),
    },
    spaceOperation: {
      list: guarded.spaceOperation.list.handler(({ input, context }) =>
        opsNeed().list(actorOf(context), input.spaceId, input.limit),
      ),
      undo: guarded.spaceOperation.undo.handler(({ input, context }) =>
        opsNeed().undo(actorOf(context), input.spaceId, input.id),
      ),
      undoLatest: guarded.spaceOperation.undoLatest.handler(({ input, context }) =>
        opsNeed().undoLatest(actorOf(context), input.spaceId),
      ),
    },
  }
}
