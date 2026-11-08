/**
 * 数据库命令行（node 直接运行 TS）：
 *   node src/cli.ts setup              确保角色 + 迁移到最新 + 演示租户
 *   node src/cli.ts up [--to <tag>]    迁移到最新（或到某条为止）
 *   node src/cli.ts down [--steps N | --to <tag> | --all]   回退（默认一条）
 *   node src/cli.ts status             各迁移执行状态
 *   node src/cli.ts seed               确保演示租户存在（幂等；真实项目用 tools/dataset-import 导入）
 *   node src/cli.ts check-rollback     临时库上验证"升级 → 回退 → 再升级"
 *   node src/cli.ts bootstrap --tenant-name <名称> --tenant-slug <slug> --admin <手机号或邮箱> [--features a,b] [--platform-admin <手机号或邮箱>]
 *   node src/cli.ts bootstrap --platform-admin <手机号或邮箱>   只建平台方并设平台超级管理员（已有账号不改密码）
 *                                      私有化首次安装：建首个客户与客户管理员（初始密码取 BOOTSTRAP_ADMIN_PASSWORD，不走命令行参数）
 * 连接串见 src/env.ts（DATABASE_ADMIN_URL / DATABASE_URL / DATABASE_RELAY_URL）。
 */
import { parseArgs } from 'node:util'
import { bootstrapPlatformAdmin, bootstrapTenant } from './bootstrap.ts'
import { loadDatabaseEnv } from './env.ts'
import { devAdminFromEnv } from './identity.ts'
import { loadMigrations, Migrator } from './migrator.ts'
import { ensureRoles } from './roles.ts'
import { checkRollback } from './rollback-check.ts'
import { ensureDemoTenant } from './seed.ts'
import { setupDatabase, withAdminClient } from './setup.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    to: { type: 'string' },
    steps: { type: 'string' },
    all: { type: 'boolean' },
    'no-seed': { type: 'boolean' },
    'tenant-name': { type: 'string' },
    'tenant-slug': { type: 'string' },
    admin: { type: 'string' },
    'admin-name': { type: 'string' },
    features: { type: 'string' },
    'platform-admin': { type: 'string' },
  },
})

const log = { info: (message: string) => console.log(message) }
const env = loadDatabaseEnv()
const command = positionals[0] ?? 'status'
const steps = values.steps === undefined ? undefined : Number.parseInt(values.steps, 10)

async function main() {
  switch (command) {
    case 'setup': {
      const production = process.env.NODE_ENV === 'production'
      const devAdmin = production || values['no-seed'] ? null : devAdminFromEnv()
      const { applied } = await setupDatabase(env, {
        demoTenant: !values['no-seed'],
        devAdmin,
        log,
      })
      console.log(applied.length ? `已执行 ${applied.length} 条迁移` : '迁移已是最新')
      if (!values['no-seed']) {
        console.log('演示租户已就绪；真实项目用 pnpm dataset:import <数据集目录> 导入')
        console.log(
          devAdmin
            ? `开发管理员已就绪：${devAdmin.identifier}（密码见 .env 的 DEV_ADMIN_PASSWORD）`
            : production
              ? '生产环境不建开发管理员'
              : '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD，跳过开发管理员（见 .env.example）',
        )
      }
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
        await ensureDemoTenant(client)
        console.log('演示租户已就绪（不写占位数据；真实项目用 pnpm dataset:import 导入）')
      })
      return
    case 'bootstrap': {
      const tenantName = values['tenant-name']?.trim()
      const tenantSlug = values['tenant-slug']?.trim()
      const identifier = values.admin?.trim()
      const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? ''
      const platformAdmin = values['platform-admin']?.trim()
      if (platformAdmin && !tenantName && !tenantSlug && !identifier) {
        const p = await withAdminClient(env.adminUrl, (client) =>
          bootstrapPlatformAdmin(client, { identifier: platformAdmin, password }),
        )
        console.log(`✓ 平台方已就绪：${p.tenantId}`)
        console.log(
          p.createdUser
            ? `✓ 平台超级管理员已创建：${platformAdmin}（首次登录后请立即修改密码并开启双因素）`
            : `✓ 平台超级管理员已就绪：${platformAdmin}（未修改其密码）`,
        )
        return
      }
      if (!tenantName || !tenantSlug || !identifier)
        throw new Error(
          'bootstrap 需要 --tenant-name、--tenant-slug、--admin（或只给 --platform-admin）',
        )
      if (!password) throw new Error('请用环境变量 BOOTSTRAP_ADMIN_PASSWORD 提供管理员初始密码')
      const features = (values.features ?? '')
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean)
      const result = await withAdminClient(env.adminUrl, (client) =>
        bootstrapTenant(client, {
          tenantName,
          tenantSlug,
          features,
          admin: { identifier, password, displayName: values['admin-name'] },
        }),
      )
      console.log(`✓ 客户「${tenantName}」已就绪：${result.tenantId}`)
      console.log(
        result.createdUser
          ? `✓ 客户管理员已创建：${identifier}（首次登录后请立即修改密码并开启双因素）`
          : `✓ 客户管理员已存在：${identifier}（未修改其密码，只确保了管理员身份）`,
      )
      if (platformAdmin) {
        // 平台超级管理员同时保留他在首个客户的客户管理员身份（上面已确保）
        const p = await withAdminClient(env.adminUrl, (client) =>
          bootstrapPlatformAdmin(client, { identifier: platformAdmin, password }),
        )
        console.log(`✓ 平台方已就绪：${p.tenantId}；平台超级管理员：${platformAdmin}`)
      }
      return
    }
    case 'check-rollback': {
      const result = await checkRollback({ adminUrl: env.adminUrl, log })
      console.log(`✓ 迁移可回滚检查通过（${result.migrations.length} 条：升级 → 回退 → 再升级）`)
      return
    }
    default:
      throw new Error(
        `未知命令 ${command}；可用：setup | up | down | status | seed | bootstrap | check-rollback`,
      )
  }
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
