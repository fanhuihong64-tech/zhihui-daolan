/**
 * 测试辅助：为每个测试文件建一个独立的临时库（已迁移到最新），用完删除。
 * 需要环境变量 TEST_DATABASE_ADMIN_URL（或 DATABASE_ADMIN_URL）指向一个能建库的管理账号；
 * 没有时 hasTestDatabase() 为 false，集成测试跳过——但设置了 REQUIRE_DB_TESTS=1（CI）时直接报错，不许静默跳过。
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { type DatabaseEnv, loadDatabaseEnv, withDatabaseName } from './env.ts'
import { setupDatabase } from './setup.ts'

export function testAdminUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.TEST_DATABASE_ADMIN_URL || env.DATABASE_ADMIN_URL || undefined
}

export function hasTestDatabase(env: NodeJS.ProcessEnv = process.env): boolean {
  const available = Boolean(testAdminUrl(env))
  if (!available && env.REQUIRE_DB_TESTS === '1') {
    throw new Error('REQUIRE_DB_TESTS=1 但没有配置 TEST_DATABASE_ADMIN_URL / DATABASE_ADMIN_URL')
  }
  return available
}

export interface TestDatabase extends DatabaseEnv {
  name: string
  drop(): Promise<void>
}

export async function createTestDatabase(
  options: { seed?: boolean; prefix?: string } = {},
): Promise<TestDatabase> {
  const adminUrl = testAdminUrl()
  if (!adminUrl) throw new Error('没有配置 TEST_DATABASE_ADMIN_URL / DATABASE_ADMIN_URL')
  const base = loadDatabaseEnv({ ...process.env, DATABASE_ADMIN_URL: adminUrl })
  const name = `${options.prefix ?? 'zhijing_test'}_${randomBytes(5).toString('hex')}`

  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)}`)
  } finally {
    await admin.end()
  }

  const env: DatabaseEnv = {
    adminUrl: withDatabaseName(base.adminUrl, name),
    appUrl: withDatabaseName(base.appUrl, name),
    relayUrl: withDatabaseName(base.relayUrl, name),
  }
  await setupDatabase(env, { seed: options.seed ?? false })

  return {
    ...env,
    name,
    async drop() {
      const client = new pg.Client({ connectionString: adminUrl })
      await client.connect()
      try {
        await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`)
      } finally {
        await client.end()
      }
    },
  }
}
