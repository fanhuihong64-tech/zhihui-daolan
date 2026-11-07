import { AUTH_POLICY, SESSION_COOKIE } from '@zhijing/contract'
import { IDEMPOTENCY_HEADER } from '@zhijing/core'
import type { IdempotencyStore } from '@zhijing/db'
import { MemoryObjectStorage, type ObjectStorage } from '@zhijing/storage'
import Fastify, { type FastifyBaseLogger, type FastifyServerOptions, LogController } from 'fastify'
import { parseCookies, serializeCookie } from './auth/cookies.js'
import type { Directory } from './auth/directory.js'
import type { AuthService, ResolvedSession } from './auth/service.js'
import { loadConfig } from './config.js'
import type { CookieJar, Principal, RequestContext, ResolvePrincipal } from './context.js'
import { type AssetRepository, InMemoryAssetRepository } from './modules/content/repository.js'
import { type DeviceRepository, InMemoryDeviceRepository } from './modules/device/repository.js'
import {
  InMemoryNotificationRepository,
  type NotificationRepository,
} from './modules/notification/repository.js'
import { InMemoryProjectRepository, type ProjectRepository } from './modules/project/repository.js'
import { seedProjects } from './modules/project/seed.js'
import { InMemorySpaceRepository, type SpaceRepository } from './modules/space/repository.js'
import { createOpenApiHandler } from './orpc/handler.js'
import { healthRoutes, type ReadinessCheck } from './plugins/health.js'
import type { RealtimeHub } from './realtime/hub.js'
import { createRouter } from './router.js'
import { resolveTraceId, TRACE_HEADER } from './trace.js'

export interface BuildAppOptions {
  /** pino 日志配置；测试里可传 { level, stream } 捕获日志，或 false 关闭 */
  logger?: FastifyServerOptions['logger']
  /** 直接传入已建好的 pino 实例（server.ts 用它让基础设施与应用共用同一个日志器）；优先于 logger */
  loggerInstance?: FastifyBaseLogger
  /**
   * 认证服务：按会话 Cookie 解析调用者。开发与生产一样必须登录，没有默认身份。
   * 不传时受保护接口一律 401（auth / member / role / audit 接口返回 SERVICE_UNAVAILABLE）。
   */
  auth?: AuthService
  /** 成员、角色、审计目录（与 auth 一起由 server.ts 组装） */
  directory?: Directory
  /** 仅单测：直接注入调用者身份，跳过会话解析 */
  resolvePrincipal?: ResolvePrincipal
  /** 项目仓储：生产为 PgProjectRepository；不传时用内存占位数据（仅单测） */
  projects?: ProjectRepository
  /** 空间、点位、路线仓储：生产为 PgSpaceRepository；不传时为空（仅单测） */
  spaces?: SpaceRepository
  /** 设备仓储：生产为 PgDeviceRepository；不传时为空（仅单测） */
  devices?: DeviceRepository
  /** 资源元数据仓储：生产为 PgAssetRepository；不传时为空（仅单测） */
  assets?: AssetRepository
  /** 对象存储：生产按 STORAGE_DRIVER 选 fs / s3；不传时用内存驱动（仅单测） */
  storage?: ObjectStorage
  /** 通知仓储：生产为 PgNotificationRepository；不传时用内存（仅单测） */
  notifications?: NotificationRepository
  /** 实时消息源：生产为 RedisRealtimeHub；不传时 realtime.stream 返回 SERVICE_UNAVAILABLE */
  realtime?: RealtimeHub
  /** 实时通道复核会话的间隔（毫秒），默认 30 秒；单测调小 */
  realtimeRevalidateMs?: number
  /** 写接口幂等键存储：生产为 PgIdempotencyStore */
  idempotency?: IdempotencyStore
  /** 就绪检查：生产注册 postgres、redis（见 infra/infrastructure.ts） */
  readinessChecks?: readonly ReadinessCheck[]
  version?: string
}

