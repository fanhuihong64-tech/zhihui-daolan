import type pg from 'pg'

/** 迁移 SQL 里写死的两个角色名（策略 TO zhijing_relay、GRANT … TO zhijing_app）。 */
export const APP_ROLE = 'zhijing_app'
export const RELAY_ROLE = 'zhijing_relay'

/**
 * 角色是整个集群共享的对象（pg_authid），并行的测试文件各自建临时库时会同时对同一角色 CREATE / ALTER，
 * PostgreSQL 会报 "tuple concurrently updated"（XX000）、重复创建（42710 / 23505）。
 * 这些都是"别人刚改完同一行"的瞬时冲突：稍等重试即可，最终状态相同（语句本身幂等）。
 * advisory lock 按数据库划分，各临时库之间互不排斥，所以这里用重试而不是加锁。
 */
const TRANSIENT_ROLE_ERRORS = new Set(['XX000', '42710', '23505', '40001', '40P01'])

function isTransientRoleError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code !== 'string' || !TRANSIENT_ROLE_ERRORS.has(code)) return false
  // XX000 是"内部错误"大类，只放过并发更新这一种
  return code !== 'XX000' || /concurrently/i.test(String((error as Error).message))
}

async function withRoleRetry<T>(fn: () => Promise<T>, attempts = 8): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (attempt >= attempts || !isTransientRoleError(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.random() * 30))
    }
  }
}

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
    await withRoleRetry(async () => {
      const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [role])
      await admin.query(
        rowCount ? `ALTER ROLE ${ident} ${attributes}` : `CREATE ROLE ${ident} ${attributes}`,
      )
    })
  }
}

/** 角色存在即可（不设密码，不可登录）：回滚检查等只需要角色名存在的场景。 */
export async function ensureRolesExist(admin: pg.ClientBase) {
  for (const role of [APP_ROLE, RELAY_ROLE]) {
    await withRoleRetry(async () => {
      const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [role])
      if (!rowCount) {
        await admin.query(
          `CREATE ROLE ${admin.escapeIdentifier(role)} NOLOGIN NOSUPERUSER NOBYPASSRLS`,
        )
      }
    })
  }
}
