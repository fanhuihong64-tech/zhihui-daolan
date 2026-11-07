import { PERMISSIONS } from '@zhijing/contract'
import { IDEMPOTENCY_HEADER } from '@zhijing/core'
import type { IdempotencyStore } from '@zhijing/db'
import { MemoryObjectStorage, type ObjectStorage } from '@zhijing/storage'
import Fastify, { type FastifyBaseLogger, type FastifyServerOptions, LogController } from 'fastify'
import { loadConfig } from './config.js'
import type { Principal, RequestContext, ResolvePrincipal } from './context.js'
import { type AssetRepository, InMemoryAssetRepository } from './modules/content/repository.js'
import { type DeviceRepository, InMemoryDeviceRepository } from './modules/device/repository.js'
import { InMemoryProjectRepository, type ProjectRepository } from './modules/project/repository.js'
import { DEMO_TENANT_ID, seedProjects } from './modules/project/seed.js'
import { InMemorySpaceRepository, type SpaceRepository } from './modules/space/repository.js'
import { createOpenApiHandler } from './orpc/handler.js'
import { healthRoutes, type ReadinessCheck } from './plugins/health.js'
import { createRouter } from './router.js'
import { resolveTraceId, TRACE_HEADER } from './trace.js'

export interface BuildAppOptions {
  /** pino 日志配置；测试里可传 { level, stream } 捕获日志，或 false 关闭 */
  logger?: FastifyServerOptions['logger']
  /** 直接传入已建好的 pino 实例（server.ts 用它让基础设施与应用共用同一个日志器）；优先于 logger */
  loggerInstance?: FastifyBaseLogger
  /** 解析调用者身份。D7 之前：非生产环境默认是演示租户的全权限开发身份，生产环境默认无人可调受保护接口。 */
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
  /** 写接口幂等键存储：生产为 PgIdempotencyStore */
  idempotency?: IdempotencyStore
  /** 就绪检查：生产注册 postgres、redis（见 infra/infrastructure.ts） */
  readinessChecks?: readonly ReadinessCheck[]
  version?: string
}

/** 开发期占位身份：演示租户、全部权限。D7 接入真实会话后删除。 */
const devPrincipal: Principal = {
  userId: '019a5d00-0000-7000-8000-0000000000aa',
  tenantId: DEMO_TENANT_ID,
  permissions: new Set(PERMISSIONS),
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

  const resolvePrincipal: ResolvePrincipal =
    options.resolvePrincipal ?? (() => (config.env === 'production' ? null : devPrincipal))

  app.addHook('onRequest', async (request, reply) => {
    reply.header(TRACE_HEADER, request.id)
  })

  await healthRoutes(app, options.readinessChecks ?? [])

  const router = createRouter({
    system: { serviceName: config.serviceName, version: options.version ?? config.version },
    projects: options.projects ?? new InMemoryProjectRepository(seedProjects()),
    spaces: options.spaces ?? new InMemorySpaceRepository(),
    devices: options.devices ?? new InMemoryDeviceRepository(),
    assets: options.assets ?? new InMemoryAssetRepository(),
    storage: options.storage ?? new MemoryObjectStorage(),
  })
  const handler = createOpenApiHandler(router)

  // oRPC 自己解析请求体（支持 JSON、表单、文件），在这个作用域里关闭 Fastify 的解析器
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', (_request, _payload, done) => done(null, undefined))

    scope.all('/v1/*', async (request, reply) => {
      const idempotencyKey = request.headers[IDEMPOTENCY_HEADER.toLowerCase()]
      const context: RequestContext = {
        traceId: request.id,
        logger: request.log,
        principal: await resolvePrincipal(request),
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        idempotency: options.idempotency,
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