export async function buildApp(options: BuildAppOptions = {}) {
  const config = loadConfig()
  const app = Fastify({
    ...(options.loggerInstance
      ? { loggerInstance: options.loggerInstance }
      : { logger: options.logger ?? { level: config.logLevel } }),
    // 请求 ID 即 trace_id：日志每一行都带上，响应头回传，前端报错时一并上报
    genReqId: resolveTraceId,
    logController: new LogController({ requestIdLogLabel: 'trace_id' }),
  })

  const secureCookies = config.env === 'production'
  const outgoingCookies = new WeakMap<object, string[]>()

  app.addHook('onRequest', async (request, reply) => {
    reply.header(TRACE_HEADER, request.id)
  })
  // auth 接口写的 Cookie 在发送响应前统一加到 Set-Cookie
  app.addHook('onSend', async (request, reply, payload) => {
    const list = outgoingCookies.get(request)
    if (list?.length) reply.header('set-cookie', list)
    return payload
  })

  await healthRoutes(app, options.readinessChecks ?? [])

  // 正在推送的 SSE 连接：关闭进程前先结束它们，否则长连接会让 app.close() 一直等
  const openStreams = new Set<() => void>()
  app.addHook('preClose', async () => {
    for (const end of [...openStreams]) end()
  })

  const router = createRouter({
    system: { serviceName: config.serviceName, version: options.version ?? config.version },
    projects: options.projects ?? new InMemoryProjectRepository(seedProjects()),
    spaces: options.spaces ?? new InMemorySpaceRepository(),
    devices: options.devices ?? new InMemoryDeviceRepository(),
    assets: options.assets ?? new InMemoryAssetRepository(),
    storage: options.storage ?? new MemoryObjectStorage(),
    auth: options.auth,
    directory: options.directory,
    notifications: options.notifications ?? new InMemoryNotificationRepository(),
    realtime: options.realtime,
    realtimeOptions: {
      open: openStreams,
      ...(options.realtimeRevalidateMs ? { revalidateMs: options.realtimeRevalidateMs } : {}),
      // 被踢下线、登出、停用、切换租户后，推送连接在一个复核周期内结束
      ...(options.auth
        ? {
            isSessionActive: (principal) =>
              principal.sessionId
                ? (options.auth as AuthService).isActive(principal.sessionId, principal.tenantId)
                : Promise.resolve(true),
          }
        : {}),
    },
  })
  const handler = createOpenApiHandler(router)

  // oRPC 自己解析请求体（支持 JSON、表单、文件），在这个作用域里关闭 Fastify 的解析器
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', (_request, _payload, done) => done(null, undefined))

    scope.all('/v1/*', async (request, reply) => {
      const idempotencyKey = request.headers[IDEMPOTENCY_HEADER.toLowerCase()]
      const jar = parseCookies(request.headers.cookie)
      const out: string[] = []
      outgoingCookies.set(request, out)
      const cookies: CookieJar = {
        get: (name) => jar.get(name),
        set: (name, value, maxAge) =>
          out.push(serializeCookie(name, value, { maxAge, secure: secureCookies })),
        clear: (name) => out.push(serializeCookie(name, '', { maxAge: 0, secure: secureCookies })),
      }

      let principal: Principal | null = null
      let session: ResolvedSession | null = null
      if (options.resolvePrincipal) {
        principal = await options.resolvePrincipal(request)
      } else if (options.auth) {
        const token = jar.get(SESSION_COOKIE)
        session = await options.auth.resolve(token)
        principal = session?.principal ?? null
        // 滑动续期：库里续了，Cookie 也续上
        if (session?.renewed && token)
          cookies.set(SESSION_COOKIE, token, AUTH_POLICY.sessionIdleSeconds)
        // 带着失效的会话 Cookie 来：顺手清掉
        if (token && !session) cookies.clear(SESSION_COOKIE)
      }

      const context: RequestContext = {
        traceId: request.id,
        logger: request.log,
        principal,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        idempotency: options.idempotency,
        cookies,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        auth: options.auth,
        session,
      }
      const { matched } = await handler.handle(request, reply, { context })
      if (!matched) {
        await reply
          .code(404)
          .send({ defined: false, code: 'NOT_FOUND', status: 404, message: '接口不存在' })
      }
    })
  })

  return app
}
