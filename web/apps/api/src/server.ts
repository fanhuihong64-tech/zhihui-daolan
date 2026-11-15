import { hostname } from 'node:os'
import { createAiRegistry } from '@zhijing/ai'
import { ASSIST_ESCALATE_SECONDS } from '@zhijing/contract'
import { QUEUES } from '@zhijing/db'
import { DEFAULT_STORAGE_DIR } from '@zhijing/storage'
import { pino } from 'pino'
import { buildApp } from './app.js'
import { LogMessageChannel, UnconfiguredMessageChannel } from './auth/channel.js'
import { Directory } from './auth/directory.js'
import { AuthService } from './auth/service.js'
import { BRAIN_TASK_BY_KEY, type BrainTask } from './brain/registry.js'
import { BrainService } from './brain/service.pg.js'
import { type BrainRedis, JobTracker } from './brain/tracking.js'
import { loadConfig } from './config.js'
import {
  createInfrastructure,
  duplicateRedisClient,
  realtimeChannel,
} from './infra/infrastructure.js'
import { loadPublicKey, readLicenseFile } from './license/license.js'
import { AiStatusService } from './modules/ai/service.pg.js'
import { InAppAssistChannel, UnconfiguredAssistChannel } from './modules/assist/channels.js'
import { loadIceConfig } from './modules/assist/ice.js'
import { AssistService } from './modules/assist/service.pg.js'
import { ContentImporter } from './modules/content/importer.pg.js'
import { PgAssetRepository } from './modules/content/repository.pg.js'
import { TestToneProvider } from './modules/content/test-tone.js'
import { ContentService } from './modules/content/texts.pg.js'
import { RedisRateLimiter, VoiceService } from './modules/content/voice.pg.js'
import { BrandService } from './modules/customize/brand.pg.js'
import { CustomizeService } from './modules/customize/service.pg.js'
import { RedisDeviceBus } from './modules/device/bus.js'
import { DeviceFleetService } from './modules/device/fleet.pg.js'
import { RedisDeviceGuards } from './modules/device/limits.js'
import { PgDeviceRepository } from './modules/device/repository.pg.js'
import { DeviceTokenSigner } from './modules/device/tokens.js'
import { UplinkConsumer, UplinkProcessor } from './modules/device/uplink.js'
import { UploadSigner } from './modules/device/uploads.js'
import { DevicePreviewService } from './modules/device-preview/service.pg.js'
import { HealthService } from './modules/health/service.pg.js'
import { InsightService } from './modules/insight/service.pg.js'
import { createEmbeddingProvider } from './modules/knowledge/embedding.js'
import { KnowledgeService } from './modules/knowledge/service.pg.js'
import { MediaLibrary } from './modules/media/library.pg.js'
import { MediaUploads } from './modules/media/uploads.pg.js'
import { Notifier, PgNotifyDirectory } from './modules/notification/notifier.js'
import { PgNotificationRepository } from './modules/notification/repository.pg.js'
import { PhrasebookService } from './modules/phrasebook/service.pg.js'
import { CertificateMonitor } from './modules/platform/certificate.js'
import { PlatformService } from './modules/platform/service.pg.js'
import { PgProjectCopyService } from './modules/project/copy.pg.js'
import { PgProjectRepository } from './modules/project/repository.pg.js'
import { DownloadSigner } from './modules/release/downloads.js'
import { NoticeService } from './modules/release/notices.pg.js'
import { PublishService } from './modules/release/publish.pg.js'
import { ReleaseService } from './modules/release/service.pg.js'
import { loadSigningKey } from './modules/release/signing.js'
import { SpaceEditor } from './modules/space/editor.pg.js'
import { SpaceOperations } from './modules/space/operations.pg.js'
import { PoiEditor } from './modules/space/poi-editor.pg.js'
import { PoiIconLibrary } from './modules/space/poi-icons.pg.js'
import { PgSpaceRepository } from './modules/space/repository.pg.js'
import { RouteNetworkEditor } from './modules/space/route-network.pg.js'
import {
  type RouteRecomputeJob,
  RouteRecomputeService,
} from './modules/space/route-recompute.pg.js'
import { TakeawayService } from './modules/takeaway/service.pg.js'
import { SpeechTranslateService } from './modules/translate/service.pg.js'
import { loggerOptions } from './observability/logging.js'

