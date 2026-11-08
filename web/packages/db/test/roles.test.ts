import type pg from 'pg'
import { describe, expect, it } from 'vitest'
import { ensureRoles, ensureRolesExist } from '../src/roles.ts'

const credentials = {
  appUrl: 'postgres://zhijing_app:app_secret@localhost:5432/zhijing',
  relayUrl: 'postgres://zhijing_relay:relay_secret@localhost:5432/zhijing',
}

function pgError(code: string, message: string) {
  return Object.assign(new Error(message), { code })
}

/** 假的管理连接：按顺序抛出给定错误，之后正常返回。 */
function fakeAdmin(failures: Error[], existing = true) {
  const statements: string[] = []
  const queue = [...failures]
  const admin = {
    escapeLiteral: (value: string) => `'${value}'`,
    escapeIdentifier: (value: string) => `"${value}"`,
    async query(sql: string) {
      if (sql.startsWith('select')) return { rowCount: existing ? 1 : 0 }
      statements.push(sql)
      const failure = queue.shift()
      if (failure) throw failure
      return { rowCount: 0 }
    },
  }
  return { admin: admin as unknown as pg.ClientBase, statements }
}

describe('角色维护的并发冲突重试（并行测试同时 ALTER 同一集群角色）', () => {
  it('tuple concurrently updated：重试后成功', async () => {
    const { admin, statements } = fakeAdmin([
      pgError('XX000', 'tuple concurrently updated'),
      pgError('XX000', 'tuple concurrently updated'),
    ])
    await ensureRoles(admin, credentials)
    expect(statements.filter((s) => s.includes('"zhijing_app"'))).toHaveLength(3)
    expect(statements.filter((s) => s.includes('"zhijing_relay"'))).toHaveLength(1)
  })

  it('并发重复创建（42710 / 23505）：重试后成功', async () => {
    const { admin, statements } = fakeAdmin(
      [pgError('42710', 'role "zhijing_app" already exists'), pgError('23505', 'duplicate key')],
      false,
    )
    await ensureRolesExist(admin)
    expect(statements).toHaveLength(4)
  })

  it('其它错误不重试，直接抛出', async () => {
    const { admin, statements } = fakeAdmin([pgError('42501', 'permission denied to create role')])
    await expect(ensureRoles(admin, credentials)).rejects.toThrow('permission denied')
    expect(statements).toHaveLength(1)
  })

  it('XX000 但不是并发更新：不重试', async () => {
    const { admin, statements } = fakeAdmin([pgError('XX000', 'cache lookup failed')])
    await expect(ensureRoles(admin, credentials)).rejects.toThrow('cache lookup failed')
    expect(statements).toHaveLength(1)
  })
})
