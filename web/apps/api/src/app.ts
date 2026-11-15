import { timingSafeEqual } from 'node:crypto'
import compress from '@fastify/compress'
import { trace } from '@opentelemetry/api'
import { AUTH_POLICY, SESSION_COOKIE } from '@zhijing/contract'
import { IDEMPOTENCY_HEADER } from '@zhijing/core'
import type { Database, IdempotencyStore } from '@zhijing/db'
import { MemoryObjectStorage, type ObjectStorage } from '@zhijing/storage'
import Fastify, {
  type FastifyBaseLogger,
  type FastifyRequest,
  type FastifyServerOptions,
  LogController,
} from 'fastify'
import { auditScope } from './auth/access.js'
import { parseCookies, serializeCookie } from './auth/cookies.js'
import type { Directory } from './auth/directory.js'
import type { AuthService, ResolvedSession } from './auth/service.js'
import type { BrainService } from './brain/service.pg.js'
import { loadConfig } from './config.js'
import type { CookieJar, Principal, RequestContext, ResolvePrincipal } from './context.js'
import type { AiStatusService } from './modules/ai/service.pg.js'
import type { AssistService } from './modules/assist/service.pg.js'
import type { ContentImporter } from './modules/content/importer.pg.js'
import { type AssetRepository, InMemoryAssetRepository } from './modules/content/repository.js'
import type { ContentService } from './modules/content/texts.pg.js'
import type { VoiceService } from './modules/content/voice.pg.js'
import type { BrandService } from './modules/customize/brand.pg.js'
import type { CustomizeService } from './modules/customize/service.pg.js'
import type { DeviceFleetService } from './modules/device/fleet.pg.js'
import { type DeviceGuards, MemoryDeviceGuards } from './modules/device/limits.js'
import { type DeviceRepository, InMemoryDeviceRepository } from './modules/device/repository.js'
import { registerScreenshotUploads, type UploadSigner } from './modules/device/uploads.js'
import { registerDevicePreviewFiles } from './modules/device-preview/router.js'
import type { DevicePreviewService } from './modules/device-preview/service.pg.js'
import type { HealthService } from './modules/health/service.pg.js'
import type { InsightService } from './modules/insight/service.pg.js'
import type { KnowledgeService } from './modules/knowledge/service.pg.js'
import type { MediaLibrary } from './modules/media/library.pg.js'
import { type MediaUploads, registerMediaUploads } from './modules/media/uploads.pg.js'
import {
  InMemoryNotificationRepository,
  type NotificationRepository,
} from './modules/notification/repository.js'
import type { PhrasebookService } from './modules/phrasebook/service.pg.js'
import type { PlatformService } from './modules/platform/service.pg.js'
import type { ProjectCopyService } from './modules/project/copy.js'
import { InMemoryProjectRepository, type ProjectRepository } from './modules/project/repository.js'
import { seedProjects } from './modules/project/seed.js'
import { type DownloadSigner, registerArtifactDownloads } from './modules/release/downloads.js'
import type { NoticeService } from './modules/release/notices.pg.js'
import type { PublishService } from './modules/release/publish.pg.js'
import type { ReleaseService } from './modules/release/service.pg.js'
import type { SpaceEditor } from './modules/space/editor.pg.js'
import type { SpaceOperations } from './modules/space/operations.pg.js'
import type { PoiEditor } from './modules/space/poi-editor.pg.js'
import type { PoiIconLibrary } from './modules/space/poi-icons.pg.js'
import { InMemorySpaceRepository, type SpaceRepository } from './modules/space/repository.js'
import type { RouteNetworkEditor } from './modules/space/route-network.pg.js'
import type { RouteRecomputeService } from './modules/space/route-recompute.pg.js'
import { registerTakeawayFiles } from './modules/takeaway/router.js'
import type { TakeawayService } from './modules/takeaway/service.pg.js'
import type { SpeechTranslateService } from './modules/translate/service.pg.js'
import { loggerOptions } from './observability/logging.js'
import {
  createMetrics,
  type Metrics,
  type MetricsSources,
  routeLabel,
} from './observability/metrics.js'
import {
  currentRequestTiming,
  enterRequestTiming,
  serverTimingHeader,
} from './observability/request-timing.js'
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
  /** 项目复制（二期 2E）：生产为 PgProjectCopyService；不传时复制接口返回 SERVICE_UNAVAILABLE（仅单测） */
  projectCopy?: ProjectCopyService
  /** 空间、点位、路线仓储：生产为 PgSpaceRepository；不传时为空（仅单测） */
  spaces?: SpaceRepository
  /** 空间编辑与底图（M2）：生产为 SpaceEditor；不传时这些写接口返回 SERVICE_UNAVAILABLE（仅单测） */
  spaceEditor?: SpaceEditor
  /** 点位编辑（M2）；不传时点位写接口返回 SERVICE_UNAVAILABLE（仅单测） */
  poiEditor?: PoiEditor
  /** 项目自定义点位图标（0016）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  poiIcons?: PoiIconLibrary
  /** 路网（M2 I3）；不传时路网接口返回 SERVICE_UNAVAILABLE（仅单测） */
  routeNetwork?: RouteNetworkEditor
  /** 空间编辑操作记录与撤回（二期 2C） */
  spaceOperations?: SpaceOperations
  routeRecompute?: RouteRecomputeService
  /** 设备仓储：生产为 PgDeviceRepository；不传时为空（仅单测） */
  devices?: DeviceRepository
  /** 设备闭环服务（设备位、激活、指令、匿名期接口）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  deviceFleet?: DeviceFleetService
  /** 设备匿名接口的限流与防重放：生产为 Redis；不传时进程内 */
  deviceGuards?: DeviceGuards
  /** 发布与下发服务（M3）；不传时发布接口返回 SERVICE_UNAVAILABLE（仅单测） */
  releases?: ReleaseService
  /** 项目公告服务（迁移 0021）；不传时公告接口返回 SERVICE_UNAVAILABLE（仅单测） */
  notices?: NoticeService
  /** 待发布清单（B4-3 水位判定）；不传时接口返回 SERVICE_UNAVAILABLE（仅单测） */
  publish?: PublishService
  /** 数据统计服务（迁移 0023）；不传时数据接口返回 SERVICE_UNAVAILABLE（仅单测） */
  insight?: InsightService
  /** 项目健康检查（只读）；不传时接口返回 SERVICE_UNAVAILABLE（仅单测） */
  health?: HealthService
  /** 包下载（签名链接、Range）；与 releases 一起由 server.ts 组装 */
  artifactDownloads?: { db: Database; storage: ObjectStorage; signer: DownloadSigner }
  /** 截屏原图上传与查看（签名链接，不经 oRPC）；与 deviceFleet 的 uploads 用同一个签名器 */
  screenshotUploads?: { storage: ObjectStorage; signer: UploadSigner }
  /** 扫码带走（M3 I4）：短链生成与公开读取，以及带走文件路由 */
  takeaways?: TakeawayService
  /** 终端网页预览：按设备位读已发布 / 草稿内容，以及预览文件路由 */
  devicePreview?: DevicePreviewService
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
  /** /metrics 的数据源：连接池、队列积压（见 infra/infrastructure.ts） */
  metricsSources?: MetricsSources
  /** 知径智慧导览大脑（B3-4）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  brain?: BrainService | undefined
  /** /metrics 访问令牌（Authorization: Bearer）；不传时取 METRICS_TOKEN，都没有则不校验（只在内网暴露） */
  metricsToken?: string
  /** 指标注册表建好后回调（server.ts 用它给后台任务追踪挂指标，worker 在 buildApp 之后注册） */
  onMetrics?: ((metrics: Metrics) => void) | undefined
  /** 多语言内容、导入、语音、媒体库（M2 I4）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  content?: ContentService
  importer?: ContentImporter
  voice?: VoiceService
  media?: MediaLibrary
  /** 分片上传（B4-1）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  mediaUploads?: MediaUploads
  /** 知识库与导览问答（M2 I5） */
  knowledge?: KnowledgeService
  /** 终端定制（M3） */
  customize?: CustomizeService
  /** 项目品牌（0018） */
  brand?: BrandService
  /** 常用短语库（实时语音翻译第一期） */
  phrasebook?: PhrasebookService
  /** 语音翻译提供方与一轮翻译（实时语音翻译第一期第 2 步） */
  speechTranslate?: SpeechTranslateService
  /** 平台总控与平台目录（后台第二版）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  platform?: PlatformService
  /** 现场求助；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  assist?: AssistService
  /** AI 框架状态（只读）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  ai?: AiStatusService
  version?: string
}

const PROBE_PATHS = new Set(['/healthz', '/readyz', '/metrics'])

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function buildApp(options: BuildAppOptions = {}) {
  const config = loadConfig()
  const app = Fastify({
    ...(options.loggerInstance
      ? { loggerInstance: options.loggerInstance }
      : {
          logger:
            options.logger ??
            loggerOptions(config.logLevel, config.serviceName, options.version ?? config.version),
        }),
    // 请求 ID 即 trace_id：日志每一行都带上，响应头回传，前端报错时一并上报
    genReqId: resolveTraceId,
    logController: new LogController({ requestIdLogLabel: 'trace_id' }),
  })

  const secureCookies = config.env === 'production'
  const outgoingCookies = new WeakMap<object, string[]>()

  // JSON 响应压缩（B2-3）：只压 application/json 且 >1KB 才压（小包压了不划算）；
  // SSE（text/event-stream）与文件下载不在类型内，天然不受影响。经 Caddy 时
  // Caddy 见已有 Content-Encoding 不会二次压缩；直连 API 的客户端同样受益。
  // 终端（OkHttp）默认带 gzip 解压；brotli 是否启用看 App 适配清单的确认项。
  await app.register(compress, {
    threshold: 1_024,
    encodings: ['br', 'gzip', 'deflate'],
    customTypes: /^application\/json/,
  })

  // 正在推送的 SSE 连接：关闭进程前先结束它们，否则长连接会让 app.close() 一直等
  const openStreams = new Set<() => void>()
  const metrics = createMetrics(options.metricsSources, () => openStreams.size)
  options.onMetrics?.(metrics)
  const metricsToken = options.metricsToken ?? config.metricsToken

  app.addHook('onRequest', async (request, reply) => {
    reply.header(TRACE_HEADER, request.id)
    // Server-Timing 的计时上下文（B2-3）：探针路径不计时
    if (!PROBE_PATHS.has(request.url.split('?')[0] ?? '')) enterRequestTiming()
    // 开启追踪时给 HTTP span 补上路由（ID 段归一成 :id），便于在追踪后台按接口聚合
    const span = trace.getActiveSpan()
    if (span && !PROBE_PATHS.has(request.url.split('?')[0] ?? '')) {
      const route = routeLabel(request.url)
      span.setAttribute('http.route', route)
      span.updateName(`${request.method} ${route}`)
    }
  })
  app.addHook('onResponse', async (request, reply) => {
    if (PROBE_PATHS.has(request.url.split('?')[0] ?? '')) return
    metrics.observeRequest(request.method, request.url, reply.statusCode, reply.elapsedTime / 1000)
  })
  // auth 接口写的 Cookie 在发送响应前统一加到 Set-Cookie；顺带补 Server-Timing
  // 例外（S2）：/v1/auth/* 与 /v1/device-auth/* 不发 Server-Timing——这两类接口
  // 「账号存在与否」的 db 耗时有系统性差异（多查一行/少查一行），把耗时写进
  // 响应头等于给账号枚举留了弱信号；排查慢请求用日志与追踪，不靠这两个前缀。
  app.addHook('onSend', async (request, reply, payload) => {
    const list = outgoingCookies.get(request)
    if (list?.length) reply.header('set-cookie', list)
    const path = request.url.split('?')[0] ?? ''
    const timingExcluded = path.startsWith('/v1/auth/') || path.startsWith('/v1/device-auth/')
    const timing = currentRequestTiming()
    if (timing && !timingExcluded)
      reply.header(
        'server-timing',
        serverTimingHeader(timing, performance.now() - timing.startedAt),
      )
    return payload
  })

  await healthRoutes(app, options.readinessChecks ?? [])

  // Prometheus 抓取端点：不进 /v1（不是业务接口，不走契约与会话）
  app.get('/metrics', { logLevel: 'warn' }, async (request, reply) => {
    if (metricsToken) {
      const header = request.headers.authorization ?? ''
      if (!header.startsWith('Bearer ') || !sameToken(header.slice(7), metricsToken))
        return reply.code(401).send({ code: 'UNAUTHENTICATED', message: '需要指标令牌' })
    }
    return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics())
  })
  // SSE 连接的底层套接字：结束推送后 1 秒还没断开的直接销毁（客户端已走、生成器卡在 yield 等情况），
  // 保证 app.close() 不会被长连接一直挡住；其他请求仍按 Fastify 默认的优雅关闭处理
  const streamSockets = new Set<import('node:net').Socket>()
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/v1/realtime/stream')) return
    const socket = request.raw.socket
    streamSockets.add(socket)
    socket.once('close', () => streamSockets.delete(socket))
  })
  app.addHook('preClose', async () => {
    for (const end of [...openStreams]) end()
    const until = Date.now() + 1000
    while (streamSockets.size > 0 && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 20))
    for (const socket of streamSockets) socket.destroy()
    streamSockets.clear()
  })

  const router = createRouter({
    system: { serviceName: config.serviceName, version: options.version ?? config.version },
    systemDeps: { countClientError: (kind) => metrics.clientErrors.inc({ kind }) },
    brain: options.brain,
    projects: options.projects ?? new InMemoryProjectRepository(seedProjects()),
    projectCopy: options.projectCopy,
    spaces: options.spaces ?? new InMemorySpaceRepository(),
    spaceEditor: options.spaceEditor,
    poiEditor: options.poiEditor,
    poiIcons: options.poiIcons,
    routeNetwork: options.routeNetwork,
    spaceOperations: options.spaceOperations,
    routeRecompute: options.routeRecompute,
    devices: options.devices ?? new InMemoryDeviceRepository(),
    deviceFleet: options.deviceFleet,
    releases: options.releases,
    notices: options.notices,
    publish: options.publish,
    insight: options.insight,
    health: options.health,
    takeaways: options.takeaways,
    devicePreview: options.devicePreview,
    deviceGuards: options.deviceGuards ?? new MemoryDeviceGuards(),
    assets: options.assets ?? new InMemoryAssetRepository(),
    storage: options.storage ?? new MemoryObjectStorage(),
    auth: options.auth,
    directory: options.directory,
    notifications: options.notifications ?? new InMemoryNotificationRepository(),
    realtime: options.realtime,
    content: options.content,
    importer: options.importer,
    voice: options.voice,
    media: options.media,
    mediaUploads: options.mediaUploads,
    knowledge: options.knowledge,
    customize: options.customize,
    brand: options.brand,
    phrasebook: options.phrasebook,
    speechTranslate: options.speechTranslate,
    platform: options.platform,
    assist: options.assist,
    ai: options.ai,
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

  // 终端下载内容包：签名链接 + Range 续传，流式输出（不经 oRPC、不要会话）
  if (options.artifactDownloads) registerArtifactDownloads(app, options.artifactDownloads)
  // 终端截屏原图：签名 PUT 上传、后台签名 GET 查看
  if (options.screenshotUploads) registerScreenshotUploads(app, options.screenshotUploads)
  // 素材分片上传：后台浏览器的原始字节 PUT，走会话鉴权与权限点
  if (options.mediaUploads) {
    const resolveRawPrincipal = async (request: FastifyRequest): Promise<Principal | null> => {
      if (options.resolvePrincipal) return options.resolvePrincipal(request)
      if (!options.auth) return null
      const token = parseCookies(request.headers.cookie).get(SESSION_COOKIE)
      const session = await options.auth.resolve(token)
      return session?.principal ?? null
    }
    registerMediaUploads(app, {
      service: options.mediaUploads,
      resolvePrincipal: resolveRawPrincipal,
    })
  }
  // 扫码带走的文件（mp3、封面、底图 PMTiles）：按短链放行、Range、流式（不经 oRPC、不要会话）
  if (options.takeaways)
    registerTakeawayFiles(app, {
      service: options.takeaways,
      storage: options.storage ?? new MemoryObjectStorage(),
      guards: options.deviceGuards ?? new MemoryDeviceGuards(),
    })

  // 终端网页预览的文件（底图、讲解、图片）：签名放行、Range（不经 oRPC）
  if (options.devicePreview) registerDevicePreviewFiles(app, options.devicePreview)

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

      // 登录后的请求：之后每一行日志（含请求完成日志）都带租户与用户
      if (principal) {
        const child = request.log.child({
          tenant_id: principal.tenantId,
          user_id: principal.userId,
        })
        request.log = child
        reply.log = child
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
      const { matched } = await auditScope.run({ onBehalf: principal?.onBehalf === true }, () =>
        handler.handle(request, reply, { context }),
      )
      if (!matched) {
        await reply
          .code(404)
          .send({ defined: false, code: 'NOT_FOUND', status: 404, message: '接口不存在' })
      }
    })
  })

  return app
}