const config = loadConfig()
const logger = pino(loggerOptions(config.logLevel, config.serviceName, config.version))
const infra = createInfrastructure(config, logger)
const instanceName = `${hostname()}-${process.pid}`
const processStartedAt = Date.now()
const jobTracker = new JobTracker({
  instance: instanceName,
  redis: infra.redis as unknown as BrainRedis,
  log: logger,
})
function taskOf(key: string): BrainTask {
  const task = BRAIN_TASK_BY_KEY.get(key)
  if (!task) throw new Error(`后台任务没有登记：${key}`)
  return task
}
/** 许可证设备额度（私有化）；SaaS 暂不限（套餐额度随商务模块） */
let licensedDevices: number | null = null

// 私有化：启动时验一次许可证，之后每次 /readyz 重新读文件（换证不用重启）。
// 签名不对或读不到 → 未就绪；过期只告警不摘流量（到期降级策略 M1 定）。
if (config.deployMode === 'private' && config.licenseFile && config.licensePublicKey) {
  const publicKey = loadPublicKey(config.licensePublicKey)
  const licenseFile = config.licenseFile
  const first = await readLicenseFile(licenseFile, publicKey)
  if (first.status === 'valid')
    logger.info(
      {
        licenseId: first.license.licenseId,
        licensee: first.license.licensee,
        expiresAt: first.license.expiresAt,
        maxTenants: first.license.maxTenants,
        maxDevices: first.license.maxDevices,
      },
      '许可证有效',
    )
  if (first.status === 'valid' || first.status === 'expired')
    licensedDevices = first.license.maxDevices
  else logger.error({ license: first }, '许可证无效或已过期')
  infra.readinessChecks.push({
    name: 'license',
    check: async () => {
      const result = await readLicenseFile(licenseFile, publicKey)
      if (result.status === 'expired')
        logger.warn({ expiresAt: result.license.expiresAt }, '许可证已过期')
      else if (result.status !== 'valid')
        throw new Error(result.status === 'invalid' ? result.reason : '许可证尚未生效')
    },
  })
}

// 设备令牌签名密钥：生产必须配置（多实例共用、重启不失效）；开发缺省时生成临时密钥，并把公钥打出来给网关配置
const signer = config.deviceTokenPrivateKey
  ? DeviceTokenSigner.fromEnv(config.deviceTokenPrivateKey, config.deviceTokenKid)
  : DeviceTokenSigner.ephemeral(config.deviceTokenKid)
if (!config.deviceTokenPrivateKey) {
  // 生产也不阻断启动（未启用设备网关的部署照常运行），但设备令牌在重启或多实例间不通用
  ;(config.env === 'production' ? logger.error.bind(logger) : logger.warn.bind(logger))(
    { gatewayPublicKeys: `${signer.kid}:${signer.publicKeyRaw()}` },
    '未配置 DEVICE_TOKEN_PRIVATE_KEY，已生成临时设备令牌密钥（重启后设备需重新换令牌）；网关 GATEWAY_TOKEN_PUBLIC_KEYS 设为上面的值',
  )
}
// 截屏原图签名链接：终端 PUT 到 api 同域（API_PUBLIC_URL），后台查看也走这里
const screenshotSigner = new UploadSigner(config.authSecret, config.apiPublicUrl)
const deviceFleet = new DeviceFleetService({
  db: infra.db,
  signer,
  bus: new RedisDeviceBus(infra.redis),
  deviceQuota: async () => licensedDevices,
  gatewayUrl: config.deviceGatewayUrl,
  adminUrl: config.adminUrl,
  uploads: screenshotSigner,
})

const assets = new PgAssetRepository(infra.db)
const auth = new AuthService({
  db: infra.db,
  secret: config.authSecret,
  adminUrl: config.adminUrl,
  // 登录限流与 TOTP 防重放记 Redis，多实例共享
  redis: infra.redis,
  // 开发环境：找回密码与邀请链接写日志；生产接入短信 / 邮件前不发送
  channel:
    config.env === 'production'
      ? new UnconfiguredMessageChannel(logger)
      : new LogMessageChannel(logger),
})
const notifications = new PgNotificationRepository(infra.db)
// 领域事件 → 通知（pg-boss 消费，至少一次；按 event_id + user_id 去重），写入后在实时频道发信号
const notifier = new Notifier(
  notifications,
  new PgNotifyDirectory(infra.db),
  async (tenantId, rows) => {
    if (infra.redis.isReady)
      await infra.redis.publish(
        realtimeChannel(tenantId),
        JSON.stringify({ kind: 'notification', rows }),
      )
  },
)
for (const type of Notifier.EVENT_TYPES) infra.events.on(type, notifier.handle)

