import { Readable } from 'node:stream'
import type { ObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import { contractError } from '../../auth/errors.js'
import { guarded } from '../../orpc/implementer.js'
import type { DeviceGuards } from '../device/limits.js'
import { chunks, parseRange } from '../release/downloads.js'
import type { TakeawayService } from './service.pg.js'

/** 限流额度：生成按设备，打开与取文件按来源 IP 与短链（计数在 Redis 里按窗口过期，不落库） */
export const TAKEAWAY_LIMITS = {
  createPerDevice: { limit: 30, windowSeconds: 600 },
  getPerIp: { limit: 120, windowSeconds: 60 },
  getPerToken: { limit: 300, windowSeconds: 600 },
  filesPerIp: { limit: 900, windowSeconds: 60 },
} as const

async function limit(
  guards: DeviceGuards,
  key: string,
  rule: { limit: number; windowSeconds: number },
) {
  const retryAfterSeconds = await guards.hit(key, rule.limit, rule.windowSeconds)
  if (retryAfterSeconds > 0) throw contractError('RATE_LIMITED', { retryAfterSeconds })
}

function need(service: TakeawayService | undefined): TakeawayService {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

export function createTakeawayRouter(service: TakeawayService | undefined, guards: DeviceGuards) {
  return {
    create: guarded.takeaway.create.handler(async ({ input }) => {
      const claims = need(service).device(input.accessToken)
      await limit(guards, `tk:dev:${claims.sub}`, TAKEAWAY_LIMITS.createPerDevice)
      return need(service).create(input)
    }),
    get: guarded.takeaway.get.handler(async ({ input, context }) => {
      await limit(guards, `tk:ip:${context.ip}`, TAKEAWAY_LIMITS.getPerIp)
      await limit(guards, `tk:t:${input.token}`, TAKEAWAY_LIMITS.getPerToken)
      return need(service).get(input.token)
    }),
  }
}

export const TAKEAWAY_FILE_PATH = '/v1/takeaways/:token/files/:name'

/** 带走文件（mp3、封面小图、底图 PMTiles）：流式 + 单段 Range（MapLibre 按需读 PMTiles 走 Range），按短链放行 */
export function registerTakeawayFiles(
  app: FastifyInstance,
  deps: { service: TakeawayService; storage: ObjectStorage; guards: DeviceGuards },
) {
  app.get<{ Params: { token: string; name: string } }>(
    TAKEAWAY_FILE_PATH,
    { logLevel: 'warn' },
    async (request, reply) => {
      const retry = await deps.guards.hit(
        `tkf:ip:${request.ip}`,
        TAKEAWAY_LIMITS.filesPerIp.limit,
        TAKEAWAY_LIMITS.filesPerIp.windowSeconds,
      )
      if (retry > 0)
        return reply
          .code(429)
          .header('retry-after', String(retry))
          .send({ code: 'RATE_LIMITED', message: '操作太频繁了' })
      let file: Awaited<ReturnType<TakeawayService['file']>>
      try {
        file = await deps.service.file(request.params.token, request.params.name)
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'TAKEAWAY_EXPIRED')
          return reply.code(410).send({ code, message: '这个二维码已过期' })
        return reply.code(404).send({ code: 'TAKEAWAY_NOT_FOUND', message: '内容不存在' })
      }
      if (!file) return reply.code(404).send({ code: 'NOT_FOUND', message: '文件不存在' })
      const size = file.size
      reply.header('accept-ranges', 'bytes')
      reply.header('content-type', file.contentType)
      // 内容寻址：文件名就是哈希，可以长缓存
      reply.header('cache-control', 'public, max-age=604800, immutable')
      reply.header('access-control-allow-origin', '*')
      reply.header('access-control-expose-headers', 'content-range, content-length, accept-ranges')
      const range = parseRange(request.headers.range, size)
      if (range === 'invalid')
        return reply.code(416).header('content-range', `bytes */${size}`).send()
      const start = range?.start ?? 0
      const end = range?.end ?? size - 1
      reply.header('content-length', String(end - start + 1))
      if (range) reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`)
      if (size === 0) return reply.send()
      return reply.send(Readable.from(chunks(deps.storage, file.key, start, end)))
    },
  )
}
