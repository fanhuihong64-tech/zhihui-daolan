import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { withDatabaseName } from './env.ts'
import { loadMigrations, type Migration, Migrator, type MigratorLogger } from './migrator.ts'
import { ensureRolesExist } from './roles.ts'
import { seedDemoData } from './seed.ts'
import { diffSnapshots, type SchemaSnapshot, takeSnapshot } from './snapshot.ts'

export class RollbackCheckError extends Error {
  readonly diff: string[]

  constructor(message: string, diff: string[]) {
    super(`${message}\n${diff.join('\n')}`)
    this.name = 'RollbackCheckError'
    this.diff = diff
  }
}

function assertSame(expected: SchemaSnapshot, actual: SchemaSnapshot, what: string) {
  const diff = diffSnapshots(expected, actual)
  if (diff.length) throw new RollbackCheckError(`${what}：结构不一致`, diff)
}

/**
 * 迁移可回滚检查（M0 计划 §7、验收标准 3）：在一个临时库上
 * 1. 逐条：升级 → 快照 → 回退 → 必须回到上一条的快照 → 再升级 → 必须与刚才的快照一致
 * 2. 整体：写入种子数据 → 全部回退 → 必须回到空库 → 全部再升级 → 必须与整体升级后一致
 * 结束后删除临时库。需要管理账号（能建库、建扩展）。
 */
export async function checkRollback(options: {
  adminUrl: string
  migrations?: readonly Migration[]
  log?: MigratorLogger
  keepDatabase?: boolean
}): Promise<{ database: string; migrations: string[] }> {
  const log = options.log ?? { info() {} }
  const migrations = options.migrations ?? (await loadMigrations())
  const database = `zhijing_rollback_check_${randomBytes(4).toString('hex')}`

  const admin = new pg.Client({ connectionString: options.adminUrl })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(database)}`)
  log.info(`临时库 ${database}`)
  try {
    await ensureRolesExist(admin)
    const client = new pg.Client({
      connectionString: withDatabaseName(options.adminUrl, database),
      options: '-c TimeZone=UTC',
    })
    await client.connect()
    try {
      const migrator = new Migrator(client, migrations, log)
      const empty = await takeSnapshot(client)
      let previous = empty
      for (const migration of migrations) {
        await migrator.up({ steps: 1 })
        const upgraded = await takeSnapshot(client)
        await migrator.down({ steps: 1 })
        assertSame(previous, await takeSnapshot(client), `回退 ${migration.tag} 后`)
        await migrator.up({ steps: 1 })
        assertSame(upgraded, await takeSnapshot(client), `再次升级 ${migration.tag} 后`)
        previous = upgraded
      }
      const full = previous
      await seedDemoData(client)
      log.info('已写入种子数据，开始整体回退')
      await migrator.down({ all: true })
      assertSame(empty, await takeSnapshot(client), '整体回退后（应回到空库）')
      await migrator.up()
      assertSame(full, await takeSnapshot(client), '整体再升级后')
    } finally {
      await client.end()
    }
  } finally {
    if (!options.keepDatabase) {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(database)} WITH (FORCE)`)
    }
    await admin.end()
  }
  return { database, migrations: migrations.map((m) => m.tag) }
}
