import type pg from 'pg'

/**
 * 演示租户（固定 ID，便于本地调试与前端联调）。真实项目用数据集导入工具导入到这个租户
 * （web/tools/dataset-import），开发期 API 的占位身份也属于它。
 */
export const DEMO_TENANT = {
  id: '019a5d00-0000-7000-8000-000000000001',
  name: '演示租户',
  slug: 'demo',
  kind: 'customer',
  /** 演示租户开通的功能包（core 恒开通）；voice：讲解语音合成（多语言与语音 §2.8），演示与联调要能看到语音面板 */
  features: ['release', 'ops', 'voice'],
} as const

/** 确保演示租户存在（幂等；名称以 DEMO_TENANT 为准）。只建租户，不写任何业务数据。 */
export async function ensureDemoTenant(client: pg.ClientBase): Promise<void> {
  await client.query('BEGIN')
  try {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [DEMO_TENANT.id])
    await client.query(
      `insert into tenants (id, name, slug, kind, features) values ($1, $2, $3, $4, $5)
       on conflict (id) do update set name = excluded.name, kind = excluded.kind, features = excluded.features
       where (tenants.name, tenants.kind, tenants.features) is distinct from (excluded.name, excluded.kind, excluded.features)`,
      [DEMO_TENANT.id, DEMO_TENANT.name, DEMO_TENANT.slug, DEMO_TENANT.kind, DEMO_TENANT.features],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

const NAMES = ['示例展馆', '示例度假区', '示例医院', '示例交通枢纽', '示例园区']
const SEED_START = Date.UTC(2026, 0, 1)

/** 确定性的 UUIDv7：时间戳 + 序号，重复执行种子得到同样的 ID（ON CONFLICT 幂等）。 */
export function deterministicUuidV7(timestampMs: number, sequence: number): string {
  const ts = timestampMs.toString(16).padStart(12, '0')
  const seq = sequence.toString(16).padStart(12, '0')
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7000-8000-${seq}`
}

export interface DemoProject {
  id: string
  name: string
  code: string
  status: 'draft' | 'active'
  createdAt: string
}

/** 测试夹具项目：按创建时间递增，每个间隔一小时；每第 7 个为草稿。只给自动化测试用，不进开发库。 */
export function demoProjects(count = 25): DemoProject[] {
  return Array.from({ length: count }, (_, index) => {
    const createdAt = SEED_START + index * 3_600_000
    return {
      id: deterministicUuidV7(createdAt, index + 1),
      name: `${NAMES[index % NAMES.length]} ${Math.floor(index / NAMES.length) + 1} 期`,
      code: `DEMO-${String(index + 1).padStart(3, '0')}`,
      status: index % 7 === 0 ? 'draft' : 'active',
      createdAt: new Date(createdAt).toISOString(),
    }
  })
}

/**
 * 写入测试夹具（幂等）：演示租户 + count 个占位项目，供分页、RLS 等自动化测试使用。
 * 开发库不再写入这些占位项目（db:setup 只建演示租户），真实数据走数据集导入。在事务内设置 app.tenant_id，因此即使用的不是超级用户（表属主也受 FORCE RLS 约束）也能写入。
 * 只写数据，不发事件：种子数据不进 outbox。
 */
export async function seedDemoData(
  client: pg.ClientBase,
  count = 25,
): Promise<{ projects: number }> {
  await client.query('BEGIN')
  try {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [DEMO_TENANT.id])
    await client.query(
      `insert into tenants (id, name, slug) values ($1, $2, $3) on conflict (id) do nothing`,
      [DEMO_TENANT.id, DEMO_TENANT.name, DEMO_TENANT.slug],
    )
    const projects = demoProjects(count)
    await client.query(
      `insert into projects (id, tenant_id, name, code, status, created_at, updated_at)
       select p.id, $1, p.name, p.code, p.status, p.created_at, p.created_at
       from jsonb_to_recordset($2::jsonb) as p(id uuid, name text, code text, status text, created_at timestamptz)
       on conflict (id) do nothing`,
      [
        DEMO_TENANT.id,
        JSON.stringify(
          projects.map((p) => ({ ...p, created_at: p.createdAt, createdAt: undefined })),
        ),
      ],
    )
    await client.query('COMMIT')
    return { projects: projects.length }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
