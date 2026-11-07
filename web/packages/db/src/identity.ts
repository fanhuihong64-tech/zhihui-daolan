import { hashPassword } from 'better-auth/crypto'
import type pg from 'pg'

/** 登录标识规范化：邮箱转小写；手机号去掉空格、横线与 +86 前缀。无法识别时返回 null。 */
export function normalizeIdentifier(
  raw: string,
): { kind: 'email'; value: string } | { kind: 'phone'; value: string } | null {
  const value = raw.trim()
  if (value.includes('@')) {
    const email = value.toLowerCase()
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { kind: 'email', value: email } : null
  }
  const phone = value.replace(/[\s-]/g, '').replace(/^(\+?86)/, '')
  return /^1\d{10}$/.test(phone) ? { kind: 'phone', value: phone } : null
}

export interface DevAdminInput {
  /** 手机号或邮箱 */
  identifier: string
  password: string
  displayName?: string
}

/** 从环境变量读开发管理员（DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD / DEV_ADMIN_NAME）；缺任一项返回 null。 */
export function devAdminFromEnv(env: NodeJS.ProcessEnv = process.env): DevAdminInput | null {
  const identifier = env.DEV_ADMIN_IDENTIFIER?.trim()
  const password = env.DEV_ADMIN_PASSWORD
  if (!identifier || !password) return null
  return {
    identifier,
    password,
    ...(env.DEV_ADMIN_NAME ? { displayName: env.DEV_ADMIN_NAME } : {}),
  }
}

/**
 * 确保开发管理员存在（幂等）：账号 + 在指定租户里的客户管理员成员资格。
 * 密码以 .env 为准，每次 setup 都会重设为 .env 里的值，并清除失败计数与锁定。只用于开发与 CI，生产不调用。
 */
export async function ensureDevAdmin(
  client: pg.ClientBase,
  tenantId: string,
  input: DevAdminInput,
): Promise<{ userId: string }> {
  const id = normalizeIdentifier(input.identifier)
  if (!id) throw new Error(`DEV_ADMIN_IDENTIFIER 不是有效的手机号或邮箱：${input.identifier}`)
  const passwordHash = await hashPassword(input.password)
  const displayName = input.displayName?.trim() || '开发管理员'
  await client.query('BEGIN')
  try {
    const column = id.kind === 'email' ? 'email' : 'phone'
    const existing = await client.query<{ id: string }>(
      `select id from users where ${column} = $1`,
      [id.value],
    )
    let userId = existing.rows[0]?.id
    if (userId) {
      await client.query(
        `update users set password_hash = $2, display_name = $3, status = 'active',
           failed_login_count = 0, locked_until = null where id = $1`,
        [userId, passwordHash, displayName],
      )
    } else {
      const inserted = await client.query<{ id: string }>(
        `insert into users (${column}, display_name, password_hash) values ($1, $2, $3) returning id`,
        [id.value, displayName, passwordHash],
      )
      userId = inserted.rows[0]?.id as string
    }
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    await client.query(
      `insert into memberships (tenant_id, user_id, role_key, status) values ($1, $2, 'tenant.admin', 'active')
       on conflict (tenant_id, user_id) do update set role_key = 'tenant.admin', status = 'active', deleted_at = null`,
      [tenantId, userId],
    )
    await client.query('COMMIT')
    return { userId }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