// 现场求助：站内通知通道（与通知同一个实时频道信号）；短信、微信只留接口不接（UnconfiguredAssistChannel）
const notifySignal = async (
  tenantId: string,
  rows: { id: string; userId: string; category: 'device' | 'release' | 'system' | 'audit' }[],
) => {
  if (infra.redis.isReady)
    await infra.redis.publish(
      realtimeChannel(tenantId),
      JSON.stringify({ kind: 'notification', rows }),
    )
}
const assist = new AssistService({
  db: infra.db,
  bus: new RedisDeviceBus(infra.redis),
  directory: new PgNotifyDirectory(infra.db),
  channels: [
    new InAppAssistChannel(notifications, notifySignal),
    new UnconfiguredAssistChannel('sms'),
    new UnconfiguredAssistChannel('wechat'),
  ],
  scheduleEscalation: async (job) => {
    await infra.boss.send(QUEUES.assistEscalate, job, {
      startAfter: ASSIST_ESCALATE_SECONDS,
      singletonKey: job.requestId,
    })
  },
  log: logger,
  // 通话：TURN 共享密钥只在内存里；终端信令经实时频道只推给接单人
  ice: loadIceConfig(process.env),
  publishSignal: async (message) => {
    if (infra.redis.isReady)
      await infra.redis.publish(realtimeChannel(message.tenantId), JSON.stringify(message))
  },
})

