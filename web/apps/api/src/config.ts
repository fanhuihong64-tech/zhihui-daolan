/** 运行配置，全部来自环境变量（十二要素）。 */
export interface ApiConfig {
  host: string
  port: number
  logLevel: string
  env: 'development' | 'test' | 'production'
  serviceName: string
  version: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const nodeEnv =
    env.NODE_ENV === 'production' || env.NODE_ENV === 'test' ? env.NODE_ENV : 'development'
  return {
    host: env.HOST ?? '0.0.0.0',
    port: Number.parseInt(env.PORT ?? '3000', 10),
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'production' ? 'info' : 'debug'),
    env: nodeEnv,
    serviceName: 'zhijing-api',
    version: env.APP_VERSION ?? '0.1.0',
  }
}
