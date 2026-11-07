import { pino } from 'pino'
import { buildApp } from './app.js'
import { LogMessageChannel, UnconfiguredMessageChannel } from './auth/channel.js'
import { Directory } from './auth/directory.js'
import { AuthService } from './auth/service.js'
import { loadConfig } from './config.js'
import { createInfrastructure, realtimeChannel } from './infra/infrastructure.js'
import { loadPublicKey, readLicenseFile } from './license/license.js'
import { PgAssetRepository } from './modules/content/repository.pg.js'
import { PgDeviceRepository } from './modules/device/repository.pg.js'
import { Notifier, PgNotifyDirectory } from './modules/notification/notifier.js'
import { PgNotificationRepository } from './modules/notification/repository.pg.js'
import { PgProjectRepository } from './modules/project/repository.pg.js'
import { PgSpaceRepository } from './modules/space/repository.pg.js'
import { loggerOptions } from './observability/logging.js'

const config = loadConfig()
const logger = pino(loggerOptions(config.logLevel, config.serviceName, config.version))
const infra = createInfrastructure(config, logger)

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

const assets = new PgAssetRepository(infra.db)
const auth = new AuthService({
  db: infra.db,
  secret: config.authSecret,
  adminUrl: config.adminUrl,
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

const app = await buildApp({
  auth,
  directory: new Directory(infra.db, auth),
  loggerInstance: logger,
  projects: new PgProjectRepository(infra.db),
  spaces: new PgSpaceRepository(infra.db, assets),
  devices: new PgDeviceRepository(infra.db),
  assets,
  notifications,
  realtime: infra.realtime,
  storage: infra.storage,
  idempotency: infra.idempotency,
  readinessChecks: infra.readinessChecks,
  metricsSources: infra.metricsSources,
})

const shutdown = async (signal: string) => {
  app.log.info({ signal }, '收到退出信号，正在关闭')
  await app.close()
  await infra.close()
  process.exit(0)
}
process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

try {
  if (config.runWorkers) await infra.startWorkers(app.log)
  await app.listen({ host: config.host, port: config.port })
} catch (error) {
  app.log.fatal({ err: error }, '启动失败')
  await infra.close().catch(() => {})
  process.exit(1)
}