const projects = new PgProjectRepository(infra.db)
const projectCopy = new PgProjectCopyService(infra.db)
const spaceRepository = new PgSpaceRepository(infra.db, assets)
const spaceEditor = new SpaceEditor({
  db: infra.db,
  storage: infra.storage,
  assets,
  spaces: spaceRepository,
  projects,
})
const poiEditor = new PoiEditor({ db: infra.db, assets, spaces: spaceEditor })
const poiIcons = new PoiIconLibrary({
  db: infra.db,
  storage: infra.storage,
  assets,
  spaces: spaceEditor,
})
const routeNetwork = new RouteNetworkEditor({ db: infra.db, spaces: spaceEditor })
// 空间编辑操作记录与撤回（二期 2C）：点位 / 设备位移动、批量移动、增删与关键字段修改
const spaceOperations = new SpaceOperations({ db: infra.db, spaces: spaceEditor })
// 路网自动重算（B3-3）：设备位 / 点位挪动、路网保存后按空间去抖排队；worker 只在跑 worker 的实例上消费
const routeRecompute = new RouteRecomputeService({
  db: infra.db,
  spaces: spaceEditor,
  network: routeNetwork,
  redis: infra.redis,
  log: logger,
})
const enqueueRouteRecompute = async (job: RouteRecomputeJob) => {
  await infra.boss.send(QUEUES.routeRecompute, job, {
    singletonKey: job.spaceId,
    startAfter: 2,
  })
}
routeRecompute.setEnqueuer(enqueueRouteRecompute)
// 设备位挪了（事件里带了 spaceId）：位置是路网入口的主人，排一次重挂
infra.events.on('device.slot.updated', async (event) => {
  const payload = event.payload as { spaceId?: string }
  if (!payload.spaceId) return
  await routeRecompute.enqueue({
    tenantId: event.tenantId,
    spaceId: payload.spaceId,
    trigger: 'slot_moved',
  })
})
// 点位改了（含坐标）：同样排一次；点位文本改动由 2 秒防抖合并，重算时没有漂移就只记摘要
infra.events.on('space.poi.changed', async (event) => {
  const payload = event.payload as { spaceId: string; change: string }
  if (payload.change === 'deleted') return
  await routeRecompute.enqueue({
    tenantId: event.tenantId,
    spaceId: payload.spaceId,
    trigger: 'poi_moved',
  })
})
// 路网保存：系统自动重挂（actorUserId 为 null）不再触发自己，避免空转
infra.events.on('space.route.changed', async (event) => {
  const payload = event.payload as { spaceId: string; actorUserId: string | null }
  if (!payload.actorUserId) return
  await routeRecompute.enqueue({
    tenantId: event.tenantId,
    spaceId: payload.spaceId,
    trigger: 'route_saved',
  })
})
// 多语言内容、介绍表导入、语音、媒体库（M2 I4）
const content = new ContentService({ db: infra.db, projects })
const media = new MediaLibrary({ db: infra.db, storage: infra.storage, content })
const mediaUploads = new MediaUploads({
  db: infra.db,
  storage: infra.storage,
  content,
  media,
})
const importer = new ContentImporter({ db: infra.db, storage: infra.storage, content, media })
// 视频转 H.264 1080p：上传时判定要转的入队，worker 里串行转（进度写库，后台面板轮询）
if (config.runWorkers) {
  media.enqueueTranscode = async (job) => {
    await infra.boss.send(QUEUES.mediaTranscode, job, { singletonKey: job.mediaId })
  }
  // 缩略图派生：上传完成立即返回，worker 里一次解码出三档 WebP（卡片先显示「正在生成缩略图」）
  media.enqueueDerive = async (job) => {
    await infra.boss.send(QUEUES.mediaDerive, job, { singletonKey: job.mediaId })
  }
}
// 知识库（M2 I5）：没配置 EMBEDDING_BASE_URL / EMBEDDING_MODEL 时只用关键词检索
const knowledge = new KnowledgeService({
  db: infra.db,
  storage: infra.storage,
  projects,
  routes: routeNetwork,
  embedding: createEmbeddingProvider(),
  log: logger,
})
const voice = new VoiceService({
  db: infra.db,
  storage: infra.storage,
  content,
  limiter: new RedisRateLimiter(infra.redis as never),
  // 讲解音频只用 Edge 朗读边车（TTS_EDGE_URL）；没配时没有可用的语音提供方
  edgeUrl: config.ttsEdgeUrl,
  // 端到端冒烟（CI 的 @release）：ZJ_TTS_TEST_TONE=1 时用 ffmpeg 测试音调代替真实提供方；生产环境忽略
  ...(process.env.ZJ_TTS_TEST_TONE === '1' && config.env !== 'production'
    ? { testTone: true, factory: () => new TestToneProvider() }
    : {}),
})
// 导入入库后自动生成讲解：本批碰过的点位里缺音频的排队合成（免费 Edge；未配置时 generate 返回 unconfigured，钩子记 0）
importer.onApplied = async (actor, projectId, poiIds) => {
  const r = await voice.generate(actor, { projectId, mode: 'missing', poiIds })
  return r.outcome === 'queued' && r.job ? r.job.total : 0
}
voice.enqueue = async (items) => {
  for (const item of items)
    await infra.boss.send(
      QUEUES.ttsSynthesize,
      { tenantId: item.tenantId, itemId: item.itemId },
      { singletonKey: item.key },
    )
}
infra.events.on('content.voice.job_created', async (event) => {
  await voice.dispatchJob(event.tenantId, (event.payload as { jobId: string }).jobId)
})
// 常用短语库（实时语音翻译第一期）：音频与讲解音频走同一条 TTS 管线（VoiceService），每条一个队列任务
const phrasebook = new PhrasebookService({ db: infra.db, content, voice })
phrasebook.enqueue = async (items) => {
  for (const item of items)
    await infra.boss.send(
      QUEUES.phraseSynthesize,
      { tenantId: item.tenantId, textId: item.textId },
      { singletonKey: item.textId },
    )
}
infra.events.on('ai.phrasebook.audio_queued', async (event) => {
  await phrasebook.dispatch(event.tenantId, (event.payload as { textIds: string[] }).textIds)
})
// 语音翻译（第 2 步 提供方抽象）：生产登记表为空时一律走常用短语库；密钥与语音提供方同一把部署密钥
const speechTranslate = new SpeechTranslateService({
  db: infra.db,
  content,
  voice,
  phrasebook,
  secret: config.authSecret,
})
// 底图上传（Outbox 事件，与版本行同事务）→ 切片队列；切片在 worker 里串行跑
infra.events.on('space.basemap.uploaded', async (event) => {
  const payload = event.payload as { basemapId: string }
  await infra.boss.send(
    QUEUES.basemapTiles,
    { tenantId: event.tenantId, basemapId: payload.basemapId },
    { singletonKey: payload.basemapId },
  )
})

