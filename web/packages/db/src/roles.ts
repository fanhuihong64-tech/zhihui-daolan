import type pg from 'pg'

/** 迁移 SQL 里写死的两个角色名（策略 TO zhijing_relay、GRANT … TO zhijing_app）。 */
export const APP_ROLE = 'zhijing_app'
export const RELAY_ROLE = 'zhijing_relay'

export interface RoleCredentials {
  /** 应用连接串，用户名必须是 zhijing_app */
  appUrl: string
  /** 投递器连接串，用户名必须是 zhijing_relay */
  relayUrl: string
}

function credentialsOf(url: string, expectedRole: string) {
  const parsed = new URL(url)
  const user = decodeURIComponent(parsed.username)
  if (user !== expectedRole) {
    throw new Error(`连接串的用户名应为 ${expectedRole}，实际是 ${user || '(空)'}：${parsed.host}`)
  }
  const password = decodeURIComponent(parsed.password)
  if (!password) throw new Error(`${expectedRole} 的连接串缺少密码`)
  return { user, password }
}

/**
 * 确保应用角色与投递角色存在，且密码与连接串一致（幂等，可重复执行）。
 * 两个角色都是：可登录、非超级用户、不能建库建角色、NOBYPASSRLS —— 这是 RLS 生效的前提。
 * 需要用具备 CREATEROLE 的管理账号执行。
 */
export async function ensureRoles(admin: pg.ClientBase, credentials: RoleCredentials) {
  for (const [url, role] of [
    [credentials.appUrl, APP_ROLE],
    [credentials.relayUrl, RELAY_ROLE],
  ] as const) {
    const { password } = credentialsOf(url, role)
    const literal = admin.escapeLiteral(password)
    const ident = admin.escapeIdentifier(role)
    const attributes = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD ${literal}`
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [role])
    await admin.query(
      rowCount ? `ALTER ROLE ${ident} ${attributes}` : `CREATE ROLE ${ident} ${attributes}`,
    )
  }
}

/** 角色存在即可（不设密码，不可登录）：回滚检查等只需要角色名存在的场景。 */
export async function ensureRolesExist(admin: pg.ClientBase) {
  for (const role of [APP_ROLE, RELAY_ROLE]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [role])
    if (!rowCount) {
      await admin.query(
        `CREATE ROLE ${admin.escapeIdentifier(role)} NOLOGIN NOSUPERUSER NOBYPASSRLS`,
      )
    }
  }
}
