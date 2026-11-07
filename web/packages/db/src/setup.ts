import pg from 'pg'
import type { DatabaseEnv } from './env.ts'
import { loadMigrations, Migrator, type MigratorLogger } from './migrator.ts'
import { ensureRoles } from './roles.ts'
import { ensureDemoTenant, seedDemoData } from './seed.ts'

/** 用管理账号连一次库，执行 fn 后断开。 */
export async function withAdminClient<T>(adminUrl: string, fn: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: adminUrl, options: '-c TimeZone=UTC' })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/**
 * 确保角色 → 执行全部迁移 →（可选）演示租户 /（可选）测试夹具。`pnpm db:setup` 与测试都走这里。
 * - demoTenant：只建演示租户（开发库默认）
 * - seed：演示租户 + 占位项目（仅自动化测试）
 */
export async function setupDatabase(
  env: DatabaseEnv,
  options: { seed?: boolean; demoTenant?: boolean; log?: MigratorLogger } = {},
): Promise<{ applied: string[] }> {
  return withAdminClient(env.adminUrl, async (client) => {
    await ensureRoles(client, { appUrl: env.appUrl, relayUrl: env.relayUrl })
    const migrator = new Migrator(client, await loadMigrations(), options.log)
    const applied = await migrator.up()
    if (options.seed) await seedDemoData(client)
    else if (options.demoTenant) await ensureDemoTenant(client)
    return { applied }
  })
}