// 发布：平台签名私钥（终端内置对应公钥）。没配置时发布接口不可用（下发、查看历史照常）
const signingKey = await loadSigningKey(config, logger)
const downloads = new DownloadSigner(config.authSecret, config.apiPublicUrl)
const releaseService = new ReleaseService({
  db: infra.db,
  storage: infra.storage,
  fleet: deviceFleet,
  downloads,
  signingKey,
  enqueueBuild: async (job) => {
    await infra.boss.send(QUEUES.releaseBuild, job, { singletonKey: job.releaseId })
  },
  enqueueSchedule: async (job) => {
    await infra.boss.send(
      QUEUES.releaseSchedule,
      { tenantId: job.tenantId, scheduleId: job.scheduleId },
      {
        startAfter: job.scheduledAt,
        singletonKey: `${job.scheduleId}:${job.scheduledAt.toISOString()}`,
      },
    )
  },
  rolloutNotice: config.rolloutNotice,
  log: logger,
})
// R2：设备层输入一变（新建/挪动/删除/退役设备位、绑定/解绑）先重生成覆盖并对账，
// 其他设备的期望哈希变化时由 refreshDeviceLayers 统一重下
deviceFleet.setDeviceLayersChangedHook((info) =>
  releaseService.refreshDeviceLayers(info.tenantId, info.projectId),
)
// R4：换机时下发过户（激活事务内调用，只继承旧机当前生效的那一个目标）
deviceFleet.setDeviceReplacedHook((tx, info) =>
  releaseService.inheritOnReplace(tx, info.oldDeviceId, info.newDeviceId),
)
const publishService = new PublishService({ db: infra.db })
const noticeService = new NoticeService({ db: infra.db })
const insightService = new InsightService({ db: infra.db, log: logger })
const healthService = new HealthService({ db: infra.db })
/** AI 底层框架：默认不注册任何提供者（开关也默认关）；以后接模型、语音只在这里注册。 */
const aiRegistry = createAiRegistry()
// 知径智慧导览大脑（B3-4）：任务追踪、健康巡检、死信重投；巡检结果只存平台级
const brain = new BrainService({
  db: infra.db,
  redis: infra.redis as unknown as BrainRedis,
  storage: infra.storage,
  boss: infra.boss,
  tracker: jobTracker,
  notifications,
  directory: new PgNotifyDirectory(infra.db),
  tenants: () => deviceFleet.tenantsWithDevices(),
  options: {
    version: config.version,
    instance: instanceName,
    gatewayUrl: config.deviceGatewayUrl,
    signingConfigured: signingKey !== null,
    storageDir: config.storageEnv.STORAGE_DIR || DEFAULT_STORAGE_DIR,
    startedAt: processStartedAt,
  },
  signal: notifySignal,
  log: logger,
})

const app = await buildApp({
  auth,
  directory: new Directory(infra.db, auth),
  loggerInstance: logger,
  projects,
  projectCopy,
  spaces: spaceRepository,
  spaceEditor,
  poiEditor,
  poiIcons,
  routeNetwork,
  spaceOperations,
  routeRecompute,
  content,
  importer,
  voice,
  media,
  mediaUploads,
  knowledge,
  phrasebook,
  speechTranslate,
  devices: new PgDeviceRepository(infra.db),
  deviceFleet,
  releases: releaseService,
  notices: noticeService,
  publish: publishService,
  insight: insightService,
  health: healthService,
  customize: new CustomizeService({ db: infra.db, releases: releaseService }),
  brand: new BrandService({ db: infra.db, storage: infra.storage }),
  assist,
  ai: new AiStatusService({ db: infra.db, registry: aiRegistry }),
  platform: new PlatformService({
    db: infra.db,
    version: config.version,
    ttsEdgeUrl: config.ttsEdgeUrl,
    storageEnv: config.storageEnv,
    certificate: new CertificateMonitor({
      adminUrl: config.adminUrl,
      apiPublicUrl: config.apiPublicUrl,
      certFile: config.certFile,
    }),
    log: logger,
  }),
  artifactDownloads: { db: infra.db, storage: infra.storage, signer: downloads },
  screenshotUploads: { storage: infra.storage, signer: screenshotSigner },
  takeaways: new TakeawayService({
    db: infra.db,
    storage: infra.storage,
    signer,
    h5BaseUrl: config.h5PublicUrl,
  }),
  devicePreview: new DevicePreviewService({
    db: infra.db,
    storage: infra.storage,
    secret: config.authSecret,
  }),
  deviceGuards: new RedisDeviceGuards(infra.redis),
  assets,
  notifications,
  realtime: infra.realtime,
  storage: infra.storage,
  idempotency: infra.idempotency,
  readinessChecks: infra.readinessChecks,
  metricsSources: infra.metricsSources,
  brain,
  onMetrics: (metrics) => jobTracker.setMetrics(metrics.jobs),
})

