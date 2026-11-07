/**
 * 数据库连接配置（环境变量）。三个账号各司其职：
 * - DATABASE_ADMIN_URL：迁移与种子数据（开发/CI 为超级用户，需能建扩展、建角色）
 * - DATABASE_URL：应用（zhijing_app，非超级用户、无 BYPASSRLS → RLS 生效）
 * - DATABASE_RELAY_URL：Outbox 投递器与 pg-boss（zhijing_relay，可跨租户读 outbox，拥有 pgboss schema）
 * 默认值与 infra/compose/dev.yml 一致，本地开箱即用；生产必须显式配置。
 */
export interface DatabaseEnv {
  adminUrl: string
  appUrl: string
  relayUrl: string
}

export const DEFAULT_DATABASE_ENV: DatabaseEnv = {
  adminUrl: 'postgres://zhijing:zhijing@localhost:5432/zhijing',
  appUrl: 'postgres://zhijing_app:zhijing_app@localhost:5432/zhijing',
  relayUrl: 'postgres://zhijing_relay:zhijing_relay@localhost:5432/zhijing',
}

export function loadDatabaseEnv(env: NodeJS.ProcessEnv = process.env): DatabaseEnv {
  return {
    adminUrl: env.DATABASE_ADMIN_URL || DEFAULT_DATABASE_ENV.adminUrl,
    appUrl: env.DATABASE_URL || DEFAULT_DATABASE_ENV.appUrl,
    relayUrl: env.DATABASE_RELAY_URL || DEFAULT_DATABASE_ENV.relayUrl,
  }
}

/** 把连接串换到另一个库名（测试、回滚检查用临时库）。 */
export function withDatabaseName(url: string, database: string): string {
  const parsed = new URL(url)
  parsed.pathname = `/${database}`
  return parsed.toString()
}
