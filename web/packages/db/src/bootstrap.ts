import { hashPassword } from 'better-auth/crypto'
import type pg from 'pg'
import { normalizeIdentifier } from './identity.ts'

/**
 * 私有化首次安装：建首个客户（租户）与它的客户管理员。幂等，可重复执行：
 * - 租户按 slug 查找，已存在就只更新名称与功能包；
 * - 管理员按手机号 / 邮箱查找，已存在时**不改密码**（避免重跑安装脚本把客户改过的密码冲掉），只确保成员资格。
 * 用管理账号（DATABASE_ADMIN_URL）执行。
 */
export interface BootstrapInput {
  tenantName: string
  tenantSlug: string
  features: readonly string[]
  admin: { identifier: string; password: string; displayName?: string | undefined }
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/

export async function bootstrapTenant(
  client: pg.ClientBase,
  input: BootstrapInput,
): Promise<{ tenantId: string; userId: string; createdUser: boolean }> {
  if (!SLUG.test(input.tenantSlug))
    throw new Error(`租户标识只能用小写字母、数字和连字符：${input.tenantSlug}`)
  const id = normalizeIdentifier(input.admin.identifier)
  if (!id) throw new Error(`管理员账号不是有效的手机号或邮箱：${input.admin.identifier}`)
  if (input.admin.password.length < 12) throw new Error('管理员初始密码至少 12 位')

  await client.query('BEGIN')
  try {
    const found = await client.query<{ id: string }>('select id from tenants where slug = $1', [
      input.tenantSlug,
    ])
    const tenantId =
      found.rows[0]?.id ??
      (await client.query<{ id: string }>('select uuidv7()::text as id')).rows[0]?.id
    if (!tenantId) throw new Error('生成租户 ID 失败')
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    await client.query(
      `insert into tenants (id, name, slug, kind, features) values ($1, $2, $3, 'customer', $4)
       on conflict (id) do update set name = excluded.name, features = excluded.features`,
      [tenantId, input.tenantName, input.tenantSlug, input.features],
    )

    const column = id.kind === 'email' ? 'email' : 'phone'
    const existing = await client.query<{ id: string }>(
      `select id from users where ${column} = $1`,
      [id.value],
    )
    let userId = existing.rows[0]?.id
    const createdUser = !userId
    if (!userId) {
      const inserted = await client.query<{ id: string }>(
        `insert into users (${column}, display_name, password_hash) values ($1, $2, $3) returning id`,
        [
          id.value,
          input.admin.displayName?.trim() || '管理员',
          await hashPassword(input.admin.password),
        ],
      )
      userId = inserted.rows[0]?.id as string
    }
    await client.query(
      `insert into memberships (tenant_id, user_id, role_key, status) values ($1, $2, 'tenant.admin', 'active')
       on conflict (tenant_id, user_id) do update set role_key = 'tenant.admin', status = 'active', deleted_at = null`,
      [tenantId, userId],
    )
    await client.query('COMMIT')
    return { tenantId, userId, createdUser }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}

/** 平台方租户的固定标识（bootstrap --platform-admin 建，幂等按它查找） */
export const PLATFORM_TENANT_SLUG = 'platform'
const PLATFORM_FEATURES = ['release', 'ops', 'ai', 'voice', 'platform'] as const

/**
 * 部署引导：建平台方租户（kind=platform），并把一个账号设为平台超级管理员。幂等：
 * - 平台租户按 slug=platform 查找，已存在只补齐功能包；
 * - 账号按手机号 / 邮箱查找；已存在**不改密码**（也不动他在客户单位里的 tenant.admin 身份），
 *   不存在时用 password 新建（没给 password 报错）。
 * 用管理账号（DATABASE_ADMIN_URL）执行。
 */
export async function bootstrapPlatformAdmin(
  client: pg.ClientBase,
  input: { identifier: string; password?: string | undefined; displayName?: string | undefined },
): Promise<{ tenantId: string; userId: string; createdUser: boolean }> {
  const id = normalizeIdentifier(input.identifier)
  if (!id) throw new Error(`平台管理员账号不是有效的手机号或邮箱：${input.identifier}`)
  await client.query('BEGIN')
  try {
    const found = await client.query<{ id: string }>('select id from tenants where slug = $1', [
      PLATFORM_TENANT_SLUG,
    ])
    const tenantId =
      found.rows[0]?.id ??
      (await client.query<{ id: string }>('select uuidv7()::text as id')).rows[0]?.id
    if (!tenantId) throw new Error('生成平台租户 ID 失败')
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    await client.query(
      `insert into tenants (id, name, slug, kind, features) values ($1, '知径平台', $2, 'platform', $3)
       on conflict (id) do update set kind = 'platform',
         features = (select array(select distinct unnest(tenants.features || excluded.features)))`,
      [tenantId, PLATFORM_TENANT_SLUG, PLATFORM_FEATURES],
    )
    const column = id.kind === 'email' ? 'email' : 'phone'
    const existing = await client.query<{ id: string }>(
      `select id from users where ${column} = $1`,
      [id.value],
    )
    let userId = existing.rows[0]?.id
    const createdUser = !userId
    if (!userId) {
      if (!input.password || input.password.length < 12)
        throw new Error('账号不存在，需要用 BOOTSTRAP_ADMIN_PASSWORD 提供至少 12 位的初始密码')
      const inserted = await client.query<{ id: string }>(
        `insert into users (${column}, display_name, password_hash) values ($1, $2, $3) returning id`,
        [id.value, input.displayName?.trim() || '平台管理员', await hashPassword(input.password)],
      )
      userId = inserted.rows[0]?.id as string
    }
    await client.query(
      `insert into memberships (tenant_id, user_id, role_key, status) values ($1, $2, 'platform.superadmin', 'active')
       on conflict (tenant_id, user_id) do update set role_key = 'platform.superadmin', status = 'active', deleted_at = null`,
      [tenantId, userId],
    )
    await client.query('COMMIT')
    return { tenantId, userId, createdUser }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