// 上行消费（网关 → Redis 流）与设备定时维护：只在跑 worker 的实例上
// XREADGROUP 会阻塞，用独占连接（duplicate 必须带 error 监听，见 infra 的
// logRedisErrors——P3 返工五：无监听时 Redis 断线会把进程打崩）
const uplinkRedis = duplicateRedisClient(infra.redis, logger)
const uplink = new UplinkConsumer(
  uplinkRedis,
  new UplinkProcessor(
    deviceFleet,
    logger,
    [(tenantId, deviceId, ack) => releaseService.onCommandAck(tenantId, deviceId, ack)],
    {
      assist: async (tenantId, deviceId, payload, at) => {
        await assist.raise(tenantId, deviceId, payload, at)
      },
      signal: async (tenantId, deviceId, payload) => {
        await assist.deviceSignal(tenantId, deviceId, payload)
      },
      online: async (tenantId, deviceId) => {
        await assist.resync(tenantId, deviceId)
        // B3-5：设备刚上线，若有进行中的下发还没确认收到，补发一次「有新内容正在更新」
        await releaseService.notifyDeviceOnline(tenantId, deviceId)
      },
      usage: (tenantId, deviceId, batch) => insightService.ingestBatch(tenantId, deviceId, batch),
      noticeShown: async (tenantId, deviceId, rolloutId) => {
        await releaseService.onNoticeShown(tenantId, deviceId, rolloutId)
      },
    },
  ),
  `${hostname()}-${process.pid}`,
  logger,
)
let maintenanceTimer: NodeJS.Timeout | undefined
let tickTimer: NodeJS.Timeout | undefined
let patrolFallbackTimer: NodeJS.Timeout | undefined
let tickRunning = false
let lastPatrolAt = 0
async function startDeviceWorkers() {
  await uplinkRedis.connect()
  await uplink.start()
  // 精确推进节拍（I2）：排程下发到点开跑、自动重发退避到点派发，只走 release 的
  // 轻量 tick；60 秒维护循环做全量清扫。两者都有状态守卫，并发安全。
  tickTimer = setInterval(() => {
    if (tickRunning) return
    tickRunning = true
    void jobTracker
      .runSafely(taskOf('release-tick'), async () => {
        const tenants = await deviceFleet.tenantsWithDevices()
        await releaseService.tick(tenants)
      })
      .finally(() => {
        tickRunning = false
      })
  }, 1_000)
  maintenanceTimer = setInterval(() => {
    void jobTracker.runSafely(taskOf('device-maintenance'), async () => {
      const first = await deviceFleet.tenantsWithDevices()
      const r = await deviceFleet.maintain(first)
      if (r.expired || r.redelivered) logger.info(r, '设备维护完成')
      const tenants = await deviceFleet.tenantsWithDevices()
      await releaseService.maintain(tenants)
      // 求助超时升级的兜底（队列任务丢了、api 重启时）
      for (const t of tenants) await assist.escalateOverdue(t)
      const ins = await insightService.maintain(tenants)
      if (ins.recomputed || ins.cleaned) logger.info(ins, '数据统计汇总完成')
    })
  }, 60_000)
  logger.info('设备上行消费与维护已启动')
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, '收到退出信号，正在关闭')
  if (maintenanceTimer) clearInterval(maintenanceTimer)
  if (tickTimer) clearInterval(tickTimer)
  if (patrolFallbackTimer) clearInterval(patrolFallbackTimer)
  brain.close()
  await uplink.stop()
  if (uplinkRedis.isOpen) await uplinkRedis.close()
  await app.close()
  await infra.close()
  process.exit(0)
}
process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

