import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type DatabaseEnv, loadDatabaseEnv } from '@zhijing/db'

/**
 * 服务版本默认值（R8 返工）：版本号唯一来源是仓库根 package.json（与后台构建回退
 * 同一处，见 docs/版本与发布规范.md）。生产由 compose 注入 APP_VERSION；没注入时
 * 读 package.json 并加 -dev 后缀，免得未发版构建冒充正式版。src 与 dist 里的
 * 本文件都在 apps/api 下一层，相对路径一致；读不到（镜像里没带）退回 'dev'。
 */
export function defaultServiceVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
    ) as { version?: string }
    return pkg.version ? `${pkg.version}-dev` : 'dev'
  } catch {
    return 'dev'
  }
}

/** 运行配置，全部来自环境变量（十二要素）。 */
export interface ApiConfig {
  host: string
  port: number
  logLevel: string
  env: 'development' | 'test' | 'production'
  serviceName: string
  version: string
  /** 数据库连接（应用 / 投递 / 管理三个账号）。开发环境有默认值；生产必须显式配置。 */
  database: DatabaseEnv
  redisUrl: string
  /** 对象存储相关环境变量（STORAGE_DRIVER、STORAGE_DIR、S3_*），交给 @zhijing/storage 解析 */
  storageEnv: NodeJS.ProcessEnv
  /** 加密 TOTP 密钥等用的服务端密钥（AUTH_SECRET，≥32 位）。生产必须配置；开发缺省时用进程内随机值 */
  authSecret: string
  /** 后台网站地址（找回密码、邀请链接用） */
  adminUrl: string
  /** 部署形态：saas（默认，多租户总后台）| private（客户内网私有化，需离线许可证） */
  deployMode: 'saas' | 'private'
  /** /metrics 访问令牌（METRICS_TOKEN）；不配置时不校验，只应在内网暴露 */
  metricsToken: string | undefined
  /** 私有化许可证文件路径与验签公钥（LICENSE_FILE、LICENSE_PUBLIC_KEY） */
  licenseFile: string | undefined
  licensePublicKey: string | undefined
  /** 是否在本进程运行 Outbox 投递器与 pg-boss 消费者（多实例时可只让部分实例跑） */
  runWorkers: boolean
  /** 下发开始提示 rollout.notice 开关（ZJ_ROLLOUT_NOTICE，默认开；设 0 时只发 updateContent.notice） */
  rolloutNotice: boolean
  /** 设备访问令牌签名私钥（Ed25519 PKCS#8 PEM 或其 base64，DEVICE_TOKEN_PRIVATE_KEY）；开发缺省时启动生成临时密钥 */
  deviceTokenPrivateKey: string | undefined
  /** 签名密钥 ID（DEVICE_TOKEN_KID，默认 k1），网关按它选公钥 */
  deviceTokenKid: string
  /** 设备网关对外地址（DEVICE_GATEWAY_URL，如 wss://gw.example.com/v1/device/connect） */
  deviceGatewayUrl: string | null
  /** 平台内容包签名种子（Ed25519 32 字节 base64，ZJ_PACKAGE_SIGNING_SEED）或密钥文件路径（ZJ_PACKAGE_SIGNING_KEY_FILE，内容为同样的 base64） */
  packageSigningSeed: string | undefined
  packageSigningKeyFile: string | undefined
  /** api 对终端可达的地址（API_PUBLIC_URL），用来拼内容包下载链接；默认 http://127.0.0.1:<PORT> */
  apiPublicUrl: string
  /** 扫码带走 H5 的公网地址（H5_PUBLIC_URL），二维码里是 <它>/t/<token>；默认与 API_PUBLIC_URL 相同（同域部署，/t/ 由 h5 静态服务承接） */
  h5PublicUrl: string
  /** Edge 朗读边车地址（TTS_EDGE_URL，如 http://tts-edge:8790）；配置了就默认用 Edge 朗读合成讲解音频（免费 · 非官方接口） */
  ttsEdgeUrl: string | null
  /** 对外证书文件路径（CERT_FILE，PEM）；配置后系统状态页读它，否则对对外域名做 TLS 握手 */
  certFile: string | null
  /** 空间编辑操作记录保留天数（EDIT_OPERATION_RETENTION_DAYS，默认 30） */
  editOperationRetentionDays: number
  /** 每个空间只保留最近多少条操作记录（EDIT_OPERATION_KEEP_PER_SPACE，默认 100） */
  editOperationKeepPerSpace: number
}

const positiveInt = (value: string | undefined, fallback: number) => {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const nodeEnv =
    env.NODE_ENV === 'production' || env.NODE_ENV === 'test' ? env.NODE_ENV : 'development'
  if (nodeEnv === 'production') {
    for (const name of [
      'DATABASE_URL',
      'DATABASE_RELAY_URL',
      'REDIS_URL',
      'AUTH_SECRET',
    ] as const) {
      if (!env[name]) throw new Error(`生产环境必须配置 ${name}`)
    }
    if ((env.AUTH_SECRET ?? '').length < 32) throw new Error('AUTH_SECRET 至少 32 位')
    if (env.DEPLOY_MODE === 'private') {
      for (const name of ['LICENSE_FILE', 'LICENSE_PUBLIC_KEY'] as const) {
        if (!env[name]) throw new Error(`私有化部署（DEPLOY_MODE=private）必须配置 ${name}`)
      }
    }
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port: Number.parseInt(env.PORT ?? '3000', 10),
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'production' ? 'info' : 'debug'),
    env: nodeEnv,
    serviceName: 'zhijing-api',
    version: env.APP_VERSION ?? defaultServiceVersion(),
    database: loadDatabaseEnv(env),
    redisUrl: env.REDIS_URL || 'redis://localhost:6379',
    storageEnv: Object.fromEntries(
      Object.entries(env).filter(([key]) => key.startsWith('STORAGE_') || key.startsWith('S3_')),
    ),
    runWorkers: env.RUN_WORKERS !== 'false',
    rolloutNotice: env.ZJ_ROLLOUT_NOTICE !== '0',
    deployMode: env.DEPLOY_MODE === 'private' ? 'private' : 'saas',
    metricsToken: env.METRICS_TOKEN || undefined,
    licenseFile: env.LICENSE_FILE || undefined,
    licensePublicKey: env.LICENSE_PUBLIC_KEY || undefined,
    authSecret: env.AUTH_SECRET || randomBytes(32).toString('hex'),
    adminUrl: env.ADMIN_URL || 'http://localhost:5173',
    deviceTokenPrivateKey: env.DEVICE_TOKEN_PRIVATE_KEY || undefined,
    deviceTokenKid: env.DEVICE_TOKEN_KID || 'k1',
    deviceGatewayUrl: env.DEVICE_GATEWAY_URL || null,
    packageSigningSeed: env.ZJ_PACKAGE_SIGNING_SEED || undefined,
    packageSigningKeyFile: env.ZJ_PACKAGE_SIGNING_KEY_FILE || undefined,
    apiPublicUrl: env.API_PUBLIC_URL || `http://127.0.0.1:${env.PORT || 3000}`,
    h5PublicUrl: env.H5_PUBLIC_URL || env.API_PUBLIC_URL || `http://127.0.0.1:${env.PORT || 3000}`,
    ttsEdgeUrl: env.TTS_EDGE_URL?.trim() || null,
    certFile: env.CERT_FILE?.trim() || null,
    editOperationRetentionDays: positiveInt(env.EDIT_OPERATION_RETENTION_DAYS, 30),
    editOperationKeepPerSpace: positiveInt(env.EDIT_OPERATION_KEEP_PER_SPACE, 100),
  }
}
