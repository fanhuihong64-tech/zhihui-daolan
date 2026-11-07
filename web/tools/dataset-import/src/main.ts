/**
 * 数据集导入命令行（在 web/ 下）：
 *   pnpm dataset:import <数据集目录> [--tenant <UUID>] [--tenant-name <名称>] [--tenant-slug <slug>]
 *
 * 默认导入到演示租户（@zhijing/db 的 DEMO_TENANT）。可重复执行：同一数据集再导一次不会新增任何行。
 * 连接：DATABASE_ADMIN_URL（只用来确保租户存在）、DATABASE_URL（应用账号，RLS 生效）；
 * 资源写入 STORAGE_DRIVER 指定的对象存储（默认文件系统 web/.data/objects）。
 */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEMO_TENANT, loadDatabaseEnv } from '@zhijing/db'
import { createObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { DatasetError, type ImportReport, importDataset, type TableStats } from './import.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tenant: { type: 'string' },
    'tenant-name': { type: 'string' },
    'tenant-slug': { type: 'string' },
  },
})

const dir = positionals[0]
if (!dir) {
  console.error('用法：pnpm dataset:import <数据集目录> [--tenant <UUID>] [--tenant-name <名称>]')
  process.exit(2)
}

const line = (label: string, s: TableStats) =>
  `  ${label.padEnd(4, '　')} 新增 ${s.inserted} · 更新 ${s.updated} · 未变 ${s.unchanged}` +
  (s.stale ? ` · 数据集里已没有 ${s.stale}（未删除）` : '')

function print(report: ImportReport) {
  console.log(
    `✓ 导入完成：项目 ${report.projectId}（${{ inserted: '新建', updated: '已更新', unchanged: '未变' }[report.project]}）`,
  )
  console.log(`  资源文件 上传 ${report.assets.uploaded} · 复用 ${report.assets.reused}`)
  console.log(line('空间', report.spaces))
  console.log(line('点位类型', report.poiTypes))
  console.log(line('点位', report.pois))
  console.log(
    `         经纬度：实测 ${report.pois.geoSurveyed} · 按底图配准推算 ${report.pois.geoFromGeoref}`,
  )
  console.log(line('路线', report.routes))
  console.log(line('设备', report.devices))
  if (report.devices.outsideGeoref.length) {
    console.log(
      `  注意：这些设备登记的经纬度不在底图范围内：${report.devices.outsideGeoref.join('、')}`,
    )
  }
}

const env = loadDatabaseEnv()
const admin = new pg.Client({ connectionString: env.adminUrl, options: '-c TimeZone=UTC' })
const app = new pg.Client({
  connectionString: env.appUrl,
  application_name: 'zhijing-dataset-import',
  options: '-c TimeZone=UTC',
})

try {
  await admin.connect()
  await app.connect()
  // pnpm --filter 在包目录里运行；相对路径按调用者所在目录解析
  const report = await importDataset(
    resolve(process.env.INIT_CWD ?? process.cwd(), dir),
    {
      tenantId: values.tenant ?? DEMO_TENANT.id,
      tenantName: values['tenant-name'] ?? DEMO_TENANT.name,
      tenantSlug: values['tenant-slug'] ?? DEMO_TENANT.slug,
    },
    { admin, app, storage: createObjectStorage(), log: (m) => console.log(m) },
  )
  print(report)
} catch (error) {
  console.error(error instanceof DatasetError ? error.message : error)
  process.exitCode = 1
} finally {
  await app.end().catch(() => {})
  await admin.end().catch(() => {})
}