try {
  if (config.runWorkers) {
    // Outbox 投递器与领域事件 / 维护队列也纳入运行追踪（B3-4）
    infra.setTrackRun((key, fn) => jobTracker.run(taskOf(key), fn))
    await infra.startWorkers(app.log, (key, fn) => jobTracker.run(taskOf(key), fn))
    await startDeviceWorkers()
    await infra.boss.work<{ tenantId: string; basemapId: string }>(
      QUEUES.basemapTiles,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('basemap-tiles'), async () => {
          const started = Date.now()
          const result = await spaceEditor.processBasemap(job.data.tenantId, job.data.basemapId)
          logger.info(
            { basemapId: job.data.basemapId, result, ms: Date.now() - started },
            '底图切片完成',
          )
        })
      },
    )
    // 现场求助超时升级：建单 60 秒后检查，仍待接则升级通知（并发安全，重复执行无副作用）
    await infra.boss.work<{ tenantId: string; requestId: string }>(
      QUEUES.assistEscalate,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('assist-escalate'), async () => {
          const escalated = await assist.escalate(job.data.tenantId, job.data.requestId)
          if (escalated)
            logger.info({ requestId: job.data.requestId }, '求助超时无人接，已升级通知')
        })
      },
    )
    // 讲解音频合成：一条一个任务；可重试错误抛出由 pg-boss 指数退避（队列配置见 @zhijing/db boss.ts）
    await infra.boss.work<{ tenantId: string; itemId: string }>(
      QUEUES.ttsSynthesize,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('tts-synthesize'), async () => {
          const attempt = ((job as { retryCount?: number }).retryCount ?? 0) + 1
          await voice.processItem(job.data.tenantId, job.data.itemId, attempt)
        })
      },
    )
    // 短语音频：同上，一条一个任务；可重试错误由 pg-boss 指数退避
    await infra.boss.work<{ tenantId: string; textId: string }>(
      QUEUES.phraseSynthesize,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('phrase-synthesize'), async () => {
          const attempt = ((job as { retryCount?: number }).retryCount ?? 0) + 1
          await phrasebook.processText(job.data.tenantId, job.data.textId, attempt)
        })
      },
    )
    await infra.boss.work<{ tenantId: string; mediaId: string }>(
      QUEUES.mediaTranscode,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('media-transcode'), async () => {
          const result = await media.transcode(job.data.tenantId, job.data.mediaId)
          logger.info({ mediaId: job.data.mediaId, result }, '视频转码结束')
        })
      },
    )
    await infra.boss.work<{ tenantId: string; mediaId: string }>(
      QUEUES.mediaDerive,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        const result = await media.deriveMedia(job.data.tenantId, job.data.mediaId)
        logger.info({ mediaId: job.data.mediaId, result }, '缩略图派生结束')
      },
    )
    await infra.boss.work<{ tenantId: string; releaseId: string }>(
      QUEUES.releaseBuild,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('release-build'), () =>
          releaseService.build(job.data.tenantId, job.data.releaseId),
        )
      },
    )
    // 定时发布：延时任务到点唤醒执行；未到期（改期）时服务会按新时间重新投递，维护循环另有兜底
    await infra.boss.work<{ tenantId: string; scheduleId: string }>(
      QUEUES.releaseSchedule,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('release-schedule'), () =>
          releaseService.executeDueSchedule(job.data.tenantId, job.data.scheduleId),
        )
      },
    )
    // 路网自动重算（B3-3）：CPU 活，单 worker 串行；同空间已去抖（入队时 singletonKey = spaceId）
    await infra.boss.work<RouteRecomputeJob>(
      QUEUES.routeRecompute,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return
        await jobTracker.run(taskOf('route-recompute'), () => routeRecompute.run(job.data))
      },
    )
    // 健康巡检（B3-4）：pg-boss 定时任务，5 分钟一次；多实例下由 schedule 保证单实例执行
    await infra.boss.schedule(QUEUES.healthPatrol, '*/5 * * * *')
    await infra.boss.work(QUEUES.healthPatrol, { batchSize: 1 }, async () => {
      await jobTracker.run(taskOf('health-patrol'), async () => {
        await brain.patrol()
        lastPatrolAt = Date.now()
      })
    })
    // 兜底：pg-boss 表丢失 / 队列不可用时，巡检本身也得被发现。
    // 10 分钟没有成功巡检就由进程直接跑一次（Redis 锁保证不会与定时任务重复）。
    patrolFallbackTimer = setInterval(() => {
      if (Date.now() - lastPatrolAt < 10 * 60_000) return
      void brain
        .patrol()
        .then((result) => {
          if (!result.skipped) lastPatrolAt = Date.now()
        })
        .catch((error: unknown) => logger.warn({ err: error }, '兜底巡检失败'))
    }, 5 * 60_000)
  }
  await app.listen({ host: config.host, port: config.port })
} catch (error) {
  app.log.fatal({ err: error }, '启动失败')
  await infra.close().catch(() => {})
  process.exit(1)
}
