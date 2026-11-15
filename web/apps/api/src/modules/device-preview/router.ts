import type { FastifyInstance } from 'fastify'
import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import { parseRange } from '../release/downloads.js'
import { type DevicePreviewService, PREVIEW_FILE_PATH, type PreviewActor } from './service.pg.js'

function actorOf(context: RequestContext): PreviewActor {
  const principal = context.principal as Principal
  return { tenantId: principal.tenantId, scope: projectScopeOf(principal) }
}

function need(service: DevicePreviewService | undefined): DevicePreviewService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

/** 终端网页预览（读接口）。规则在 DevicePreviewService。 */
export function createDevicePreviewRouter(service: DevicePreviewService | undefined) {
  return {
    get: guarded.devicePreview.get.handler(({ input, context }) =>
      need(service).get(actorOf(context), input.id, input.source),
    ),
    revision: guarded.devicePreview.revision.handler(({ input, context }) =>
      need(service).revision(actorOf(context), input.id, input.source),
    ),
  }
}

/** 预览文件（底图 PMTiles、讲解、图片）：签名放行、单段 Range（MapLibre 读 PMTiles 按 Range 取瓦片） */
export function registerDevicePreviewFiles(app: FastifyInstance, service: DevicePreviewService) {
  // 签名比 find-my-way 默认的路径参数上限（100 字符）长，用通配再自己拆「签名/文件名」
  app.get<{ Params: { '*': string } }>(
    PREVIEW_FILE_PATH,
    { logLevel: 'warn' },
    async (request, reply) => {
      const [token = '', name = '', ...rest] = request.params['*'].split('/')
      const file = rest.length ? null : await service.file(token, name)
      if (!file)
        return reply
          .code(410)
          .send({ code: 'PREVIEW_FILE_GONE', message: '预览文件已过期，请刷新预览' })
      const size = file.data.length
      reply.header('accept-ranges', 'bytes')
      reply.header('content-type', file.contentType)
      // 内容寻址：文件名就是哈希
      reply.header('cache-control', 'private, max-age=3600, immutable')
      const range = parseRange(request.headers.range, size)
      if (range === 'invalid')
        return reply.code(416).header('content-range', `bytes */${size}`).send()
      const start = range?.start ?? 0
      const end = range?.end ?? size - 1
      reply.header('content-length', String(end - start + 1))
      if (range) reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`)
      return reply.send(Buffer.from(file.data.subarray(start, end + 1)))
    },
  )
}
