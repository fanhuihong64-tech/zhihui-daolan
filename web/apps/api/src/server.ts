import { pino } from 'pino'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createInfrastructure } from './infra/infrastructure.js'
import { PgAssetRepository } from './modules/content/repository.pg.js'
import { PgDeviceRepository } from './modules/device/repository.pg.js'
import { PgProjectRepository } from './modules/project/repository.pg.js'
import { PgSpaceRepository } from './modules/space/repository.pg.js'

const config = loadConfig()
const logger = pino({ level: config.logLevel })
const infra = createInfrastructure(config, logger)

const assets = new PgAssetRepository(infra.db)
const app = await buildApp({
  loggerInstance: logger,
  projects: new PgProjectRepository(infra.db),
  spaces: new PgSpaceRepository(infra.db, assets),
  devices: new PgDeviceRepository(infra.db),
  assets,
  storage: infra.storage,
  idempotency: infra.idempotency,
  readinessChecks: infra.readinessChecks,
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
