/**
 * 数据库命令行（node 直接运行 TS）：
 *   node src/cli.ts setup              确保角色 + 迁移到最新 + 种子数据
 *   node src/cli.ts up [--to <tag>]    迁移到最新（或到某条为止）
 *   node src/cli.ts down [--steps N | --to <tag> | --all]   回退（默认一条）
 *   node src/cli.ts status             各迁移执行状态
 *   node src/cli.ts seed               写入演示数据（幂等）
 *   node src/cli.ts check-rollback     临时库上验证"升级 → 回退 → 再升级"
 * 连接串见 src/env.ts（DATABASE_ADMIN_URL / DATABASE_URL / DATABASE_RELAY_URL）。
 */
import { parseArgs } from 'node:util'
import { loadDatabaseEnv } from './env.ts'
import { loadMigrations, Migrator } from './migrator.ts'
import { ensureRoles } from './roles.ts'
import { checkRollback } from './rollback-check.ts'
import { seedDemoData } from './seed.ts'
import { setupDatabase, withAdminClient } from './setup.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    to: { type: 'string' },
    steps: { type: 'string' },
    all: { type: 'boolean' },
    'no-seed': { type: 'boolean' },
  },
})

const log = { info: (message: string) => console.log(message) }
const env = loadDatabaseEnv()
const command = positionals[0] ?? 'status'
const steps = values.steps === undefined ? undefined : Number.parseInt(values.steps, 10)

async function main() {
  switch (command) {
    case 'setup': {
      const { applied } = await setupDatabase(env, { seed: !values['no-seed'], log })
      console.log(applied.length ? `已执行 ${applied.length} 条迁移` : '迁移已是最新')
      if (!values['no-seed']) console.log('种子数据已写入（演示租户 + 示例项目）')
      return
    }
    case 'up':
      await withAdminClient(env.adminUrl, async (client) => {
        await ensureRoles(client, { appUrl: env.appUrl, relayUrl: env.relayUrl })
        const migrator = new Migrator(client, await loadMigrations(), log)
        const applied = await migrator.up({
          ...(values.to ? { to: values.to } : {}),
          ...(steps !== undefined ? { steps } : {}),
        })
        console.log(applied.length ? `已执行 ${applied.length} 条迁移` : '迁移已是最新')
      })
      return
    case 'down':
      await withAdminClient(env.adminUrl, async (client) => {
        const migrator = new Migrator(client, await loadMigrations(), log)
        const reverted = await migrator.down({
          ...(values.all ? { all: true } : {}),
          ...(values.to ? { to: values.to } : {}),
          ...(steps !== undefined ? { steps } : {}),
        })
        console.log(reverted.length ? `已回退 ${reverted.length} 条迁移` : '没有可回退的迁移')
      })
      return
    case 'status':
      await withAdminClient(env.adminUrl, async (client) => {
        const migrator = new Migrator(client, await loadMigrations())
        for (const row of await migrator.status()) {
          const mark = row.modified ? '✗ 已修改' : row.applied ? '✓' : '·'
          console.log(
            `${mark} ${row.tag}${row.appliedAt ? `  ${row.appliedAt.toISOString()}` : ''}`,
          )
        }
      })
      return
    case 'seed':
      await withAdminClient(env.adminUrl, async (client) => {
        const { projects } = await seedDemoData(client)
        console.log(`种子数据已写入：演示租户 + ${projects} 个示例项目`)
      })
      return
    case 'check-rollback': {
      const result = await checkRollback({ adminUrl: env.adminUrl, log })
      console.log(`✓ 迁移可回滚检查通过（${result.migrations.length} 条：升级 → 回退 → 再升级）`)
      return
    }
    default:
      throw new Error(
        `未知命令 ${command}；可用：setup | up | down | status | seed | check-rollback`,
      )
  }
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
