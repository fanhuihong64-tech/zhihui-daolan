import pg from 'pg'
import type { DatabaseEnv } from './env.ts'
import { loadMigrations, Migrator, type MigratorLogger } from './migrator.ts'
import { ensureRoles } from './roles.ts'
import { seedDemoData } from './seed.ts'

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

/** 确保角色 → 执行全部迁移 →（可选）种子数据。`pnpm db:setup` 与测试都走这里。 */
export async function setupDatabase(
  env: DatabaseEnv,
  options: { seed?: boolean; log?: MigratorLogger } = {},
): Promise<{ applied: string[] }> {
  return withAdminClient(env.adminUrl, async (client) => {
    await ensureRoles(client, { appUrl: env.appUrl, relayUrl: env.relayUrl })
    const migrator = new Migrator(client, await loadMigrations(), options.log)
    const applied = await migrator.up()
    if (options.seed) await seedDemoData(client)
    return { applied }
  })
}
